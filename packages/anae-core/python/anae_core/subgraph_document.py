"""Document validation, dependency facts and the execution boundary.

This is a port of ``packages/sdk/src/subgraph-document.ts`` from the accepted
M2-R baseline. A *document* is a call graph plus its exact-version subgraph
definition catalog. Nothing here persists or mutates a document: validation
returns structured diagnostics, preparation expands the calls, injects session
sample handles, builds the public execution plan and hands it to the
caller-owned renderer.

Porting notes:

* The soundgraph helpers this module needs (definition normalization, exact
  version validation, expansion and sample handle keys) come from
  :mod:`anae_core.subgraph`, the port of ``packages/soundgraph/src/subgraph.ts``.
  ``modulesWithDefinitions`` comes from :mod:`anae_core.authoring`, the port of
  ``packages/sdk/src/subgraph-authoring.ts``.
* JavaScript's ``undefined`` means the key is absent from the Python dict; an
  explicit ``null`` stays ``None``. Where the TypeScript baseline would throw a
  ``TypeError`` on a malformed free-form input (for example
  ``Object.entries(null)``), the Python port reads the value defensively and
  reports or skips it instead of raising. Parsed documents never hit those
  branches.
* ``validateSoundGraph`` is :func:`anae_core.validation.validate_graph` (the port
  of ``validateGraphWithOrder``); ``buildExecutionPlan`` is
  :func:`anae_core.execution_plan.build_execution_plan`.
"""

from __future__ import annotations

from typing import Any, Mapping, Optional, Sequence

from .authoring import modules_with_definitions
from .errors import (
    INVALID_GRAPH,
    INVALID_SCHEMA,
    UNKNOWN_MODULE,
    failure,
    is_finite_number,
    is_record,
    is_safe_integer,
    ok,
)
from .execution_plan import build_execution_plan
from .validation import validate_graph

# SoundGraph port dependency: the accepted SoundGraph behaviour lives in
# anae_core/subgraph.py (definition normalization/validation, call-site module
# descriptions, expansion and sample handle keys).
from .subgraph import (
    expand_subgraphs_with_sources,
    subgraph_sample_handle_key,
    validate_subgraph_definition,
)


MAX_PROJECT_ASSET_BYTES = 16 * 1024 * 1024

_UNDEFINED = object()


def _as_list(value: Any) -> list:
    return list(value) if isinstance(value, (list, tuple)) else []


def _nullish(value: Any, default: Any) -> Any:
    return default if value is None else value


def _js_spread(value: Any) -> dict:
    """JavaScript object spread: ``{...value}`` for a JSON-shaped value."""

    if isinstance(value, dict):
        return dict(value)
    if isinstance(value, str):
        return {str(index): character for index, character in enumerate(value)}
    if isinstance(value, (list, tuple)):
        return {str(index): item for index, item in enumerate(value)}
    return {}


def _js_entries(value: Any) -> list:
    """``Object.entries`` for a JSON-shaped value; primitives have no keys."""

    if isinstance(value, dict):
        return list(value.items())
    if isinstance(value, str):
        return [(str(index), character) for index, character in enumerate(value)]
    if isinstance(value, (list, tuple)):
        return [(str(index), item) for index, item in enumerate(value)]
    return []


def _js_string(value: Any) -> str:
    """``String(value)`` for diagnostic interpolation."""

    if value is _UNDEFINED:
        return "undefined"
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, str):
        return value
    if isinstance(value, (int, float)):
        from .jsjson import number_text

        return number_text(value)
    if isinstance(value, (list, tuple)):
        return ",".join(
            "" if item is None or item is _UNDEFINED else _js_string(item) for item in value
        )
    if isinstance(value, dict):
        return "[object Object]"
    return str(value)


def diagnostic(code: str, message: str, path: Optional[str] = None) -> dict:
    """One :class:`ProjectDiagnostic`; ``path`` stays absent when unknown."""

    result = {"code": code, "message": message}
    if path is not None:
        result["path"] = path
    return result


