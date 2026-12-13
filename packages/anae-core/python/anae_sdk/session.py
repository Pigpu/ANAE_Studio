"""One authoritative project session for the Python SDK (M2.5-07).

A :class:`ProjectSession` wraps exactly one accepted
``anae_core.workspace.SubgraphWorkspace`` and owns:

* the authoritative project state (graph + subgraph definitions + v4 assets +
  metadata) and its composite revision;
* every mutation: ``apply``/``commit``/``undo`` with the workspace's atomic,
  locked, receipt-based semantics preserved verbatim;
* a resumable ordered event stream (``events``/``event_stream``) that records
  one sequence per successful mutation plus execution events;
* project file save, execution preparation, render/preview/export/analysis and
  objective execution readings.

Queries always return detached copies (the workspace already deep-copies), so a
caller can never mutate the authoritative state through a query result. Reads
never publish; failed edits publish nothing. The Studio/FastAPI entry (card 08)
is meant to hold one ``Sdk`` and one session per open project and call exactly
these methods — this is the shared project state and revision stream.
"""

from __future__ import annotations

import base64
import hashlib
import os
import threading
import time
from array import array
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence

from anae_core import native_plan, project_v4, subgraph_document
from anae_core.validation import effective_input_ports

from . import analysis, project_io, render
from .errors import (
    ensure_result,
    internal_error,
    invalid_graph,
    invalid_schema,
    not_found,
    public_boundary,
    sdk_failure,
)
from .events import EventLog


