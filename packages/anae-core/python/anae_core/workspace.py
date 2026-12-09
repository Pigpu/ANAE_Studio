"""Port of ``packages/sdk/src/subgraph-workspace.ts``.

The atomic, optimistic authoring workspace for one subgraph document: the call
graph, the exact-version definition catalog, the optional v4 assets and editor
metadata.

Behaviour follows the accepted TypeScript implementation:

* graph edits are ordinary Core ``graph.apply`` commands and keep Core's
  revision, lock, idempotency and all-or-nothing checks; this module does not
  reimplement graph transactions, it builds one :func:`create_anae_core` per
  command exactly like the TypeScript workspace does;
* definition/asset/metadata operations are staged first, then one graph command
  runs against the staged catalog, and the combined document is validated
  before anything is published; a failure leaves every value unchanged;
* editing a definition in place may only change presentation metadata when
  instances already use that exact version (including nested references);
  execution-relevant changes need a new definition version plus an explicit
  ``call.upgrade``;
* one-step undo and edit-id replay are supported, every read returns a detached
  snapshot, and undo advances both revisions monotonically so no request
  written before the undo can commit or replay. Python returns deep copies
  instead of JavaScript's ``deepFreeze``d values: a caller cannot corrupt
  workspace state through a returned value, but mutating one does not throw the
  way it does in JavaScript (see ``results-workspace.json``).

Dependency note (M2.5-04): ``validate_subgraph_document`` and
``document_metadata_diagnostics`` are imported from
``anae_core/subgraph_document.py``, the parallel port of
``packages/sdk/src/subgraph-document.ts``. This module never duplicates document
validation.
"""

from __future__ import annotations

import copy
import re
from threading import RLock
from typing import Any, Dict, List, Optional, Sequence

from .authoring import (
    _js_property_string,
    clone,
    definition_edits_are_structural,
    edit_subgraph_definition,
    failure,
    is_subgraph_module_id,
    module_key,
    modules_with_definitions,
    normalize_subgraph_definition,
    plan_definition_upgrade,
)
from .core import create_anae_core
from .errors import (
    INVALID_GRAPH,
    INVALID_SCHEMA,
    LOCKED_SCOPE,
    NOT_FOUND,
    REVISION_CONFLICT,
    UNSUPPORTED_CAPABILITY,
    is_record,
    is_safe_integer,
    normalize_numbers,
    ok,
)
from .jsjson import js_json_dumps
from .subgraph_document import document_metadata_diagnostics, validate_subgraph_document

EDIT_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")


def _synchronized(method):
    """Run one workspace operation inside the shared commit boundary.

    Graph commands and document transactions both read the current revision,
    derive a next state and publish it. Serialising them on one re-entrant lock
    is what makes the revision check, the state publication, the receipt, the
    undo history and the voided-id sets move together: two writers competing for
    the same revision can no longer both succeed. Reads take the same lock, so a
    combined snapshot always comes from one state.
    """

    def wrapper(self, *args, **kwargs):
        with self._lock:
            return method(self, *args, **kwargs)

    wrapper.__name__ = getattr(method, "__name__", "workspace_operation")
    wrapper.__doc__ = getattr(method, "__doc__", None)
    return wrapper


# ---------------------------------------------------------------------------
# Snapshot / signature helpers
# ---------------------------------------------------------------------------


def _snapshot(value: Any) -> Any:
    """Detached clone, mirroring the TypeScript frozen ``snapshot``."""

    return copy.deepcopy(value)


def _current_revision(state: dict) -> dict:
    return {
        "graphId": (state.get("graph") or {}).get("graphId"),
        "graphRevision": (state.get("graph") or {}).get("revision"),
        "definitionRevision": state.get("definition_revision"),
    }


def _document_of(state: dict) -> dict:
    """``documentOf``: the public document view of one workspace state."""

    metadata = state.get("metadata") or {}
    document: Dict[str, Any] = {
        "graph": state.get("graph"),
        "subgraphDefinitions": state.get("definitions"),
        "assets": state.get("assets"),
        "layout": metadata.get("layout"),
        "nodeNames": metadata.get("nodeNames"),
        "sampleBindings": metadata.get("sampleBindings"),
        "definitionLayouts": state.get("definition_layouts"),
    }
    if "definition_formats" in state:
        document["definitionFormats"] = state.get("definition_formats")
    return document


def _structural_form(definition: dict) -> str:
    """Execution-relevant part of a definition, used to detect silent changes."""

    copied = clone(definition)
    copied["description"] = ""
    for port in copied.get("inputs") or []:
        port.pop("displayName", None)
        port.pop("description", None)
    for port in copied.get("outputs") or []:
        port.pop("displayName", None)
        port.pop("description", None)
    return js_json_dumps(copied)