def _module_key(identifier: Any, version: Any) -> str:
    return f"{_js_string(identifier)}@{_js_string(version)}"


def _sample_bindings_of(definition: dict) -> list:
    """Declared internal sample slots; empty for 0.1.0/0.2.0 definitions."""

    samples = definition.get("samples")
    return _as_list(samples) if samples is not None else []


def graph_shape_diagnostics(graph: Any) -> list:
    """Structural check of the graph shape before deeper validation can run."""

    if not is_record(graph):
        return [diagnostic(INVALID_SCHEMA, "The document has no graph object.", "graph")]
    problems: list = []
    if graph.get("schemaVersion") not in ("0.1.0", "0.2.0"):
        problems.append(diagnostic(INVALID_SCHEMA, "Graph schemaVersion must be 0.1.0 or 0.2.0.", "graph.schemaVersion"))
    graph_id = graph.get("graphId")
    if not isinstance(graph_id, str) or len(graph_id) == 0:
        problems.append(diagnostic(INVALID_SCHEMA, "Graph graphId is missing.", "graph.graphId"))
    revision = graph.get("revision")
    if not is_safe_integer(revision) or revision < 0:
        problems.append(diagnostic(INVALID_SCHEMA, "Graph revision is invalid.", "graph.revision"))
    if not isinstance(graph.get("layers"), list):
        problems.append(diagnostic(INVALID_SCHEMA, "Graph layers are missing.", "graph.layers"))
    if not isinstance(graph.get("nodes"), list):
        problems.append(diagnostic(INVALID_SCHEMA, "Graph nodes are missing.", "graph.nodes"))
    if not isinstance(graph.get("connections"), list):
        problems.append(diagnostic(INVALID_SCHEMA, "Graph connections are missing.", "graph.connections"))
    if not isinstance(graph.get("timeline"), list):
        problems.append(diagnostic(INVALID_SCHEMA, "Graph timeline is missing.", "graph.timeline"))
    return problems


def definition_facts_of(definition: dict) -> dict:
    """Structural facts of one definition, derived without executing anything."""

    dependencies: list = []
    seen: set = set()
    for node in _as_list(definition.get("nodes")):
        if not is_record(node):
            continue
        module_id = node.get("moduleId")
        if not isinstance(module_id, str) or not module_id.startswith("anae.subgraph."):
            continue
        key = _module_key(module_id, node.get("moduleVersion"))
        if key in seen:
            continue
        seen.add(key)
        dependencies.append({"id": module_id, "version": node.get("moduleVersion")})

    sample_asset_ids: list = []
    for sample in _sample_bindings_of(definition):
        if not is_record(sample) or "assetId" not in sample:
            continue
        asset_id = sample["assetId"]
        if asset_id in sample_asset_ids:
            continue
        sample_asset_ids.append(asset_id)

    if definition.get("schemaVersion") == "0.1.0":
        input_ports = []
        for port in _as_list(definition.get("inputs")):
            item = _js_spread(port)
            item["targets"] = []
            input_ports.append(item)
        output_ports = []
        for port in _as_list(definition.get("outputs")):
            item = _js_spread(port)
            item.pop("source", None)
            if "output" in definition:
                item["source"] = definition["output"]
            output_ports.append(item)
    else:
        input_ports = definition.get("inputs")
        output_ports = definition.get("outputs")

    facts = {
        "id": definition.get("id"),
        "version": definition.get("version"),
        "schemaVersion": definition.get("schemaVersion"),
        "internalNodeCount": len(_as_list(definition.get("nodes"))),
        "internalConnectionCount": len(_as_list(definition.get("connections"))),
        "inputPorts": input_ports,
        "outputPorts": output_ports,
    }
    if "parameters" in definition:
        facts["parameters"] = definition["parameters"]
    facts["dependencies"] = dependencies
    facts["sampleAssetIds"] = sample_asset_ids
    return facts