class ProjectSession:
    """A single project's authoritative state, revision stream and renderer."""

    def __init__(self, sdk: Any, workspace: Any, session_id: str,
                 modules: Sequence[dict], *, path: Optional[str] = None,
                 diagnostics: Optional[Sequence[dict]] = None) -> None:
        self.session_id = session_id
        self.path = path
        self._sdk = sdk
        self._workspace = workspace
        self._modules = [dict(module) for module in modules]
        self._events = EventLog()
        self._render_lock = threading.RLock()
        # Serialises "publish the commit event for this commit" and keeps the
        # event stream ordered: a replayed command/edit finds the same commit
        # (or `replayed` flag) and publishes nothing the second time; commits are
        # flushed in graph-revision order even when another thread commits while
        # this call is between "committed" and "publish the event".
        self._publish_lock = threading.RLock()
        # Wait/notify on top of the publish lock: a reservation is taken before
        # the Core call, and a concurrent undo/document commit waits for the
        # authoritative Core receipt (or the owning apply to fill/release it)
        # instead of jumping the publish watermark over the reserved revision.
        self._publish_condition = threading.Condition(self._publish_lock)
        self._pending_graph_commits: Dict[int, dict] = {}
        self._published_graph_revision = int(
            (workspace.revision() or {}).get("graphRevision") or 0)
        self._closed = False
        self._diagnostics = [dict(item) for item in (diagnostics or [])]
        if self._diagnostics:
            self._events.append("project.diagnostics", self.revision(),
                                {"diagnostics": self._diagnostics})

    # -- lifecycle -------------------------------------------------------

    def _require_open(self, operation: str) -> Optional[dict]:
        if self._closed:
            return sdk_failure("INTERNAL", f"the session is closed; {operation} is not allowed.")
        return None

    def close(self) -> dict:
        """Close the session; idempotent. Does not delete the project file."""

        self._closed = True
        self._events.append("session.closed", self.revision(), {})
        return {"ok": True, "value": {"sessionId": self.session_id, "closed": True}}

    @property
    def closed(self) -> bool:
        return self._closed

    # -- revision / read-only queries -----------------------------------

    @staticmethod
    def _value(result: dict) -> Any:
        return result.get("value") if isinstance(result, dict) and result.get("ok") else None

    def revision(self) -> dict:
        return self._workspace.revision()

    def snapshot(self) -> dict:
        return self._workspace.snapshot()

    def read_graph(self) -> dict:
        return self._workspace.read_graph()

    def read_document(self) -> dict:
        return self._workspace.read_document()

    def definitions(self) -> List[dict]:
        return self._workspace.definitions()

    def assets(self) -> List[dict]:
        return self._workspace.assets()

    def metadata(self) -> dict:
        return self._workspace.metadata()

    def modules(self) -> List[dict]:
        return self._workspace.modules()

    def last_commit(self) -> Optional[dict]:
        return self._workspace.last_commit()

    def last_receipt(self) -> Optional[dict]:
        return self._workspace.last_document_commit()

    def diagnostics(self) -> dict:
        problems = subgraph_document.subgraph_document_diagnostics(
            self.read_document(), self._modules)
        return {"ok": True, "value": {"diagnostics": problems,
                                      "revision": self.revision()}}

    def graph_query(self) -> dict:
        """Structure + effective ports + definition/public-parameter facts."""

        document = self.read_document()
        graph = document["graph"]
        modules_by_key: Dict[str, dict] = {}
        for module in self._workspace.modules():
            modules_by_key[f"{module.get('id')}@{module.get('version')}"] = module
        nodes: List[dict] = []
        for node in graph.get("nodes", []):
            definition = modules_by_key.get(f"{node.get('moduleId')}@{node.get('moduleVersion')}", {})
            ports = effective_input_ports(node, definition)
            nodes.append({
                "id": node.get("id"),
                "moduleId": node.get("moduleId"),
                "moduleVersion": node.get("moduleVersion"),
                "layerId": node.get("layerId"),
                "parameters": node.get("parameters", {}),
                "envelopes": node.get("envelopes", {}),
                "inputs": ports.get("value", []) if isinstance(ports, dict) else [],
                "outputs": definition.get("outputs", []),
            })
        definitions = []
        for definition in document.get("subgraphDefinitions", []):
            definitions.append({
                "id": definition.get("id"),
                "version": definition.get("version"),
                "description": definition.get("description"),
                "publicParameters": definition.get("parameters", []),
                "inputs": definition.get("inputs", []),
                "outputs": definition.get("outputs", []),
            })
        return {
            "ok": True,
            "value": {
                "revision": self.revision(),
                "graph": {
                    "graphId": graph.get("graphId"),
                    "seed": graph.get("seed"),
                    "layers": graph.get("layers", []),
                    "nodes": nodes,
                    "connections": graph.get("connections", []),
                    "timeline": graph.get("timeline", []),
                    "output": graph.get("output"),
                },
                "definitions": definitions,
                "assets": [self._asset_metadata(asset) for asset in document.get("assets", [])],
            },
        }

    def list_node_ports(self, node_id: str) -> dict:
        if not isinstance(node_id, str) or not node_id:
            return invalid_schema("list_node_ports", "nodeId must be a non-empty string.")
        document = self.read_document()
        node = next((item for item in document["graph"].get("nodes", [])
                     if item.get("id") == node_id), None)
        if node is None:
            return not_found("list_node_ports", f"node {node_id} does not exist.")
        definition = next(
            (item for item in self._workspace.modules()
             if item.get("id") == node.get("moduleId")
             and item.get("version") == node.get("moduleVersion")),
            {},
        )
        ports = effective_input_ports(node, definition)
        if not ports["ok"]:
            return ports
        return {
            "ok": True,
            "value": {
                "nodeId": node_id,
                "moduleId": node.get("moduleId"),
                "moduleVersion": node.get("moduleVersion"),
                "inputs": ports["value"],
                "outputs": definition.get("outputs", []),
            },
        }

    def expand(self) -> dict:
        document = self.read_document()
        # Match the accepted execution path exactly: the expansion entry point is
        # called as (graph, definitions, modules_with_definitions(modules, defs)).
        from anae_core.authoring import modules_with_definitions
        from anae_core.subgraph import expand_subgraphs_with_sources

        definitions = document.get("subgraphDefinitions", [])
        return expand_subgraphs_with_sources(
            document["graph"], definitions,
            modules_with_definitions(self._modules, definitions))

    # -- samples / assets ------------------------------------------------

    @staticmethod
    def _asset_metadata(asset: Mapping[str, Any]) -> dict:
        payload = asset.get("bytes") or ""
        try:
            raw_bytes = (len(payload) // 4) * 3
            if payload.endswith("=="):
                raw_bytes -= 2
            elif payload.endswith("="):
                raw_bytes -= 1
        except (TypeError, ValueError):
            raw_bytes = 0
        return {
            "assetId": asset.get("assetId"),
            "name": asset.get("name"),
            "mimeType": asset.get("mimeType"),
            "bytes": raw_bytes,
            "payloadChars": len(payload) if isinstance(payload, str) else 0,
        }

    @staticmethod
    def _channel_count(value: Any) -> Optional[int]:
        if isinstance(value, bool):
            return None
        if isinstance(value, int):
            return value
        if isinstance(value, (list, tuple)):
            return len(value)
        return None

    def _resolved_assets(self) -> dict:
        return project_v4.resolve_v4_project_assets({"assets": self.assets()})

    def samples(self) -> dict:
        resolved = self._resolved_assets()
        if not resolved["ok"]:
            return resolved
        resolved_by_id = {asset.get("assetId"): asset for asset in resolved["value"]["assets"]}
        assets = []
        for declared in self.assets():
            metadata = self._asset_metadata(declared)
            facts = resolved_by_id.get(declared.get("assetId"), {})
            metadata.update({
                "sampleRate": facts.get("sampleRate"),
                "durationSeconds": facts.get("durationSeconds"),
                "channels": self._channel_count(facts.get("channels")),
                "handle": facts.get("handle"),
            })
            assets.append(metadata)
        return {
            "ok": True,
            "value": {
                "assets": assets,
                "sampleBindings": self.metadata().get("sampleBindings", {}),
            },
        }

    def sample_audio(self, asset_id: str) -> dict:
        resolved = self._resolved_assets()
        if not resolved["ok"]:
            return resolved
        asset = next((item for item in resolved["value"]["assets"]
                      if item.get("assetId") == asset_id), None)
        if asset is None:
            return not_found("sample_audio", f"asset {asset_id} does not exist.")
        declared = next((item for item in self.assets()
                         if item.get("assetId") == asset_id), None)
        if declared is None:
            return not_found("sample_audio", f"asset {asset_id} has no embedded bytes.")
        try:
            data = base64.b64decode(str(declared.get("bytes") or ""), validate=True)
        except (ValueError, TypeError) as error:
            return sdk_failure("INVALID_SCHEMA", f"sample_audio: unreadable asset ({error}).")
        decoded = analysis.decode_pcm16_samples(data)
        if not decoded["ok"]:
            return decoded
        return {
            "ok": True,
            "value": {
                "assetId": asset_id,
                "sampleRate": decoded["value"]["sampleRate"],
                "channels": decoded["value"]["channels"],
                "frames": decoded["value"]["frames"],
                "samples": decoded["value"]["samples"],
            },
        }

    def import_sample(self, source: Any, *, name: Optional[str] = None,
                      asset_id: Optional[str] = None,
                      edit_id: Optional[str] = None) -> dict:
        """Import a PCM16 WAV file/bytes as an embedded v4 asset (content-id)."""

        closed = self._require_open("import_sample")
        if closed is not None:
            return closed
        try:
            if isinstance(source, (str, os.PathLike)):
                data = Path(source).read_bytes()
                default_name = os.path.basename(str(source))
            elif isinstance(source, (bytes, bytearray)):
                data = bytes(source)
                default_name = "sample.wav"
            else:
                return invalid_schema("import_sample", "source must be a path or WAV bytes.")
        except OSError as error:
            return internal_error("import_sample", error)
        parsed = analysis.parse_pcm16_wav(data)
        if not parsed["ok"]:
            return parsed
        content_id = hashlib.sha256(data).hexdigest()
        asset = {
            "assetId": asset_id or content_id,
            "name": name or default_name,
            "mimeType": "audio/wav",
            "bytes": base64.b64encode(data).decode("ascii"),
        }
        operation = {"type": "asset.put", "asset": asset}
        # The commit and its follow-up event belong to one ordered publication
        # boundary, so a concurrent caller never sees `sample.imported` reordered
        # before the `project.committed` that made the asset durable.
        with self._publish_lock:
            result = self.commit_operations(
                [operation],
                edit_id=edit_id or f"sdk-sample-{content_id[:16]}",
            )
            if not result["ok"]:
                return result
            self._events.append("sample.imported", result["value"]["revision"],
                                {"asset": self._asset_metadata(asset),
                                 "sample": parsed["value"]})
        return {
            "ok": True,
            "value": {
                **self._asset_metadata(asset),
                "sampleRate": parsed["value"]["sampleRate"],
                "channels": parsed["value"]["channels"],
                "frames": parsed["value"]["frames"],
                "durationSeconds": parsed["value"]["durationSeconds"],
                "revision": result["value"]["revision"],
            },
        }

    # -- authoritative snapshot capture ---------------------------------

    @staticmethod
    def _document_from_snapshot(snapshot: Mapping[str, Any]) -> dict:
        """Build the authored document from one ``workspace.snapshot()`` value.

        ``SubgraphWorkspace.snapshot()`` returns graph, definitions, assets,
        metadata, layout maps and the composite revision in a single locked
        read; rendering and saving use this one value so the revision check, the
        plan input and the reported revision can never come from different
        states.
        """

        metadata = snapshot.get("metadata") or {}
        document = {
            "graph": snapshot.get("graph"),
            "subgraphDefinitions": snapshot.get("subgraphDefinitions"),
            "assets": snapshot.get("assets"),
            "layout": metadata.get("layout"),
            "nodeNames": metadata.get("nodeNames"),
            "sampleBindings": metadata.get("sampleBindings"),
            "definitionLayouts": snapshot.get("definitionLayouts"),
        }
        if "definitionFormats" in snapshot:
            document["definitionFormats"] = snapshot.get("definitionFormats")
        return document

    def _capture_state(self) -> dict:
        """Atomic ``(document, revision)`` pair for a long-running operation."""

        snapshot = self._workspace.snapshot()
        return {
            "document": self._document_from_snapshot(snapshot),
            "revision": snapshot["revision"],
        }

    # -- event publication / commit boundary ----------------------------

    def _history_commit(self, target: int) -> Optional[dict]:
        """The Workspace's own receipt for an accepted graph revision (M2.5-07c).

        ``last_commit()`` only holds the newest receipt; the Workspace keeps every
        accepted revision for the session so a later commit cannot overwrite an
        unpublished one.
        """

        getter = getattr(self._workspace, "graph_commit", None)
        if getter is None:
            return None
        try:
            record = getter(target)
        except Exception:  # noqa: BLE001 - older/mock workspaces fall back
            return None
        if (isinstance(record, dict)
                and isinstance(record.get("commit"), dict)
                and isinstance(record.get("revision"), dict)):
            return record
        return None

    def _authoritative_commit(self, command: Mapping[str, Any],
                              target: int) -> Optional[dict]:
        """The Core receipt for exactly this command/revision, when available."""

        command_id = command.get("commandId")
        if not isinstance(command_id, str) or not command_id:
            return None
        record = self._history_commit(target)
        if record is not None:
            payload = record["commit"].get("payload")
            if isinstance(payload, dict) and payload.get("commandId") == command_id:
                return record["commit"]
        try:
            candidate = self._workspace.last_commit()
        except Exception:  # noqa: BLE001 - publication falls back to the command
            return None
        payload = candidate.get("payload") if isinstance(candidate, dict) else None
        if (isinstance(payload, dict)
                and payload.get("commandId") == command_id
                and payload.get("revision") == target):
            return candidate
        return None

    def _graph_commit_event(self, command: Mapping[str, Any], target: int,
                            before: Mapping[str, Any],
                            *, commit: Optional[dict] = None) -> tuple:
        """The ``graph.committed`` record for this command/revision + revision."""

        command_id = command.get("commandId")
        graph_id = command.get("graphId") or before.get("graphId")
        if commit is None:
            commit = self._authoritative_commit(command, target)
        if commit is None:
            commit = {
                "schemaVersion": "0.2.0",
                "taskId": command_id,
                "sequence": 1,
                "type": "graph.committed",
                "payload": {
                    "graphId": graph_id,
                    "revision": target,
                    "commandId": command_id,
                    "operations": list(command.get("operations") or []),
                },
            }
        try:
            snapshot = self._workspace.snapshot()
            revision = snapshot["revision"]
            if revision.get("graphRevision") != target:
                revision = {
                    "graphId": graph_id,
                    "graphRevision": target,
                    "definitionRevision": revision.get(
                        "definitionRevision", before.get("definitionRevision")),
                }
        except Exception:  # noqa: BLE001 - diagnostics must not fail the publish
            revision = {
                "graphId": graph_id,
                "graphRevision": target,
                "definitionRevision": before.get("definitionRevision"),
            }
        return commit, revision

    def _reserve_graph_commit(self, target: int, command: Mapping[str, Any],
                              before: Mapping[str, Any]) -> Optional[object]:
        """Reserve a revision before the Core call so it cannot be skipped."""

        token = object()
        with self._publish_condition:
            if target <= self._published_graph_revision:
                return None
            if target not in self._pending_graph_commits:
                self._pending_graph_commits[target] = {
                    "command": dict(command),
                    "before": dict(before),
                    "commit": None,
                    "revision": None,
                    "token": token,
                }
                self._publish_condition.notify_all()
                return token
        return None

    def _authoritative_commit_any(self, target: int) -> Optional[dict]:
        """The Core receipt currently held for a revision, whatever command won."""

        record = self._history_commit(target)
        if record is not None:
            return record["commit"]
        try:
            candidate = self._workspace.last_commit()
        except Exception:  # noqa: BLE001 - publication falls back to the command
            return None
        payload = candidate.get("payload") if isinstance(candidate, dict) else None
        if isinstance(payload, dict) and payload.get("revision") == target:
            return candidate
        return None

    def _event_from_authoritative_commit(self, target: int,
                                         before: Mapping[str, Any],
                                         commit: dict) -> tuple:
        payload = commit.get("payload") if isinstance(commit.get("payload"), dict) else {}
        command = {
            "commandId": payload.get("commandId"),
            "graphId": payload.get("graphId"),
            "operations": list(payload.get("operations") or []),
        }
        return self._graph_commit_event(command, target, before, commit=commit)

    def _release_graph_commit_reservation(self, target: Optional[int],
                                          token: Optional[object]) -> None:
        if target is None or token is None:
            return
        with self._publish_condition:
            entry = self._pending_graph_commits.get(target)
            if (entry is None or entry.get("token") is not token
                    or entry.get("commit") is not None):
                return
            # Another command may have won this revision while this apply was in
            # flight (and this command is now failing). Keep that authoritative
            # Core receipt instead of dropping the queue slot and losing the
            # winner's event when the watermark advances.
            record = self._history_commit(target)
            if record is not None:
                entry["commit"], entry["revision"] = record["commit"], record["revision"]
                self._flush_graph_commits_locked()
            else:
                commit = self._authoritative_commit_any(target)
                if commit is not None:
                    entry["commit"], entry["revision"] = \
                        self._event_from_authoritative_commit(target, entry["before"], commit)
                    self._flush_graph_commits_locked()
                else:
                    del self._pending_graph_commits[target]
            self._publish_condition.notify_all()

    def _wait_for_reserved_commit_locked(self, target: int, entry: dict,
                                         timeout: float = 30.0) -> bool:
        """Wait for a reserved revision's authoritative Core receipt."""

        deadline = time.monotonic() + timeout
        while True:
            if entry.get("commit") is not None:
                return True
            if self._pending_graph_commits.get(target) is not entry:
                return False
            record = self._history_commit(target)
            if record is not None:
                entry["commit"], entry["revision"] = record["commit"], record["revision"]
                return True
            commit = self._authoritative_commit(entry["command"], target)
            if commit is not None:
                entry["commit"], entry["revision"] = self._graph_commit_event(
                    entry["command"], target, entry["before"], commit=commit)
                return True
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return False
            self._publish_condition.wait(min(0.01, remaining))

    def _flush_graph_commits_locked(self, *, require_committed: bool = False) -> None:
        """Publish contiguous queued graph commits (caller holds the lock)."""

        while True:
            target = self._published_graph_revision + 1
            entry = self._pending_graph_commits.get(target)
            record = self._history_commit(target)
            if record is not None:
                if entry is None:
                    entry = {
                        "command": {},
                        "before": {},
                        "commit": None,
                        "revision": None,
                        "token": None,
                    }
                    self._pending_graph_commits[target] = entry
                if entry.get("commit") is None:
                    entry["commit"] = record["commit"]
                    entry["revision"] = record["revision"]
            if entry is None:
                return
            if entry.get("commit") is None:
                if require_committed:
                    if not self._wait_for_reserved_commit_locked(target, entry):
                        return
                    continue
                return
            self._events.append("graph.committed", entry["revision"], entry["commit"])
            self._pending_graph_commits.pop(target, None)
            self._published_graph_revision = target
            self._publish_condition.notify_all()

    def _publish_graph_commit(self, target: int, command: Mapping[str, Any],
                              before: Mapping[str, Any]) -> None:
        """Fill this call's reserved revision and flush every contiguous one."""

        with self._publish_condition:
            if target <= self._published_graph_revision:
                return
            entry = self._pending_graph_commits.get(target)
            if entry is None:
                entry = {
                    "command": dict(command),
                    "before": dict(before),
                    "commit": None,
                    "revision": None,
                    "token": None,
                }
                self._pending_graph_commits[target] = entry
            entry["command"] = dict(command)
            entry["before"] = dict(before)
            record = self._history_commit(target)
            if record is not None and entry.get("commit") is None:
                entry["commit"], entry["revision"] = record["commit"], record["revision"]
            if entry.get("commit") is None:
                entry["commit"], entry["revision"] = self._graph_commit_event(
                    command, target, before)
            self._flush_graph_commits_locked()
            self._publish_condition.notify_all()

    # -- mutations -------------------------------------------------------

    def apply(self, command: Any, *, record_history: bool = True) -> dict:
        closed = self._require_open("apply")
        if closed is not None:
            return closed
        before = self._workspace.revision()
        target: Optional[int] = None
        token: Optional[object] = None
        if isinstance(command, Mapping):
            command_id = command.get("commandId")
            expected = command.get("expectedRevision")
            if (isinstance(command_id, str) and command_id
                    and isinstance(expected, int) and not isinstance(expected, bool)
                    and expected >= 0):
                target = expected + 1
                token = self._reserve_graph_commit(target, command, before)
        try:
            result = self._workspace.apply_graph(command, record_history=record_history)
        except BaseException:
            self._release_graph_commit_reservation(target, token)
            raise
        if result.get("ok"):
            if target is not None and isinstance(command, Mapping):
                self._publish_graph_commit(target, command, before)
        else:
            self._release_graph_commit_reservation(target, token)
        return result

    def build_command(self, operations: Any, *, command_id: Optional[str] = None,
                      expected_revision: Optional[int] = None,
                      graph_id: Optional[str] = None) -> dict:
        revision = self.revision()
        return {
            "schemaVersion": "0.2.0",
            "type": "graph.apply",
            "graphId": graph_id or revision["graphId"],
            "commandId": command_id or self._sdk.next_id("cmd"),
            "expectedRevision": (
                revision["graphRevision"] if expected_revision is None
                else expected_revision
            ),
            "operations": list(operations or []),
        }

    def apply_operations(self, operations: Any, *, command_id: Optional[str] = None,
                         expected_revision: Optional[int] = None,
                         record_history: bool = True) -> dict:
        if not isinstance(operations, (list, tuple)) or len(operations) == 0:
            return invalid_schema("apply_operations", "at least one operation is required.")
        return self.apply(self.build_command(operations, command_id=command_id,
                                             expected_revision=expected_revision),
                          record_history=record_history)

    def preflight(self, edit: Any) -> dict:
        return self._workspace.preflight(edit)

    def build_edit(self, operations: Any, *, edit_id: Optional[str] = None,
                   expected_graph_revision: Optional[int] = None,
                   expected_definition_revision: Optional[int] = None) -> dict:
        revision = self.revision()
        return {
            "editId": edit_id or self._sdk.next_id("edit"),
            "expectedGraphRevision": (
                revision["graphRevision"] if expected_graph_revision is None
                else expected_graph_revision
            ),
            "expectedDefinitionRevision": (
                revision["definitionRevision"] if expected_definition_revision is None
                else expected_definition_revision
            ),
            "operations": list(operations or []),
        }

    def commit(self, edit: Any, *, record_history: bool = True) -> dict:
        closed = self._require_open("commit")
        if closed is not None:
            return closed
        with self._publish_condition:
            # A graph command may have committed in Core but not yet published its
            # event (the reservation window). Resolve that authoritative receipt
            # before this document commit appends its own record / moves the
            # watermark, so no event is skipped or reordered.
            self._flush_graph_commits_locked(require_committed=True)
            result = self._workspace.commit(edit, record_history=record_history)
            if result["ok"] and not result["value"].get("replayed"):
                value = result["value"]
                self._events.append("project.committed", value["revision"],
                                    value.get("receipt"))
                self._published_graph_revision = max(
                    self._published_graph_revision,
                    int(value["revision"].get("graphRevision") or 0))
                self._flush_graph_commits_locked()
                self._publish_condition.notify_all()
        return result

    def commit_operations(self, operations: Any, *, edit_id: Optional[str] = None,
                          expected_graph_revision: Optional[int] = None,
                          expected_definition_revision: Optional[int] = None,
                          record_history: bool = True) -> dict:
        if not isinstance(operations, (list, tuple)) or len(operations) == 0:
            return invalid_schema("commit_operations", "at least one operation is required.")
        edit = self.build_edit(
            operations, edit_id=edit_id,
            expected_graph_revision=expected_graph_revision,
            expected_definition_revision=expected_definition_revision)
        return self.commit(edit, record_history=record_history)

    def undo(self, *, expected_graph_revision: Optional[int] = None,
             expected_definition_revision: Optional[int] = None) -> dict:
        closed = self._require_open("undo")
        if closed is not None:
            return closed
        with self._publish_condition:
            self._flush_graph_commits_locked(require_committed=True)
            result = self._workspace.undo(
                expected_graph_revision=expected_graph_revision,
                expected_definition_revision=expected_definition_revision)
            if result["ok"] and not result["value"].get("replayed"):
                value = result["value"]
                self._events.append("graph.undone", value["revision"],
                                    value.get("receipt"))
                self._published_graph_revision = max(
                    self._published_graph_revision,
                    int(value["revision"].get("graphRevision") or 0))
                self._flush_graph_commits_locked()
                self._publish_condition.notify_all()
        return result

    def redo(self, *, expected_graph_revision: Optional[int] = None,
             expected_definition_revision: Optional[int] = None) -> dict:
        """Re-apply the last undone workspace state (M2.5-10f-02).

        Like :meth:`undo`, the restored content is published under a fresh,
        larger revision and the whole document (graph, definitions, assets,
        metadata, layouts) comes back from that one state.
        """

        closed = self._require_open("redo")
        if closed is not None:
            return closed
        with self._publish_condition:
            self._flush_graph_commits_locked(require_committed=True)
            result = self._workspace.redo(
                expected_graph_revision=expected_graph_revision,
                expected_definition_revision=expected_definition_revision)
            if result["ok"] and not result["value"].get("replayed"):
                value = result["value"]
                self._events.append("graph.redone", value["revision"],
                                    value.get("receipt"))
                self._published_graph_revision = max(
                    self._published_graph_revision,
                    int(value["revision"].get("graphRevision") or 0))
                self._flush_graph_commits_locked()
                self._publish_condition.notify_all()
        return result

    def history(self) -> dict:
        closed = self._require_open("history")
        if closed is not None:
            return closed
        return self._workspace.history()

    # -- project file IO -------------------------------------------------

    def save(self, path: os.PathLike | str) -> dict:
        closed = self._require_open("save")
        if closed is not None:
            return closed
        # One authoritative snapshot: the serialized document and the revision
        # reported by the receipt/event are the revision actually written to disk,
        # even if an edit commits while the file is being written.
        captured = self._capture_state()
        document = captured["document"]
        revision = captured["revision"]
        serialized = project_io.serialize_document(document, self._modules)
        if not serialized["ok"]:
            return serialized
        written = project_io.write_text_atomic(path, serialized["value"])
        if not written["ok"]:
            return written
        self.path = written["value"]["path"]
        result = {"ok": True, "value": {
            **written["value"],
            "revision": revision,
            "diagnostics": self._diagnostics,
        }}
        with self._publish_lock:
            self._events.append("project.saved", revision,
                                {"path": result["value"]["path"],
                                 "sha256": result["value"]["sha256"],
                                 "bytes": result["value"]["bytes"]})
        return result

    # -- execution preparation / rendering ------------------------------

    def prepare_plan(self, **options: Any) -> dict:
        captured = self._capture_state()
        return render.build_plan(captured["document"], self._modules, options)

    _RENDER_ALIASES = {
        "duration_seconds": "durationSeconds",
        "sample_rate": "sampleRate",
        "block_frames": "blockFrames",
        "expected_revision": "expectedRevision",
        "sample_assets": "sampleAssets",
        "durationSeconds": "durationSeconds",
        "sampleRate": "sampleRate",
        "blockFrames": "blockFrames",
        "expectedRevision": "expectedRevision",
        "frames": "frames",
        "channels": "channels",
        "seed": "seed",
        "limits": "limits",
        "sampleAssets": "sampleAssets",
    }

    def _translate_render_options(self, options: Mapping[str, Any]) -> dict:
        translated: dict = {}
        for key, value in options.items():
            target = self._RENDER_ALIASES.get(key)
            if target is not None:
                translated[target] = value
        return translated

    def _render(self, operation: str, options: Mapping[str, Any],
                progress: Any = None, cancel: Any = None) -> dict:
        closed = self._require_open(operation)
        if closed is not None:
            return closed
        translated = self._translate_render_options(options)
        expected_revision = translated.pop("expectedRevision", None)
        # One authoritative snapshot: the expected-revision check, the plan input
        # and the reported revision all come from this single value. The project
        # lock is released before planning, DSP, disk I/O and user callbacks, so
        # edits stay possible during a long render.
        captured = self._capture_state()
        revision = captured["revision"]
        if expected_revision is not None and expected_revision != revision["graphRevision"]:
            return sdk_failure(
                "REVISION_CONFLICT",
                f"The rendered snapshot is graph revision {revision['graphRevision']}; "
                f"the request expected {expected_revision}.",
                "/expectedRevision",
            )
        plan_options = dict(translated)
        plan_options.setdefault("sampleRate", render.DEFAULT_SAMPLE_RATE)
        plan_options.setdefault("blockFrames", render.DEFAULT_BLOCK_FRAMES)
        plan_options.setdefault("channels", render.DEFAULT_CHANNELS)
        plan_options.setdefault("durationSeconds", 1.0)
        plan_result = render.build_plan(captured["document"], self._modules, plan_options)
        if not plan_result["ok"]:
            return plan_result
        library = self._sdk.library()
        if not library["ok"]:
            return library
        with self._render_lock:
            self._events.append(f"{operation}.started", revision,
                                {"options": plan_options})
            outcome = render.render_plan(
                plan_result["value"], library["value"], operation=operation,
                progress=progress, cancel=cancel)
            if not outcome["ok"]:
                return outcome
            value = outcome["value"]
            wav = render.wav_bytes_for_render(value)
            value.update({
                # The revision this PCM was rendered from (the captured snapshot)
                # and the current one (an edit may have committed meanwhile).
                "revision": revision,
                "revisionAfter": self.revision(),
                "wav": wav,
                "wavBytes": len(wav),
                "wavSha256": hashlib.sha256(wav).hexdigest(),
                "plan": plan_result["value"],
            })
            self._events.append(f"{operation}.completed", value["revision"], {
                "frames": value["frames"],
                "durationSeconds": value["durationSeconds"],
                "wavBytes": value["wavBytes"],
                "wavSha256": value["wavSha256"],
                "stats": value["stats"],
                "renderAllocations": value["renderAllocations"],
            })
            return {"ok": True, "value": value}

    def render(self, **options: Any) -> dict:
        return self._render("render", options,
                            progress=options.get("progress"), cancel=options.get("cancel"))

    def preview(self, duration_seconds: float = 0.5, **options: Any) -> dict:
        preview_options = {
            "durationSeconds": duration_seconds,
            "sampleRate": options.pop("sample_rate", options.pop("sampleRate",
                                                                 render.DEFAULT_SAMPLE_RATE)),
            "channels": options.pop("channels", render.DEFAULT_CHANNELS),
            "blockFrames": options.pop("block_frames", options.pop("blockFrames",
                                                                   render.DEFAULT_BLOCK_FRAMES)),
        }
        preview_options.update(options)
        return self._render("preview", preview_options)

    def export(self, path: os.PathLike | str, **options: Any) -> dict:
        rendered = self.render(**options)
        if not rendered["ok"]:
            return rendered
        data = rendered["value"]["wav"]
        target = os.fspath(path)
        try:
            directory = os.path.dirname(os.path.abspath(target))
            os.makedirs(directory, exist_ok=True)
            temporary = target + ".tmp"
            with open(temporary, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, target)
        except OSError as error:
            return internal_error("export", error)
        value = {
            "path": target,
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "revision": rendered["value"]["revision"],
            "frames": rendered["value"]["frames"],
            "durationSeconds": rendered["value"]["durationSeconds"],
            "stats": rendered["value"]["stats"],
            "renderAllocations": rendered["value"]["renderAllocations"],
        }
        self._events.append("export.completed", value["revision"],
                            {"path": target, "sha256": value["sha256"],
                             "bytes": value["bytes"]})
        return {"ok": True, "value": value}

    def export_plan(self, path: os.PathLike | str, **options: Any) -> dict:
        plan_result = self.prepare_plan(**options)
        if not plan_result["ok"]:
            return plan_result
        written = native_plan.write_native_plan(plan_result["value"], path)
        if written["ok"]:
            graph = plan_result["value"].get("graph") or {}
            plan_revision = {
                "graphId": graph.get("graphId"),
                "graphRevision": graph.get("revision"),
                "definitionRevision": self.revision().get("definitionRevision"),
            }
            self._events.append("plan.exported", plan_revision, written["value"])
        return written

    # -- analysis --------------------------------------------------------

    def analyze(self, *, render_result: Optional[Mapping[str, Any]] = None,
                **options: Any) -> dict:
        rendered = render_result if render_result is not None else self.render(**options)
        if isinstance(rendered, Mapping) and rendered.get("ok") is True:
            value = rendered.get("value")
        elif isinstance(rendered, Mapping) and "samples" in rendered:
            value = rendered
        elif isinstance(rendered, Mapping):
            return rendered
        else:
            return invalid_schema("analyze", "render_result must be a render result.")
        if not isinstance(value, Mapping) or "samples" not in value:
            return invalid_schema("analyze", "render_result has no PCM samples.")
        analyzed = analysis.analyze_samples(
            value["samples"], value["sampleRate"], value["channels"],
            stats=value.get("stats"),
            render_allocations=value.get("renderAllocations"),
            wav_bytes=value.get("wav"),
        )
        if not analyzed["ok"]:
            return analyzed
        analyzed["value"]["revision"] = value.get("revision", self.revision())
        return analyzed

    def analyze_pcm(self, wav: bytes) -> dict:
        return analysis.parse_pcm16_wav(wav)

    # -- events ----------------------------------------------------------

    def events(self, after_sequence: int = 0) -> dict:
        # The list and the resumable cursor come from one read: the cursor is the
        # last recorded event of the returned page (or the requested one when the
        # page is empty), never a separately read "current" sequence. A commit
        # that lands between the two old reads therefore cannot be skipped.
        if not isinstance(after_sequence, int) or isinstance(after_sequence, bool):
            after_sequence = 0
        page = self._events.since(after_sequence)
        cursor = page[-1]["sequence"] if page else after_sequence
        return {"ok": True, "value": {
            "events": page,
            "lastSequence": cursor,
            "revision": self.revision(),
        }}

    def event_stream(self, after_sequence: int = 0, timeout: Optional[float] = None) -> Any:
        return self._events.stream(after_sequence, timeout=timeout,
                                   stop=lambda: self._closed)

    def last_sequence(self) -> int:
        return self._events.last_sequence


# Every public result-returning method normalises Core/Workspace diagnostic
# paths to public JSON Pointers (or omits them); see errors.public_result.
for _public_method in (
    "apply", "apply_operations", "preflight", "commit", "commit_operations",
    "undo", "save", "prepare_plan", "samples", "sample_audio", "import_sample",
    "expand", "diagnostics", "list_node_ports", "render", "preview", "export",
    "export_plan", "analyze", "analyze_pcm", "graph_query",
):
    setattr(ProjectSession, _public_method,
            public_boundary(getattr(ProjectSession, _public_method)))