def _usage_text(usage: Optional[dict]) -> str:
    """``usageText``: human-readable reference summary used in guard messages."""

    if usage is None:
        return "no call"
    parts: List[str] = []
    direct_call_ids = usage.get("directCallIds") or []
    if len(direct_call_ids) > 0:
        parts.append(f"{len(direct_call_ids)} host call(s) ({', '.join(direct_call_ids[:3])})")
    parent_keys = usage.get("parentKeys") or []
    if len(parent_keys) > 0:
        parts.append(f"nested reference(s) from {', '.join(parent_keys[:3])}")
    return "no reachable call" if len(parts) == 0 else " and ".join(parts)


def _definition_usage(graph: dict, definitions: Sequence[dict]) -> Dict[str, dict]:
    """Exact-version usage of every reachable definition, including nesting."""

    by_key: Dict[str, dict] = {}
    for definition in definitions:
        normalized = normalize_subgraph_definition(definition)
        by_key[module_key(normalized.get("id"), normalized.get("version"))] = normalized
    used: Dict[str, dict] = {}

    def ensure(key: str) -> dict:
        existing = used.get(key)
        if existing is not None:
            return existing
        created = {"directCallIds": [], "parentKeys": []}
        used[key] = created
        return created

    for node in graph.get("nodes") or []:
        if not is_subgraph_module_id(node.get("moduleId")):
            continue
        ensure(module_key(node.get("moduleId"), node.get("moduleVersion")))["directCallIds"].append(node.get("id"))
    queue = list(used.keys())
    cursor = 0
    while cursor < len(queue):
        key = queue[cursor]
        cursor += 1
        definition = by_key.get(key)
        if definition is None:
            continue
        for node in definition.get("nodes") or []:
            if not is_subgraph_module_id(node.get("moduleId")):
                continue
            child_key = module_key(node.get("moduleId"), node.get("moduleVersion"))
            if child_key not in by_key:
                continue
            child = ensure(child_key)
            if key not in child["parentKeys"]:
                child["parentKeys"].append(key)
                queue.append(child_key)
    return used


def _has_voided_command(edit: dict, voided_command_ids: set) -> bool:
    """``hasVoidedCommand``: any staged ``graph.apply`` reuses an undone command id."""

    operations = edit.get("operations")
    if not isinstance(operations, (list, tuple)):
        return False
    for operation in operations:
        if not is_record(operation) or operation.get("type") != "graph.apply":
            continue
        command = operation.get("command")
        if not is_record(command):
            continue
        command_id = command.get("commandId")
        if isinstance(command_id, str) and command_id in voided_command_ids:
            return True
    return False


# ---------------------------------------------------------------------------
# Workspace
# ---------------------------------------------------------------------------