def definition_catalog_facts(definitions: Sequence[dict]) -> dict:
    """Definition catalog facts and exact-version dependency edges."""

    facts = [definition_facts_of(definition) for definition in definitions]
    edges: list = []
    diagnostics: list = []
    for definition in definitions:
        by_key: dict = {}
        for node in _as_list(definition.get("nodes")):
            if not is_record(node):
                continue
            module_id = node.get("moduleId")
            if not isinstance(module_id, str) or not module_id.startswith("anae.subgraph."):
                continue
            key = _module_key(module_id, node.get("moduleVersion"))
            by_key.setdefault(key, []).append(node.get("id"))
        for key, call_node_ids in by_key.items():
            separator = key.rfind("@")
            identifier = key[:separator]
            version = key[separator + 1:]
            if not any(
                candidate.get("id") == identifier and candidate.get("version") == version
                for candidate in definitions
            ):
                diagnostics.append(diagnostic(
                    UNKNOWN_MODULE,
                    f"Definition {_js_string(definition.get('id'))}@{_js_string(definition.get('version'))} "
                    f"needs {key}, which is not in the catalog.",
                    f"subgraphDefinitions.{_js_string(definition.get('id'))}@{_js_string(definition.get('version'))}",
                ))
            edges.append({
                "from": {"id": definition.get("id"), "version": definition.get("version")},
                "to": {"id": identifier, "version": version},
                "callNodeIds": call_node_ids,
            })
    return {"facts": facts, "edges": edges, "diagnostics": diagnostics}


def definition_dependency_closure(
    definitions: Sequence[dict], identifier: str, version: str,
) -> list:
    """Exact-version transitive closure of one definition (itself excluded)."""

    by_key = {_module_key(definition.get("id"), definition.get("version")): definition for definition in definitions}
    result: list = []
    seen: set = set()

    def visit(reference: dict) -> None:
        definition = by_key.get(_module_key(reference.get("id"), reference.get("version")))
        if definition is None:
            return
        for dependency in definition_facts_of(definition)["dependencies"]:
            key = _module_key(dependency.get("id"), dependency.get("version"))
            if key in seen:
                continue
            seen.add(key)
            result.append(dependency)
            visit(dependency)

    visit({"id": identifier, "version": version})
    return result


def definition_cycle_diagnostics(definitions: Sequence[dict]) -> list:
    """Exact-version dependency cycles across the definition catalog."""

    by_key = {_module_key(definition.get("id"), definition.get("version")): definition for definition in definitions}
    problems: list = []
    state: dict = {}
    stack: list = []

    def visit(key: str) -> None:
        current = state.get(key)
        if current == "done":
            return
        if current == "visiting":
            cycle = [*stack[stack.index(key):], key]
            problems.append(diagnostic(
                INVALID_GRAPH,
                f"Subgraph definitions form a dependency cycle: {' -> '.join(cycle)}.",
                f"subgraphDefinitions.{key}",
            ))
            return
        definition = by_key.get(key)
        if definition is None:
            return
        state[key] = "visiting"
        stack.append(key)
        for node in _as_list(definition.get("nodes")):
            if not is_record(node):
                continue
            module_id = node.get("moduleId")
            if not isinstance(module_id, str) or not module_id.startswith("anae.subgraph."):
                continue
            visit(_module_key(module_id, node.get("moduleVersion")))
        stack.pop()
        state[key] = "done"

    for key in by_key:
        visit(key)
    return problems


def _metadata_diagnostics(document: dict, assets_present: bool) -> list:
    problems: list = []
    graph = document.get("graph") if is_record(document.get("graph")) else {}
    node_ids = {
        node.get("id")
        for node in _as_list(graph.get("nodes"))
        if is_record(node)
    }
    layout = document.get("layout")
    for identifier, point in _js_entries(layout if layout is not None else {}):
        if identifier != "$output" and identifier not in node_ids:
            problems.append(diagnostic(INVALID_SCHEMA, f"layout.{identifier} does not reference a node.", f"layout.{identifier}"))
        if not is_record(point) or not is_finite_number(point.get("x")) or not is_finite_number(point.get("y")):
            problems.append(diagnostic(INVALID_SCHEMA, f"layout.{identifier} is not a finite point.", f"layout.{identifier}"))
    node_names = document.get("nodeNames")
    for identifier, name in _js_entries(node_names if node_names is not None else {}):
        if identifier not in node_ids:
            problems.append(diagnostic(INVALID_SCHEMA, f"nodeNames.{identifier} does not reference a node.", f"nodeNames.{identifier}"))
        if not isinstance(name, str):
            problems.append(diagnostic(INVALID_SCHEMA, f"nodeNames.{identifier} is not a string.", f"nodeNames.{identifier}"))

    sample_player_ids = {
        node.get("id")
        for node in _as_list(graph.get("nodes"))
        if is_record(node) and node.get("moduleId") == "anae.sample-player"
    }
    assets_value = document.get("assets")
    assets = _as_list(assets_value) if assets_value is not None else []
    if assets_present:
        identifiers: set = set()
        total_bytes = 0
        for index, asset in enumerate(assets):
            if (not is_record(asset) or not isinstance(asset.get("assetId"), str) or len(asset["assetId"]) == 0
                    or not isinstance(asset.get("name"), str) or asset["name"].strip() == ""
                    or not isinstance(asset.get("mimeType"), str)
                    or not isinstance(asset.get("bytes"), str)):
                problems.append(diagnostic(INVALID_SCHEMA, f"Assets entry {index} is malformed.", f"assets[{index}]"))
                continue
            if asset["assetId"] in identifiers:
                problems.append(diagnostic(INVALID_SCHEMA, f"Asset {asset['assetId']} is repeated.", f"assets[{index}].assetId"))
            identifiers.add(asset["assetId"])
            # JavaScript: Math.floor((asset.bytes.length / 4) * 3)
            total_bytes += int((len(asset["bytes"]) / 4) * 3)
        if total_bytes > MAX_PROJECT_ASSET_BYTES:
            problems.append(diagnostic(INVALID_SCHEMA, "Project assets exceed the 16 MB limit.", "assets"))

    bindings = document.get("sampleBindings")
    for identifier, binding in _js_entries(bindings if bindings is not None else {}):
        if identifier not in sample_player_ids:
            problems.append(diagnostic(
                INVALID_SCHEMA,
                f"sampleBindings.{identifier} does not reference a sample-player node.",
                f"sampleBindings.{identifier}",
            ))
            continue
        if not is_record(binding) or not isinstance(binding.get("assetId"), str):
            problems.append(diagnostic(INVALID_SCHEMA, f"sampleBindings.{identifier} is invalid.", f"sampleBindings.{identifier}"))
            continue
        if assets_present and not any(
            is_record(asset) and asset.get("assetId") == binding["assetId"] for asset in assets
        ):
            problems.append(diagnostic(
                INVALID_SCHEMA,
                f"sampleBindings.{identifier}.assetId does not reference an embedded asset.",
                f"sampleBindings.{identifier}.assetId",
            ))
    return problems


def document_metadata_diagnostics(document: dict) -> list:
    """Editor metadata cross-reference checks (layout, names, bindings, assets)."""

    return _metadata_diagnostics(document, "assets" in document)