class SubgraphWorkspace:
    """Mutable authoring workspace state for one SoundGraph document."""

    def __init__(self, modules: Sequence[dict], options: dict, state: dict) -> None:
        self._modules = modules
        self._options = options
        self._state = state
        # One lock covers the whole commit boundary: revision check, staging,
        # publication, receipts, undo history and the voided-id sets.
        self._lock = RLock()
        self._previous: Optional[dict] = None
        self._receipts: Dict[str, dict] = {}
        self._graph_receipts: Dict[str, dict] = {}
        # After undo the old revisions and request ids must never write again.
        self._voided_edit_ids: set = set()
        self._voided_command_ids: set = set()
        self._document_command_ids: set = set()
        self._undo_serial = 0
        self._last_graph_commit: Optional[dict] = None
        self._last_receipt: Optional[dict] = None
        # M2.5-07c: every accepted graph revision keeps its own Core receipt so a
        # later commit can never overwrite the receipt of an unpublished one.
        self._graph_commits: Dict[int, dict] = {}

    # -- queries ---------------------------------------------------------

    @_synchronized
    def revision(self) -> dict:
        return _current_revision(self._state)

    @_synchronized
    def read_graph(self) -> dict:
        return _snapshot(self._state["graph"])

    @_synchronized
    def read_document(self) -> dict:
        return _snapshot(_document_of(self._state))

    @_synchronized
    def definitions(self) -> List[dict]:
        return _snapshot(self._state["definitions"])

    @_synchronized
    def assets(self) -> List[dict]:
        return _snapshot(self._state["assets"])

    @_synchronized
    def metadata(self) -> dict:
        return _snapshot(self._state["metadata"])

    @_synchronized
    def modules(self) -> List[dict]:
        return _snapshot(modules_with_definitions(self._modules, self._state["definitions"]))

    @_synchronized
    def last_commit(self) -> Optional[dict]:
        return None if self._last_graph_commit is None else _snapshot(self._last_graph_commit)

    @_synchronized
    def graph_commit(self, revision: Any) -> Optional[dict]:
        """The Core receipt and composite revision accepted for one graph revision.

        Unlike ``last_commit()`` this is keyed by revision and therefore survives
        later successful commits. M2.5-07c uses it to publish events in revision
        order without reconstructing an overridden receipt.
        """

        if not isinstance(revision, int) or isinstance(revision, bool):
            return None
        record = self._graph_commits.get(revision)
        return None if record is None else _snapshot(record)

    @_synchronized
    def last_document_commit(self) -> Optional[dict]:
        return None if self._last_receipt is None else _snapshot(self._last_receipt)

    @_synchronized
    def snapshot(self) -> dict:
        value: Dict[str, Any] = {
            "graph": _snapshot(self._state["graph"]),
            "subgraphDefinitions": _snapshot(self._state["definitions"]),
            "assets": _snapshot(self._state["assets"]),
            "metadata": _snapshot(self._state["metadata"]),
            "definitionLayouts": _snapshot(self._state["definition_layouts"]),
        }
        if "definition_formats" in self._state:
            value["definitionFormats"] = _snapshot(self._state["definition_formats"])
        value["revision"] = _current_revision(self._state)
        return value

    # -- internal catalog helpers ---------------------------------------

    def _all_modules(self) -> List[dict]:
        return modules_with_definitions(self._modules, self._state["definitions"])

    def _core_options(self) -> dict:
        options: Dict[str, Any] = {}
        if "allowNodeLock" in self._options:
            options["allowNodeLock"] = self._options.get("allowNodeLock")
        if "allowLayerLock" in self._options:
            options["allowLayerLock"] = self._options.get("allowLayerLock")
        return options

    def _next_state(self, stage: dict) -> dict:
        """The published state a staged edit would produce."""

        next_state: Dict[str, Any] = {
            "graph": stage["graph"],
            "definitions": stage["definitions"],
            "assets": stage["assets"],
            "metadata": stage["metadata"],
            "definition_layouts": self._state["definition_layouts"],
            "definition_revision": (
                stage["definition_revision"] + 1
                if len(stage["definition_changes"]) > 0
                else stage["definition_revision"]
            ),
        }
        if "definition_formats" in self._state:
            next_state["definition_formats"] = self._state["definition_formats"]
        return next_state

    def _receipt_value(self, edit_id: str, next_state: dict, stage: dict,
                       graph_commit: Optional[dict]) -> dict:
        return {
            "editId": edit_id,
            "revision": _current_revision(next_state),
            "graphOperations": [] if graph_commit is None else graph_commit["payload"]["operations"],
            "definitionChanges": list(stage["definition_changes"]),
            "commandId": None if graph_commit is None else graph_commit["payload"]["commandId"],
        }

    # -- staged document edits ------------------------------------------

    def _stage_edit(self, edit: dict) -> dict:
        """Stage one document edit without publishing it."""

        if not is_record(edit):
            return failure(INVALID_SCHEMA, "A document edit must be an object.")
        edit_id = edit.get("editId")
        if not isinstance(edit_id, str) or EDIT_ID_PATTERN.fullmatch(edit_id) is None:
            return failure(INVALID_SCHEMA, "A document edit needs a legal editId.", "editId")
        expected_graph_revision = edit.get("expectedGraphRevision")
        if not is_safe_integer(expected_graph_revision) or expected_graph_revision < 0:
            return failure(
                INVALID_SCHEMA,
                "expectedGraphRevision must be a non-negative integer.",
                "expectedGraphRevision",
            )
        expected_definition_revision = edit.get("expectedDefinitionRevision")
        if not is_safe_integer(expected_definition_revision) or expected_definition_revision < 0:
            return failure(
                INVALID_SCHEMA,
                "expectedDefinitionRevision must be a non-negative integer.",
                "expectedDefinitionRevision",
            )
        operations = edit.get("operations")
        if not isinstance(operations, (list, tuple)) or len(operations) == 0:
            return failure(INVALID_SCHEMA, "A document edit needs at least one operation.", "operations")
        if expected_graph_revision != self._state["graph"].get("revision"):
            return failure(
                REVISION_CONFLICT,
                f"The current graph revision is {self._state['graph'].get('revision')}.",
                "expectedGraphRevision",
            )
        if expected_definition_revision != self._state["definition_revision"]:
            return failure(
                REVISION_CONFLICT,
                f"The current definition revision is {self._state['definition_revision']}.",
                "expectedDefinitionRevision",
            )

        stage: Dict[str, Any] = {
            "graph": self._state["graph"],
            "definitions": clone(self._state["definitions"]),
            "assets": clone(self._state["assets"]),
            "metadata": clone(self._state["metadata"]),
            "definition_layouts": clone(self._state["definition_layouts"]),
            "definition_revision": self._state["definition_revision"],
            "definition_changes": [],
            "extra_graph_operations": [],
            "graph_command": None,
            "removed_definitions": [],
        }
        if "definition_formats" in self._state:
            stage["definition_formats"] = clone(self._state["definition_formats"])

        def register_definition(definition: dict, change: str) -> dict:
            existing_index = next(
                (index for index, item in enumerate(stage["definitions"])
                 if item.get("id") == definition.get("id")
                 and item.get("version") == definition.get("version")),
                -1,
            )
            if existing_index >= 0:
                previous = stage["definitions"][existing_index]
                usage = _definition_usage(stage["graph"], stage["definitions"])
                used = usage.get(module_key(definition.get("id"), definition.get("version")))
                if used is not None and _structural_form(previous) != _structural_form(definition):
                    return failure(
                        LOCKED_SCOPE,
                        f"Subgraph definition {definition.get('id')}@{definition.get('version')} is "
                        f"used by {_usage_text(used)}; structural edits need a new definition version "
                        "(only description and port display text may change in place).",
                        f"subgraphDefinitions.{definition.get('id')}@{definition.get('version')}",
                    )
                stage["definitions"] = [
                    clone(definition) if index == existing_index else item
                    for index, item in enumerate(stage["definitions"])
                ]
            else:
                stage["definitions"] = [*stage["definitions"], clone(definition)]
            stage["definition_changes"].append(change)
            return ok(None)

        # Pass 1: stage every catalog/asset/metadata operation in declared order.
        for index, raw in enumerate(operations):
            if not is_record(raw):
                return failure(
                    INVALID_SCHEMA,
                    f"operations[{index}] is not an object.",
                    f"operations[{index}]",
                )
            operation_type = raw.get("type")
            if operation_type == "graph.apply":
                if stage["graph_command"] is not None:
                    return failure(
                        INVALID_GRAPH,
                        "A document edit can contain at most one graph.apply command.",
                        f"operations[{index}]",
                    )
                command = raw.get("command")
                if not is_record(command) or command.get("type") != "graph.apply":
                    return failure(
                        INVALID_SCHEMA,
                        "graph.apply needs a graph.apply command.",
                        f"operations[{index}].command",
                    )
                stage["graph_command"] = clone(command)
                continue
            if operation_type == "definition.put":
                definition = raw.get("definition")
                if not is_record(definition):
                    return failure(
                        INVALID_SCHEMA,
                        "definition.put needs a definition object.",
                        f"operations[{index}].definition",
                    )
                try:
                    normalize_subgraph_definition(definition)
                except Exception as error:  # noqa: BLE001 - mirrors the TypeScript catch
                    return failure(
                        INVALID_SCHEMA,
                        f"Definition is malformed: {error if str(error) else 'unreadable'}.",
                        f"operations[{index}].definition",
                    )
                registered = register_definition(
                    definition,
                    f"put {definition.get('id')}@{definition.get('version')}",
                )
                if not registered["ok"]:
                    return registered
                continue
            if operation_type == "definition.edit":
                existing_index = next(
                    (position for position, item in enumerate(stage["definitions"])
                     if item.get("id") == raw.get("id")
                     and item.get("version") == raw.get("version")),
                    -1,
                )
                if existing_index < 0:
                    return failure(
                        NOT_FOUND,
                        f"Definition {raw.get('id')}@{raw.get('version')} is not in the catalog.",
                        f"operations[{index}]",
                    )
                previous = stage["definitions"][existing_index]
                usage = _definition_usage(stage["graph"], stage["definitions"])
                used = usage.get(module_key(previous.get("id"), previous.get("version")))
                edits = raw.get("edits")
                if not isinstance(edits, (list, tuple)) or len(edits) == 0:
                    return failure(
                        INVALID_SCHEMA,
                        "definition.edit needs at least one edit.",
                        f"operations[{index}].edits",
                    )
                if used is not None and definition_edits_are_structural(edits):
                    return failure(
                        LOCKED_SCOPE,
                        f"Subgraph definition {previous.get('id')}@{previous.get('version')} is used by "
                        f"{_usage_text(used)}; structural edits need a new definition version (only "
                        "description and port display text may change in place).",
                        f"subgraphDefinitions.{previous.get('id')}@{previous.get('version')}",
                    )
                edited = edit_subgraph_definition(previous, edits, self._modules, stage["definitions"])
                if not edited["ok"]:
                    return edited
                stage["definitions"] = [
                    clone(edited["value"]) if position == existing_index else item
                    for position, item in enumerate(stage["definitions"])
                ]
                stage["definition_changes"].append(
                    f"edit {previous.get('id')}@{previous.get('version')}")
                continue
            if operation_type == "definition.remove":
                position = next(
                    (offset for offset, item in enumerate(stage["definitions"])
                     if item.get("id") == raw.get("id")
                     and item.get("version") == raw.get("version")),
                    -1,
                )
                if position < 0:
                    # The TypeScript implementation reuses the ``findIndex`` result
                    # here instead of the operation loop index, so the located path
                    # is ``operations[-1]``; keep that quirk for exact parity.
                    return failure(
                        NOT_FOUND,
                        f"Definition {raw.get('id')}@{raw.get('version')} is not in the catalog.",
                        f"operations[{position}]",
                    )
                stage["definitions"] = [
                    item for offset, item in enumerate(stage["definitions"]) if offset != position
                ]
                stage["removed_definitions"].append(
                    {"id": raw.get("id"), "version": raw.get("version")})
                stage["definition_changes"].append(
                    f"remove {raw.get('id')}@{raw.get('version')}")
                continue
            if operation_type == "call.upgrade":
                to_ref = raw.get("to") or {}
                target = next(
                    (item for item in stage["definitions"]
                     if item.get("id") == to_ref.get("id")
                     and item.get("version") == to_ref.get("version")),
                    None,
                )
                if target is None:
                    return failure(
                        NOT_FOUND,
                        f"call.upgrade needs {to_ref.get('id')}@{to_ref.get('version')} in the staged "
                        "catalog; add a definition.put in the same edit.",
                        f"operations[{index}].to",
                    )
                plan_options: Dict[str, Any] = {"callNodeIds": raw.get("callNodeIds")}
                if "parameterValues" in raw:
                    plan_options["parameterValues"] = raw.get("parameterValues")
                plan = plan_definition_upgrade(
                    stage["graph"], stage["definitions"], self._modules, target, plan_options)
                if not plan["ok"]:
                    return plan
                impact = plan["value"]["impact"]
                if len(impact["affectedCallNodeIds"]) == 0:
                    return failure(
                        NOT_FOUND,
                        f"call.upgrade named no call of an earlier {to_ref.get('id')} version.",
                        f"operations[{index}]",
                    )
                if len(impact["breaking"]) > 0:
                    first = impact["breaking"][0]
                    return failure(
                        first["code"],
                        first["message"],
                        first.get("path") if first.get("path") is not None else f"operations[{index}]",
                    )
                stage["extra_graph_operations"].extend(plan["value"]["operations"])
                stage["definition_changes"].append(
                    f"upgrade calls to {to_ref.get('id')}@{to_ref.get('version')}")
                continue
            if operation_type == "asset.put":
                asset = raw.get("asset")
                if (not is_record(asset) or not isinstance(asset.get("assetId"), str)
                        or not isinstance(asset.get("bytes"), str)):
                    return failure(
                        INVALID_SCHEMA,
                        "asset.put needs a v4 asset object.",
                        f"operations[{index}].asset",
                    )
                existing = next(
                    (item for item in stage["assets"] if item.get("assetId") == asset.get("assetId")),
                    None,
                )
                if existing is not None:
                    if js_json_dumps(existing) == js_json_dumps(asset):
                        continue
                    return failure(
                        INVALID_GRAPH,
                        f"Asset {asset.get('assetId')} already exists with different bytes; content "
                        "identities cannot be replaced.",
                        f"operations[{index}].asset.assetId",
                    )
                stage["assets"] = [*stage["assets"], clone(asset)]
                stage["definition_changes"].append(f"asset {asset.get('assetId')}")
                continue
            if operation_type == "asset.remove":
                referenced = any(
                    (sample.get("assetId") == raw.get("assetId"))
                    for definition in stage["definitions"]
                    for sample in definition.get("samples") or []
                ) or any(
                    binding.get("assetId") == raw.get("assetId")
                    for binding in (stage["metadata"].get("sampleBindings") or {}).values()
                )
                if referenced:
                    return failure(
                        LOCKED_SCOPE,
                        f"Asset {raw.get('assetId')} is still referenced by a sample binding or "
                        "definition slot.",
                        f"operations[{index}]",
                    )
                stage["assets"] = [
                    asset for asset in stage["assets"] if asset.get("assetId") != raw.get("assetId")
                ]
                stage["definition_changes"].append(f"remove asset {raw.get('assetId')}")
                continue
            if operation_type == "metadata.set":
                layout = (stage["metadata"]["layout"] if "layout" not in raw
                          else clone(raw.get("layout")))
                node_names = (stage["metadata"]["nodeNames"] if "nodeNames" not in raw
                              else clone(raw.get("nodeNames")))
                sample_bindings = (stage["metadata"]["sampleBindings"]
                                   if "sampleBindings" not in raw
                                   else clone(raw.get("sampleBindings")))
                candidate_document = {
                    **_document_of(stage),
                    "layout": layout,
                    "nodeNames": node_names,
                    "sampleBindings": sample_bindings,
                }
                problems = document_metadata_diagnostics(candidate_document)
                if len(problems) > 0:
                    first = problems[0]
                    return failure(first["code"], first["message"], first.get("path"))
                stage["metadata"] = {
                    "layout": layout,
                    "nodeNames": node_names,
                    "sampleBindings": sample_bindings,
                }
                stage["definition_changes"].append("metadata")
                continue
            return failure(
                UNSUPPORTED_CAPABILITY,
                f"Unsupported document operation {_js_property_string(raw, 'type')}.",
                f"operations[{index}]",
            )

        # Removed definitions may be referenced by host calls or by nested
        # definitions staged in the same edit. Resolve both shapes first.
        if len(stage["removed_definitions"]) > 0:
            if len(stage["definitions"]) == 0:
                merged_definitions = list(self._state["definitions"])
            else:
                merged_definitions = [
                    *stage["definitions"],
                    *(item for item in self._state["definitions"]
                      if not any(staged.get("id") == item.get("id")
                                 and staged.get("version") == item.get("version")
                                 for staged in stage["definitions"])),
                ]
            usage = _definition_usage(stage["graph"], merged_definitions)
            for removed in stage["removed_definitions"]:
                used = usage.get(module_key(removed.get("id"), removed.get("version")))
                if used is not None:
                    return failure(
                        LOCKED_SCOPE,
                        f"Definition {removed.get('id')}@{removed.get('version')} is still used by "
                        f"{_usage_text(used)}; remove or upgrade the calls in the same edit before "
                        "removing the definition.",
                        f"subgraphDefinitions.{removed.get('id')}@{removed.get('version')}",
                    )

        # Pass 2: one Core graph command against the staged catalog.
        graph_command = stage["graph_command"]
        graph_operations = [
            *stage["extra_graph_operations"],
            *([] if graph_command is None else (graph_command.get("operations") or [])),
        ]
        graph_commit: Optional[dict] = None
        if len(graph_operations) > 0:
            expected_revision = stage["graph"].get("revision")
            if graph_command is None:
                command: Dict[str, Any] = {
                    "schemaVersion": "0.2.0",
                    "type": "graph.apply",
                    "commandId": f"doc-{edit_id}"[:128],
                    "graphId": stage["graph"].get("graphId"),
                    "expectedRevision": expected_revision,
                    "operations": graph_operations,
                }
            else:
                command = {**graph_command, "operations": graph_operations}
            if command.get("graphId") != stage["graph"].get("graphId"):
                return failure(NOT_FOUND, "The graph.apply command targets another graph.", "operations")
            if command.get("expectedRevision") != expected_revision:
                return failure(
                    REVISION_CONFLICT,
                    f"The graph.apply command expects revision {command.get('expectedRevision')}, "
                    f"but the staged graph is at {expected_revision}.",
                    "expectedGraphRevision",
                )
            all_modules = modules_with_definitions(self._modules, stage["definitions"])
            core_result = create_anae_core(stage["graph"], all_modules, self._core_options())
            if not core_result["ok"]:
                return core_result
            core = core_result["value"]
            applied = core.apply(command)
            if not applied["ok"]:
                return applied
            stage["graph"] = applied["value"]
            graph_commit = core.last_commit()
        combined = validate_subgraph_document(_document_of(stage), self._modules)
        if not combined["ok"]:
            return combined
        return ok({"stage": stage, "graphCommit": graph_commit})

    # -- graph commands --------------------------------------------------

    @_synchronized
    def apply_graph(self, command: Any) -> dict:
        if is_record(command):
            command = normalize_numbers(command)
            command_id = command.get("commandId")
            if not isinstance(command_id, str) or len(command_id) == 0:
                return failure(INVALID_SCHEMA, "A graph command needs a commandId.")
            if command_id in self._voided_command_ids:
                return failure(
                    INVALID_GRAPH,
                    "This command ID was undone and cannot be replayed; submit a new command.",
                )
            signature = js_json_dumps(command)
            receipt = self._graph_receipts.get(command_id)
            if receipt is not None:
                if receipt["signature"] == signature:
                    return ok(_snapshot(receipt["snapshot"]))
                return failure(INVALID_GRAPH, "The command ID was already used for a different edit.")
            core_result = create_anae_core(self._state["graph"], self._all_modules(), self._core_options())
            if not core_result["ok"]:
                return core_result
            core = core_result["value"]
            applied = core.apply(command)
            if not applied["ok"]:
                return applied
            self._previous = self._state
            self._state = {**self._state, "graph": applied["value"]}
            commit = core.last_commit()
            if commit is not None:
                self._last_graph_commit = commit
                payload = commit.get("payload") if isinstance(commit, dict) else None
                revision = payload.get("revision") if isinstance(payload, dict) else None
                if isinstance(revision, int) and not isinstance(revision, bool):
                    self._graph_commits[revision] = {
                        "commit": _snapshot(commit),
                        "revision": _current_revision(self._state),
                    }
            self._graph_receipts[command_id] = {
                "signature": signature,
                "snapshot": applied["value"],
            }
            return ok(_snapshot(applied["value"]))
        return failure(INVALID_SCHEMA, "A graph command must be an object.")

    # -- document transactions -------------------------------------------

    @_synchronized
    def preflight(self, edit: Any) -> dict:
        if not is_record(edit):
            return failure(INVALID_SCHEMA, "A document edit must be an object.")
        # Same number reading as the Core boundary: validation, staging and the
        # edit signature must not see two spellings of one value.
        edit = normalize_numbers(edit)
        if _has_voided_command(edit, self._voided_command_ids):
            return failure(
                INVALID_GRAPH,
                "This command ID was undone and cannot be replayed; submit a new command.",
            )
        edit_id = edit.get("editId") if isinstance(edit.get("editId"), str) else ""
        if edit_id in self._voided_edit_ids:
            return failure(
                INVALID_GRAPH,
                "This edit ID was undone and cannot be replayed; submit a new edit.",
            )
        signature = js_json_dumps(edit)
        receipt = self._receipts.get(edit_id)
        if receipt is not None:
            if receipt["signature"] == signature:
                return ok({
                    "graph": _snapshot(receipt["state"]["graph"]),
                    "definitions": _snapshot(receipt["state"]["definitions"]),
                    "revision": _current_revision(receipt["state"]),
                    "receipt": _snapshot(receipt["receipt"]),
                    "diagnostics": [],
                })
            return failure(INVALID_GRAPH, "The edit ID was already used for a different edit.", "editId")
        staged = self._stage_edit(edit)
        if not staged["ok"]:
            return staged
        stage = staged["value"]["stage"]
        graph_commit = staged["value"]["graphCommit"]
        next_state = self._next_state(stage)
        receipt_value = self._receipt_value(edit_id, next_state, stage, graph_commit)
        return ok({
            "graph": _snapshot(next_state["graph"]),
            "definitions": _snapshot(next_state["definitions"]),
            "revision": _current_revision(next_state),
            "receipt": _snapshot(receipt_value),
            "diagnostics": [],
        })

    @_synchronized
    def commit(self, edit: Any) -> dict:
        if not is_record(edit):
            return failure(INVALID_SCHEMA, "A document edit must be an object.")
        # Same number reading as the Core boundary: validation, staging and the
        # edit signature must not see two spellings of one value.
        edit = normalize_numbers(edit)
        if _has_voided_command(edit, self._voided_command_ids):
            return failure(
                INVALID_GRAPH,
                "This command ID was undone and cannot be replayed; submit a new command.",
            )
        edit_id = edit.get("editId") if isinstance(edit.get("editId"), str) else ""
        if edit_id in self._voided_edit_ids:
            return failure(
                INVALID_GRAPH,
                "This edit ID was undone and cannot be replayed; submit a new edit.",
                "editId",
            )
        signature = js_json_dumps(edit)
        replay = self._receipts.get(edit_id)
        if replay is not None:
            if replay["signature"] != signature:
                return failure(INVALID_GRAPH, "The edit ID was already used for a different edit.", "editId")
            result = _snapshot(replay["commit"])
            result["replayed"] = True
            return ok(result)
        staged = self._stage_edit(edit)
        if not staged["ok"]:
            return staged
        stage = staged["value"]["stage"]
        graph_commit = staged["value"]["graphCommit"]
        next_state = self._next_state(stage)
        receipt_value = self._receipt_value(edit_id, next_state, stage, graph_commit)
        commit_value = {
            "graph": _snapshot(next_state["graph"]),
            "definitions": _snapshot(next_state["definitions"]),
            "revision": _current_revision(next_state),
            "receipt": _snapshot(receipt_value),
            "replayed": False,
        }
        self._previous = self._state
        self._state = next_state
        if graph_commit is not None:
            self._last_graph_commit = graph_commit
        self._last_receipt = receipt_value
        self._receipts[edit_id] = {
            "signature": signature,
            "state": next_state,
            "receipt": receipt_value,
            "commit": commit_value,
        }
        if stage["graph_command"] is not None:
            self._document_command_ids.add(stage["graph_command"].get("commandId"))
        return ok(_snapshot(commit_value))

    # -- undo ------------------------------------------------------------

    @_synchronized
    def undo(self) -> dict:
        if self._previous is None:
            return failure(NOT_FOUND, "There is no earlier workspace state to undo.")
        undone_from = _current_revision(self._state)
        restored = _snapshot(self._previous)
        next_graph_revision = max(undone_from["graphRevision"], restored["graph"].get("revision")) + 1
        next_definition_revision = max(
            undone_from["definitionRevision"], restored["definition_revision"]) + 1
        state: Dict[str, Any] = {
            **restored,
            "graph": {**restored["graph"], "revision": next_graph_revision},
            "definition_revision": next_definition_revision,
        }
        self._state = state
        self._previous = None
        for request_id in list(self._receipts.keys()):
            self._voided_edit_ids.add(request_id)
        for command_id in list(self._graph_receipts.keys()):
            self._voided_command_ids.add(command_id)
        for command_id in self._document_command_ids:
            self._voided_command_ids.add(command_id)
        self._document_command_ids.clear()
        self._graph_receipts.clear()
        self._receipts.clear()
        self._undo_serial += 1
        self._last_graph_commit = None
        commit_value = {
            "graph": _snapshot(state["graph"]),
            "definitions": _snapshot(state["definitions"]),
            "revision": _current_revision(state),
            "receipt": _snapshot({
                "editId": (f"undo-{self._undo_serial}-{undone_from['graphRevision']}-"
                           f"{undone_from['definitionRevision']}"),
                "revision": _current_revision(state),
                "graphOperations": [],
                "definitionChanges": [],
                "commandId": None,
            }),
            "replayed": False,
        }
        self._last_receipt = commit_value["receipt"]
        return ok(commit_value)