def subgraph_document_diagnostics(
    document: dict,
    modules: Sequence[dict],
    options: Optional[Mapping[str, Any]] = None,
) -> list:
    """Validate one authored document and return every located problem."""

    options = options or {}
    problems: list = [*graph_shape_diagnostics(document.get("graph"))]
    definitions_value = document.get("subgraphDefinitions")
    if not isinstance(definitions_value, list):
        problems.append(diagnostic(INVALID_SCHEMA, "The document has no subgraphDefinitions array.", "subgraphDefinitions"))
        return problems
    if problems:
        return problems

    definitions = definitions_value
    keys: set = set()
    for index, definition in enumerate(definitions):
        if not is_record(definition):
            problems.append(diagnostic(INVALID_SCHEMA, f"subgraphDefinitions[{index}] is not an object.", f"subgraphDefinitions[{index}]"))
            continue
        key = _module_key(definition.get("id"), definition.get("version"))
        if key in keys:
            problems.append(diagnostic(INVALID_SCHEMA, f"subgraphDefinitions repeats {key}.", f"subgraphDefinitions[{index}]"))
            continue
        keys.add(key)
    if problems:
        return problems

    all_call_modules = modules_with_definitions(modules, definitions)
    for index, definition in enumerate(definitions):
        try:
            validation = validate_subgraph_definition(definition, all_call_modules, definitions)
        except Exception as error:  # mirrors the TypeScript catch-all
            validation = failure(
                INVALID_SCHEMA,
                f"Definition {_js_string(definition.get('id'))} is malformed: {error or 'unreadable'}.",
            )
        if not validation.get("ok"):
            error = validation["error"]
            problems.append(diagnostic(error["code"], error["message"], f"subgraphDefinitions[{index}]"))
    problems.extend(definition_cycle_diagnostics(definitions))
    try:
        graph_validation = validate_graph(document.get("graph"), all_call_modules)
    except Exception as error:  # mirrors the TypeScript catch-all
        graph_validation = failure(INVALID_SCHEMA, f"The graph is malformed: {error or 'unreadable'}.")
    if not graph_validation.get("ok"):
        error = graph_validation["error"]
        problems.append(diagnostic(error["code"], error["message"], "graph"))
    problems.extend(_metadata_diagnostics(document, "assets" in document))

    if options.get("requireEmbeddedAssets") is True:
        assets_value = document.get("assets")
        embedded = {
            asset.get("assetId")
            for asset in (_as_list(assets_value) if assets_value is not None else [])
            if is_record(asset)
        }
        for index, definition in enumerate(definitions):
            for sample_index, sample in enumerate(_sample_bindings_of(definition)):
                if not is_record(sample) or "assetId" not in sample:
                    continue
                if sample["assetId"] not in embedded:
                    problems.append(diagnostic(
                        INVALID_SCHEMA,
                        f"Definition {_js_string(definition.get('id'))}@{_js_string(definition.get('version'))} "
                        f"sample {_js_string(sample.get('localNodeId'))} needs embedded asset "
                        f"{_js_string(sample['assetId'])}; saving without it would drop the material.",
                        f"subgraphDefinitions[{index}].samples[{sample_index}].assetId",
                    ))
    return problems


def validate_subgraph_document(
    document: dict,
    modules: Sequence[dict],
    options: Optional[Mapping[str, Any]] = None,
) -> dict:
    """Validate one document and return the first located failure."""

    problems = subgraph_document_diagnostics(document, modules, options)
    if not problems:
        return ok(None)
    first = problems[0]
    count = len(problems) - 1
    message = first["message"]
    if count > 0:
        message = f"{message} ({count} more document diagnostic{'' if count == 1 else 's'})"
    return failure(first["code"], message, first.get("path"))


def expand_subgraph_document(
    document: dict,
    modules: Sequence[dict],
    options: Optional[Mapping[str, Any]] = None,
) -> dict:
    """Plain authoring expansion; unconnected required inputs stay a read result."""

    options = options or {}
    return expand_subgraphs_with_sources(
        document.get("graph"),
        _as_list(document.get("subgraphDefinitions")),
        modules_with_definitions(modules, _as_list(document.get("subgraphDefinitions"))),
        {
            "requireInputsConnected": _nullish(options.get("requireInputsConnected"), False),
            "requireSamplesBound": _nullish(options.get("requireSamplesBound"), False),
        },
    )


def bind_document_samples(
    document: dict,
    assets: Mapping[Any, dict],
    require_bound: bool,
) -> dict:
    """Inject resolved session handles into top-level sample bindings."""

    handles = {asset.get("handle"): asset for asset in assets.values()}
    bindings_value = document.get("sampleBindings")
    bindings = bindings_value if bindings_value is not None else {}
    graph = document.get("graph") if is_record(document.get("graph")) else {}
    nodes: list = []
    for index, node in enumerate(_as_list(graph.get("nodes"))):
        if not is_record(node):
            nodes.append(node)
            continue
        if node.get("moduleId") != "anae.sample-player":
            nodes.append(node)
            continue
        node_id = node.get("id")
        binding = bindings.get(node_id) if is_record(bindings) else None
        if binding is not None:
            asset = assets.get(binding.get("assetId"))
            if asset is None:
                if require_bound:
                    return failure(
                        INVALID_GRAPH,
                        f"Sample binding for node {_js_string(node_id)} needs a resolved content asset.",
                        f"sampleBindings.{_js_string(node_id)}.assetId",
                    )
                nodes.append(node)
                continue
            parameters = dict(node["parameters"]) if is_record(node.get("parameters")) else {}
            parameters["sampleId"] = asset.get("handle")
            nodes.append({**node, "parameters": parameters})
            continue
        if not require_bound:
            nodes.append(node)
            continue
        parameters = node.get("parameters")
        handle = parameters.get("sampleId") if is_record(parameters) else _UNDEFINED
        if handle is _UNDEFINED or handle is None or handle not in handles:
            return failure(
                INVALID_GRAPH,
                f"Top-level sample node {_js_string(node_id)} has no project sample binding; "
                "execution cannot resolve its material.",
                f"graph.nodes.{index}.parameters.sampleId",
            )
        nodes.append(node)
    return ok({"graph": {**graph, "nodes": nodes}, "handles": handles})


def document_sample_handles(
    document: dict,
    assets: Mapping[Any, dict],
) -> dict:
    """``definitionId@version\\0localNodeId`` -> session handle for every slot."""

    handles: dict = {}
    for definition in _as_list(document.get("subgraphDefinitions")):
        if not is_record(definition):
            continue
        for sample in _sample_bindings_of(definition):
            if not is_record(sample) or "assetId" not in sample:
                continue
            asset = assets.get(sample["assetId"])
            if asset is None:
                continue
            handles[subgraph_sample_handle_key(
                definition.get("id"), definition.get("version"), sample.get("localNodeId"),
            )] = asset.get("handle")
    return handles


def prepare_subgraph_document_execution(
    document: dict,
    modules: Sequence[dict],
    options: Optional[Mapping[str, Any]] = None,
) -> dict:
    """Validate, bind samples, expand, plan and return the reverse sources."""

    options = options or {}
    validation = validate_subgraph_document(document, modules)
    if not validation.get("ok"):
        return validation
    sample_assets = options.get("sampleAssets")
    has_sample_assets = sample_assets is not None
    bound = bind_document_samples(
        document,
        sample_assets if has_sample_assets else {},
        has_sample_assets and options.get("requireSamplesBound") is not False,
    )
    if not bound.get("ok"):
        return bound
    sample_handles = (
        document_sample_handles(document, sample_assets)
        if has_sample_assets else {}
    )
    definitions = _as_list(document.get("subgraphDefinitions"))
    expand_options: dict = {
        "requireInputsConnected": _nullish(options.get("requireInputsConnected"), True),
    }
    if options.get("requireSamplesBound") is not False:
        expand_options["requireSamplesBound"] = True
    if has_sample_assets:
        expand_options["sampleHandles"] = sample_handles
    if options.get("limits") is not None:
        expand_options["limits"] = options["limits"]
    expanded = expand_subgraphs_with_sources(
        bound["value"]["graph"],
        definitions,
        modules_with_definitions(modules, definitions),
        expand_options,
    )
    if not expanded.get("ok"):
        return expanded
    plan = build_execution_plan(expanded["value"]["graph"], modules)
    if not plan.get("ok"):
        return plan
    return ok({
        "expandedGraph": expanded["value"]["graph"],
        "plan": plan["value"],
        "sources": expanded["value"]["sources"],
        "sampleHandles": sample_handles,
    })


__all__ = [
    "bind_document_samples",
    "definition_catalog_facts",
    "definition_cycle_diagnostics",
    "definition_dependency_closure",
    "definition_facts_of",
    "document_metadata_diagnostics",
    "document_sample_handles",
    "expand_subgraph_document",
    "graph_shape_diagnostics",
    "prepare_subgraph_document_execution",
    "subgraph_document_diagnostics",
    "validate_subgraph_document",
]