# ---------------------------------------------------------------------------
# Factories
# ---------------------------------------------------------------------------


def create_subgraph_workspace(document: Any, options: Any) -> dict:
    """Create the in-memory authoring workspace for one document."""

    options = options or {}
    # Read numbers once, the way JSON.parse would, so validation, the snapshot
    # and every receipt work from the same value as the 03c Core boundary.
    document = normalize_numbers(document)
    modules = normalize_numbers(clone(options.get("modules")))
    if not is_record(document) or not isinstance(modules, (list, tuple)):
        return failure(INVALID_SCHEMA, "A workspace needs a document and registered modules.")
    initial_validation = validate_subgraph_document(document, modules)
    if not initial_validation["ok"]:
        return initial_validation
    state: Dict[str, Any] = {
        "graph": clone(document["graph"]),
        "definitions": clone(document.get("subgraphDefinitions")),
        "assets": clone(document.get("assets") if document.get("assets") is not None else []),
        "metadata": {
            "layout": clone(document.get("layout") if document.get("layout") is not None else {}),
            "nodeNames": clone(document.get("nodeNames")
                               if document.get("nodeNames") is not None else {}),
            "sampleBindings": clone(document.get("sampleBindings")
                                    if document.get("sampleBindings") is not None else {}),
        },
        "definition_layouts": clone(document.get("definitionLayouts")
                                    if document.get("definitionLayouts") is not None else {}),
        "definition_revision": 0,
    }
    if "definitionFormats" in document:
        state["definition_formats"] = clone(document.get("definitionFormats"))
    return ok(SubgraphWorkspace(modules, options, state))


def create_subgraph_workspace_from_project(project: dict, options: dict) -> dict:
    """Convenience: build a workspace from an in-memory v4 project value."""

    document: Dict[str, Any] = {
        "graph": clone(project.get("graph")),
        "subgraphDefinitions": clone(project.get("subgraphDefinitions")),
        "assets": clone(project.get("assets")),
        "layout": clone(project.get("layout")),
        "nodeNames": clone(project.get("nodeNames")),
        "sampleBindings": clone(project.get("sampleBindings")),
    }
    if "definitionLayouts" in project:
        document["definitionLayouts"] = clone(project.get("definitionLayouts"))
    if "definitionFormats" in project:
        document["definitionFormats"] = clone(project.get("definitionFormats"))
    return create_subgraph_workspace(document, options)
