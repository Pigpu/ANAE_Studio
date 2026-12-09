"""Export the prepared plan the native engine consumes (M2.5-05).

The C++ engine never reads a project file, a command, or a lock. It consumes one
**prepared plan** that this module produces from a validated SoundGraph project:

1. read and validate the project (v4 project bytes, an authored document, or a
   bare SoundGraph);
2. expand every subgraph call and bind the sample handles of this project only;
3. take the execution-plan node order and write the nodes in that order;
4. decode the project's own embedded material into float32 and carry it in the
   plan (the engine never opens a file);
5. emit ``anae-native-plan/1`` exactly as ``packages/native-engine/NATIVE_PLAN.md``
   describes.

Numbers follow the M2.5-03c rule: the whole input passes through
:func:`anae_core.errors.normalize_numbers` (the JSON.parse double reading), and
so does the emitted plan, so the engine reads doubles and nothing is silently
rounded by Python integers.

Public API::

    plan = unwrap(build_native_plan(project_bytes, {"modules": catalog,
                                                    "durationSeconds": 1.0}))
    write_native_plan(plan, "plans/example.json")
    plan = unwrap(read_native_plan("plans/example.json", {"modules": catalog}))

The module is additive: it uses the accepted Core modules and changes none of
them.
"""

from __future__ import annotations

import base64
import binascii
import copy
import hashlib
import json
import math
import os
import struct
from typing import Any, List, Mapping, Optional, Sequence, Tuple

from .authoring import modules_with_definitions
from .errors import (
    INTERNAL,
    INVALID_GRAPH,
    INVALID_SCHEMA,
    UNSUPPORTED_CAPABILITY,
    failure,
    is_finite_number,
    is_record,
    is_safe_integer,
    normalize_numbers,
    ok,
)
from .execution_plan import build_execution_plan
from .project_v4 import (
    parse_v4_project,
    resolve_v4_project_assets,
    resolve_v4_project_samples,
    v4_project_to_document,
)
from .subgraph import expand_subgraphs_with_sources
from .subgraph_document import (
    bind_document_samples,
    document_sample_handles,
    prepare_subgraph_document_execution,
    subgraph_document_diagnostics,
)
from .validation import validate_graph

#: File format tag frozen by ``NATIVE_PLAN.md``.
NATIVE_PLAN_SCHEMA = "anae-native-plan/1"

#: Defaults for the control-side preparation. The reference renderer supports
#: 44.1 kHz and 48 kHz; the plans produced for M2.5-05 use 48 kHz mono.
DEFAULT_SAMPLE_RATE = 48000
DEFAULT_BLOCK_FRAMES = 128
DEFAULT_CHANNELS = 1
DEFAULT_SEED = 42

#: The engine renders interleaved float32; one sample is four little-endian
#: bytes. Asset payloads are base64 of exactly that.
_FLOAT32_LE = struct.Struct("<f")

#: A plan can carry several assets; keep each one well below the 16 MB project
#: asset limit so the whole plan stays loadable.
MAX_ASSET_FRAMES = 48_000 * 600


# ---------------------------------------------------------------------------
# Small shared helpers.
# ---------------------------------------------------------------------------


def _as_list(value: Any) -> list:
    return list(value) if isinstance(value, (list, tuple)) else []


def _js_round(value: float) -> int:
    """``Math.round`` (ties go up), not Python's banker's rounding."""

    return int(math.floor(value + 0.5))


def _finite(value: Any) -> bool:
    """A JSON number that is neither NaN nor infinite."""

    return is_finite_number(value)


def _first_failure(problems: Sequence[Mapping[str, Any]], fallback_message: str) -> dict:
    if not problems:
        return failure(INVALID_SCHEMA, fallback_message)
    first = problems[0]
    count = len(problems) - 1
    message = first.get("message") or fallback_message
    if count > 0:
        message = f"{message} ({count} more diagnostic{'' if count == 1 else 's'})"
    return failure(first.get("code") or INVALID_SCHEMA, message, first.get("path"))


def _json_input_text(value: Any) -> dict:
    """Serialize an in-memory project the way the file read path expects it."""

    try:
        return ok(json.dumps(value, ensure_ascii=False, allow_nan=False))
    except (TypeError, ValueError) as error:
        return failure(INVALID_SCHEMA, f"The project is not JSON-serializable: {error}")


def _read_common_options(options: Any) -> dict:
    """Validate the control-side options shared by both input families."""

    if options is None:
        options = {}
    if not is_record(options):
        return failure(INVALID_SCHEMA, "build_native_plan options must be an object.")

    modules = options.get("modules")
    if not isinstance(modules, (list, tuple)) or len(modules) == 0:
        return failure(
            INVALID_SCHEMA,
            "build_native_plan needs the registered module catalog in options.modules.",
        )
    modules = normalize_numbers(list(modules))

    sample_rate = options.get("sampleRate", DEFAULT_SAMPLE_RATE)
    if not is_safe_integer(sample_rate) or sample_rate < 8000 or sample_rate > 192000:
        return failure(INVALID_SCHEMA, "options.sampleRate must be an integer from 8000 to 192000.")
    block_frames = options.get("blockFrames", DEFAULT_BLOCK_FRAMES)
    if not is_safe_integer(block_frames) or block_frames < 1 or block_frames > 65536:
        return failure(INVALID_SCHEMA, "options.blockFrames must be an integer from 1 to 65536.")
    channels = options.get("channels", DEFAULT_CHANNELS)
    if not is_safe_integer(channels) or channels not in (1, 2):
        return failure(INVALID_SCHEMA, "options.channels must be 1 or 2.")

    seed = options.get("seed")
    if seed is not None and (not is_safe_integer(seed) or seed < 0):
        return failure(INVALID_SCHEMA, "options.seed must be a non-negative safe integer.")

    duration = options.get("durationSeconds")
    if duration is not None and (not _finite(duration) or duration <= 0 or duration > 3600):
        return failure(INVALID_SCHEMA, "options.durationSeconds must be a finite number in (0, 3600].")
    frames = options.get("frames")
    if frames is not None and (not is_safe_integer(frames) or frames < 1):
        return failure(INVALID_SCHEMA, "options.frames must be a positive safe integer.")
    if duration is not None and frames is not None:
        expected = _js_round(duration * sample_rate)
        if expected != frames:
            return failure(
                INVALID_SCHEMA,
                f"options.frames {frames} does not equal round(durationSeconds * sampleRate) = {expected}.",
            )

    limits = options.get("limits")
    if limits is not None and not is_record(limits):
        return failure(INVALID_SCHEMA, "options.limits must be an object.")

    clean = {
        "modules": modules,
        "sampleRate": int(sample_rate),
        "blockFrames": int(block_frames),
        "channels": int(channels),
        "seed": None if seed is None else int(seed),
        "durationSeconds": None if duration is None else float(duration),
        "frames": None if frames is None else int(frames),
        "limits": None if limits is None else copy.deepcopy(limits),
    }
    sample_assets = options.get("sampleAssets")
    if sample_assets is not None:
        clean["sampleAssets"] = sample_assets
    return ok(clean)


# ---------------------------------------------------------------------------
# Sample material: the project's own embedded bytes only.
# ---------------------------------------------------------------------------


def _interleave_channels(channels: Sequence[Sequence[Any]]) -> Tuple[int, int, list]:
    """Validate decoded channel lists and interleave them frame by frame."""

    channel_count = len(channels)
    if channel_count < 1 or channel_count > 2:
        return channel_count, 0, []
    frame_count = len(channels[0])
    interleaved: List[float] = [0.0] * (frame_count * channel_count)
    for channel_index, samples in enumerate(channels):
        if len(samples) != frame_count:
            return channel_count, -1, []
        for frame in range(frame_count):
            value = samples[frame]
            if not _finite(value):
                return channel_count, -2, []
            interleaved[frame * channel_count + channel_index] = float(value)
    return channel_count, frame_count, interleaved


def _plan_asset(asset: Mapping[str, Any]) -> dict:
    """One resolved session asset as a plan asset with float32 PCM payload."""

    channels = asset.get("channels")
    if not isinstance(channels, (list, tuple)) or len(channels) == 0:
        return failure(INVALID_SCHEMA, f"Asset {asset.get('assetId')} has no decoded channels.")
    channel_count, frame_count, interleaved = _interleave_channels(channels)
    if frame_count == -1:
        return failure(INVALID_SCHEMA, f"Asset {asset.get('assetId')} channels have different lengths.")
    if frame_count == -2:
        return failure(INVALID_SCHEMA, f"Asset {asset.get('assetId')} carries a non-finite sample.")
    if frame_count < 1 or frame_count > MAX_ASSET_FRAMES:
        return failure(
            UNSUPPORTED_CAPABILITY,
            f"Asset {asset.get('assetId')} has {frame_count} frames, outside the supported range.",
        )
    sample_rate = asset.get("sampleRate")
    if not is_safe_integer(sample_rate) or sample_rate < 8000 or sample_rate > 192000:
        return failure(INVALID_SCHEMA, f"Asset {asset.get('assetId')} has no valid sample rate.")
    payload = struct.pack(f"<{len(interleaved)}f", *interleaved)
    return ok({
        "handle": asset.get("handle"),
        "assetId": asset.get("assetId"),
        "name": asset.get("name"),
        "sampleRate": int(sample_rate),
        "channels": channel_count,
        "frames": frame_count,
        "pcmBase64": base64.b64encode(payload).decode("ascii"),
    })


def _normalize_document_sample_assets(value: Any) -> dict:
    """Read caller-supplied session assets for the document input path.

    Each entry uses the resolved asset shape of
    :func:`anae_core.project_v4.resolve_v4_project_assets`:
    ``{handle, assetId, name, sampleRate, channels: [[float, ...], ...]}``.
    """

    if not isinstance(value, (list, tuple)) or len(value) == 0:
        return failure(INVALID_SCHEMA, "options.sampleAssets must be a non-empty array.")
    assets: list = []
    handles: set = set()
    for index, raw in enumerate(value):
        path = f"options.sampleAssets[{index}]"
        if not is_record(raw):
            return failure(INVALID_SCHEMA, f"{path} is not an object.", path)
        handle = raw.get("handle", index + 1)
        if not is_safe_integer(handle) or handle < 1:
            return failure(INVALID_SCHEMA, f"{path}.handle must be a positive integer.", f"{path}.handle")
        if handle in handles:
            return failure(INVALID_SCHEMA, f"{path}.handle repeats handle {handle}.", f"{path}.handle")
        asset_id = raw.get("assetId")
        if not isinstance(asset_id, str) or len(asset_id) == 0:
            return failure(INVALID_SCHEMA, f"{path}.assetId is required.", f"{path}.assetId")
        channels = raw.get("channels")
        if not isinstance(channels, (list, tuple)) or len(channels) == 0:
            return failure(INVALID_SCHEMA, f"{path}.channels must be non-empty.", f"{path}.channels")
        name = raw.get("name")
        assets.append({
            "handle": int(handle),
            "assetId": asset_id,
            "name": name if isinstance(name, str) and len(name) > 0 else asset_id,
            "sampleRate": raw.get("sampleRate"),
            "durationSeconds": raw.get("durationSeconds"),
            "channels": channels,
        })
        handles.add(int(handle))
    assets.sort(key=lambda asset: asset["handle"])
    return ok(assets)


def _referenced_sample_handles(graph: Mapping[str, Any]) -> dict:
    """``sampleId`` handle per sample-player node id, located failures aside."""

    references: dict = {}
    problems: list = []
    for index, node in enumerate(_as_list(graph.get("nodes"))):
        if not is_record(node):
            continue
        if node.get("moduleId") != "anae.sample-player":
            continue
        node_id = node.get("id")
        parameters = node.get("parameters")
        handle = parameters.get("sampleId") if is_record(parameters) else None
        if not is_safe_integer(handle) or handle < 1:
            problems.append({
                "code": INVALID_GRAPH,
                "message": f"Sample player {node_id} needs a positive integer sampleId.",
                "path": f"graph.nodes[{index}].parameters.sampleId",
            })
            continue
        references[node_id] = int(handle)
    if problems:
        return _first_failure(problems, "A sample player has no sample handle.")
    return ok(references)


def _chosen_assets(assets: Sequence[dict], referenced: Mapping[str, int]) -> dict:
    """The subset of resolved session assets the expanded graph addresses."""

    by_handle = {int(asset.get("handle")): asset for asset in assets}
    chosen: list = []
    for handle in sorted({handle for handle in referenced.values()}):
        asset = by_handle.get(handle)
        if asset is None:
            return failure(
                INVALID_GRAPH,
                f"Sample handle {handle} is not present in this project's embedded material.",
            )
        chosen.append(asset)
    if len(by_handle) < len(set(referenced.values())):
        return failure(INVALID_GRAPH, "The project does not embed every referenced sample.")
    return ok(chosen)


# ---------------------------------------------------------------------------
# Project (v4) input.
# ---------------------------------------------------------------------------


def _merged_sample_assets(resolved: Mapping[str, Any]) -> dict:
    """Declared id and content id both resolve to the same session asset."""

    merged: dict = {}
    for value in resolved.get("assets") or []:
        if is_record(value):
            merged[value.get("assetId")] = value
    for key, value in (resolved.get("byDeclaredId") or {}).items():
        if is_record(value):
            merged[key] = value
    return merged


def _project_input(project_or_text: Any) -> dict:
    """Return ``Result[{text, project_object?}]`` from file text or an object."""

    if isinstance(project_or_text, str):
        return ok({"text": project_or_text})
    if not is_record(project_or_text):
        return failure(INVALID_SCHEMA, "The project must be a v4 project object or its file text.")
    text = _json_input_text(project_or_text)
    if not text["ok"]:
        return text
    return ok({"text": text["value"], "project_object": project_or_text})


def _build_from_project(project_or_text: Any, options: Mapping[str, Any]) -> dict:
    modules = options["modules"]
    read = _project_input(project_or_text)
    if not read["ok"]:
        return read

    parsed = parse_v4_project(read["value"]["text"], modules)
    if not parsed["ok"]:
        return parsed
    if parsed["value"]["diagnostics"]:
        first = parsed["value"]["diagnostics"][0]
        return failure(first.get("code") or INVALID_SCHEMA, first.get("message") or "The project is incomplete.",
                       first.get("path"))
    project = parsed["value"]["project"]

    resolved = resolve_v4_project_assets(project)
    if not resolved["ok"]:
        return resolved
    usage = resolve_v4_project_samples(project, resolved["value"]["byDeclaredId"])
    sample_assets = _merged_sample_assets(resolved["value"])

    document = v4_project_to_document(project)
    document["graph"] = {**document["graph"], "nodes": usage["nodes"]}
    document["subgraphDefinitions"] = usage["remappedDefinitions"]
    prepared = prepare_subgraph_document_execution(document, modules, {
        "sampleAssets": sample_assets,
        "requireInputsConnected": True,
        "requireSamplesBound": True,
        **({"limits": options["limits"]} if options.get("limits") is not None else {}),
    })
    if not prepared["ok"]:
        return prepared
    return ok({
        "graph": prepared["value"]["expandedGraph"],
        "order": prepared["value"]["plan"]["order"],
        "assets": resolved["value"]["assets"],
    })


# ---------------------------------------------------------------------------
# Document input (graph + subgraph definitions, optionally embedded assets).
# ---------------------------------------------------------------------------


def _document_input(project_or_document: Any) -> dict:
    if not is_record(project_or_document):
        return failure(INVALID_SCHEMA, "The document must be an object.")
    graph = project_or_document.get("graph")
    if not is_record(graph):
        # A bare SoundGraph is accepted as a document with no definitions.
        if is_record(project_or_document) and "schemaVersion" in project_or_document and "nodes" in project_or_document:
            graph = project_or_document
        else:
            return failure(INVALID_SCHEMA, "The document has no graph object.", "graph")
    definitions = project_or_document.get("subgraphDefinitions")
    document = {
        "graph": graph,
        "subgraphDefinitions": _as_list(definitions),
    }
    for key in ("assets", "layout", "nodeNames", "sampleBindings"):
        if key in project_or_document:
            document[key] = project_or_document[key]
    return ok(document)


def _build_from_document(project_or_document: Any, options: Mapping[str, Any]) -> dict:
    modules = options["modules"]
    read = _document_input(project_or_document)
    if not read["ok"]:
        return read
    document = read["value"]
    problems = subgraph_document_diagnostics(document, modules)
    if problems:
        return _first_failure(problems, "The document is not valid.")

    graph = document["graph"]
    definitions = document["subgraphDefinitions"]

    # Session material: embedded project assets first, pre-resolved assets second.
    assets: list = []
    sample_assets: dict = {}
    embedded = document.get("assets")
    if embedded is not None:
        resolved = resolve_v4_project_assets({"assets": _as_list(embedded)})
        if not resolved["ok"]:
            return resolved
        assets = resolved["value"]["assets"]
        sample_assets = _merged_sample_assets(resolved["value"])
    elif options.get("sampleAssets") is not None:
        normalized = _normalize_document_sample_assets(options["sampleAssets"])
        if not normalized["ok"]:
            return normalized
        assets = normalized["value"]
        for asset in assets:
            sample_assets[asset["assetId"]] = asset

    # Bind the expanded graph to this project's handles; never borrow another
    # session's material.
    bindings = document.get("sampleBindings")
    if is_record(bindings) and len(bindings) > 0 and sample_assets:
        bound = bind_document_samples(
            {"graph": graph, "sampleBindings": bindings}, sample_assets, True,
        )
        if not bound["ok"]:
            return bound
        graph = bound["value"]["graph"]
    else:
        referenced = _referenced_sample_handles(graph)
        if not referenced["ok"]:
            return referenced
        if len(referenced["value"]) > 0 and not sample_assets:
            return failure(
                INVALID_GRAPH,
                "The document uses a sample player but carries no embedded material; "
                "pass the project bytes or options.sampleAssets.",
            )
        available = {int(asset.get("handle")): asset for asset in assets}
        for node_id, handle in referenced["value"].items():
            if handle not in available:
                return failure(
                    INVALID_GRAPH,
                    f"Sample player {node_id} addresses handle {handle}, which this document does not provide.",
                )

    sample_handles = document_sample_handles(document, sample_assets) if sample_assets else {}
    expand_options: dict = {"requireInputsConnected": True}
    require_bound = bool(sample_assets)
    if require_bound:
        expand_options["requireSamplesBound"] = True
    if sample_handles:
        expand_options["sampleHandles"] = sample_handles
    if options.get("limits") is not None:
        expand_options["limits"] = options["limits"]
    expanded = expand_subgraphs_with_sources(
        graph, definitions, modules_with_definitions(modules, definitions), expand_options,
    )
    if not expanded["ok"]:
        return expanded
    plan = build_execution_plan(expanded["value"]["graph"], modules)
    if not plan["ok"]:
        return plan
    return ok({
        "graph": expanded["value"]["graph"],
        "order": plan["value"]["order"],
        "assets": assets,
    })


# ---------------------------------------------------------------------------
# Emitting the plan itself.
# ---------------------------------------------------------------------------


def _computed_duration_seconds(graph: Mapping[str, Any], assets_by_handle: Mapping[int, dict]) -> float:
    """Heuristic natural length when the caller gave neither duration nor frames.

    Only *finite* producers are considered; a continuous oscillator alone keeps
    the documented 0.25 s floor. Callers that need a specific render window pass
    ``durationSeconds`` (or ``frames``) instead.
    """

    end = 0.0
    for node in _as_list(graph.get("nodes")):
        if not is_record(node):
            continue
        module_id = node.get("moduleId")
        parameters = node.get("parameters") if is_record(node.get("parameters")) else {}
        if module_id == "anae.event-source":
            at = parameters.get("atSeconds")
            interval = parameters.get("intervalSeconds")
            count = parameters.get("count")
            if _finite(at) and _finite(interval) and _finite(count):
                end = max(end, float(at) + max(0.0, float(count) - 1.0) * float(interval))
        elif module_id == "anae.sample-player":
            asset = assets_by_handle.get(parameters.get("sampleId"))
            if is_record(asset):
                sample_rate = asset.get("sampleRate")
                frames = asset.get("frames")
                if _finite(sample_rate) and sample_rate > 0 and _finite(frames):
                    end = max(end, float(frames) / float(sample_rate))
        envelopes = node.get("envelopes")
        if is_record(envelopes):
            for points in envelopes.values():
                for point in _as_list(points):
                    if is_record(point) and _finite(point.get("timeSeconds")):
                        end = max(end, float(point["timeSeconds"]))
    for event in _as_list(graph.get("timeline")):
        if is_record(event) and _finite(event.get("timeSeconds")):
            end = max(end, float(event["timeSeconds"]))
    return max(0.25, min(end, 30.0))


def _resolve_render_window(options: Mapping[str, Any], graph: Mapping[str, Any],
                           assets_by_handle: Mapping[int, dict]) -> dict:
    """Settle ``frames`` and the duration it must equal ``round(duration * rate)``."""

    sample_rate = options["sampleRate"]
    frames = options.get("frames")
    duration = options.get("durationSeconds")
    if frames is not None:
        derived = frames / sample_rate
        if duration is None:
            duration = derived
        expected = _js_round(duration * sample_rate)
        if expected != frames:
            return failure(
                INVALID_SCHEMA,
                f"frames {frames} does not equal round(durationSeconds * sampleRate) = {expected}.",
            )
    else:
        if duration is None:
            duration = _computed_duration_seconds(graph, assets_by_handle)
        frames = _js_round(duration * sample_rate)
        if frames < 1:
            return failure(INVALID_SCHEMA, "The render window settles to zero frames.")
    if frames > 30 * sample_rate:
        return failure(INVALID_GRAPH, "The plan render window is longer than the supported 30 seconds.")
    return ok({"frames": int(frames), "durationSeconds": float(duration)})


def _plan_graph(graph: Mapping[str, Any], order: Sequence[Mapping[str, Any]], seed: int) -> dict:
    """The expanded graph with nodes in execution order and the plan seed."""

    by_id = {node.get("id"): node for node in _as_list(graph.get("nodes")) if is_record(node)}
    ordered_nodes = []
    for entry in order:
        node_id = entry.get("id") if is_record(entry) else None
        node = by_id.get(node_id)
        if node is None:
            return failure(INVALID_GRAPH, f"Execution order references missing node {node_id}.")
        ordered_nodes.append(node)
    if len(ordered_nodes) != len(by_id):
        return failure(INVALID_GRAPH, "Execution order does not list every graph node exactly once.")
    plan_graph: dict = {}
    for key in ("schemaVersion", "graphId", "revision", "seed", "layers"):
        if key in graph:
            plan_graph[key] = copy.deepcopy(graph[key])
    plan_graph["seed"] = seed
    plan_graph["nodes"] = copy.deepcopy(ordered_nodes)
    for key in ("connections", "timeline", "output"):
        if key in graph:
            plan_graph[key] = copy.deepcopy(graph[key])
    for key, value in graph.items():
        if key not in plan_graph:
            plan_graph[key] = copy.deepcopy(value)
    return ok(plan_graph)


def _emit_plan(expanded: Mapping[str, Any], options: Mapping[str, Any]) -> dict:
    graph = expanded.get("graph")
    order = expanded.get("order")
    assets = _as_list(expanded.get("assets"))
    if not is_record(graph) or not isinstance(order, (list, tuple)):
        return failure(INTERNAL, "The prepared execution result is incomplete.")

    referenced = _referenced_sample_handles(graph)
    if not referenced["ok"]:
        return referenced
    chosen = _chosen_assets(assets, referenced["value"])
    if not chosen["ok"]:
        return chosen
    plan_assets: list = []
    for asset in chosen["value"]:
        item = _plan_asset(asset)
        if not item["ok"]:
            return item
        plan_assets.append(item["value"])
    assets_by_handle = {asset["handle"]: asset for asset in plan_assets}

    seed = options.get("seed")
    if seed is None:
        graph_seed = graph.get("seed")
        seed = int(graph_seed) if is_safe_integer(graph_seed) and graph_seed >= 0 else DEFAULT_SEED

    graph_result = _plan_graph(graph, order, seed)
    if not graph_result["ok"]:
        return graph_result
    plan_graph = graph_result["value"]
    for node in plan_graph["nodes"]:
        module_id = node.get("moduleId") if is_record(node) else None
        if isinstance(module_id, str) and module_id.startswith("anae.subgraph."):
            return failure(
                INVALID_GRAPH,
                f"Expanded plan still contains subgraph call node {node.get('id')} ({module_id}).",
            )

    window = _resolve_render_window(options, plan_graph, assets_by_handle)
    if not window["ok"]:
        return window

    plan = {
        "schemaVersion": NATIVE_PLAN_SCHEMA,
        "graph": plan_graph,
        "sampleRate": options["sampleRate"],
        "blockFrames": options["blockFrames"],
        "channels": options["channels"],
        "frames": window["value"]["frames"],
        "seed": seed,
        "assets": plan_assets,
    }
    plan = normalize_numbers(plan)
    bad_path = _non_finite_path(plan, "plan")
    if bad_path is not None:
        return failure(INVALID_SCHEMA, f"The plan carries a non-finite number at {bad_path}.", bad_path)
    checked = validate_native_plan(plan, options["modules"])
    return checked


# ---------------------------------------------------------------------------
# Validation of one emitted plan.
# ---------------------------------------------------------------------------


def _non_finite_path(value: Any, path: str) -> Optional[str]:
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return None
    if isinstance(value, float):
        if value != value or value in (float("inf"), float("-inf")):
            return path
        return None
    if isinstance(value, int):
        return None
    if isinstance(value, (list, tuple)):
        for index, item in enumerate(value):
            found = _non_finite_path(item, f"{path}[{index}]")
            if found is not None:
                return found
        return None
    if isinstance(value, dict):
        for key, item in value.items():
            found = _non_finite_path(item, f"{path}.{key}")
            if found is not None:
                return found
        return None
    return path


def _decode_pcm_base64(text: Any, expected_bytes: int) -> dict:
    if not isinstance(text, str) or len(text) == 0:
        return failure(INVALID_SCHEMA, "A plan asset needs a pcmBase64 string.", "assets")
    try:
        payload = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError):
        return failure(INVALID_SCHEMA, "A plan asset pcmBase64 payload is not valid base64.")
    if len(payload) != expected_bytes:
        return failure(
            INVALID_SCHEMA,
            f"A plan asset payload is {len(payload)} bytes but frames*channels*4 = {expected_bytes}.",
        )
    count = expected_bytes // 4
    if count > 0:
        samples = struct.unpack(f"<{count}f", payload)
        for index, sample in enumerate(samples):
            if sample != sample or sample in (float("inf"), float("-inf")):
                return failure(INVALID_SCHEMA, f"A plan asset sample {index} is not finite.")
    return ok(payload)


def validate_native_plan(plan: Any, modules: Optional[Sequence[Any]] = None) -> dict:
    """Check one plan against ``NATIVE_PLAN.md`` and return ``Result[plan]``.

    With ``modules`` the graph is run through the same validator and execution
    planner as the editor, which also proves the stored node order. Without it,
    only the structural plan rules are checked (useful for a plain file read).
    """

    if not is_record(plan):
        return failure(INVALID_SCHEMA, "The plan must be an object.")
    if plan.get("schemaVersion") != NATIVE_PLAN_SCHEMA:
        return failure(
            INVALID_SCHEMA,
            f"Unsupported plan schemaVersion {plan.get('schemaVersion')!r}; expected {NATIVE_PLAN_SCHEMA}.",
            "schemaVersion",
        )

    sample_rate = plan.get("sampleRate")
    if not is_safe_integer(sample_rate) or sample_rate < 8000 or sample_rate > 192000:
        return failure(INVALID_SCHEMA, "The plan sampleRate must be an integer from 8000 to 192000.", "sampleRate")
    block_frames = plan.get("blockFrames")
    if not is_safe_integer(block_frames) or block_frames < 1 or block_frames > 65536:
        return failure(INVALID_SCHEMA, "The plan blockFrames must be an integer from 1 to 65536.", "blockFrames")
    channels = plan.get("channels")
    if not is_safe_integer(channels) or channels not in (1, 2):
        return failure(INVALID_SCHEMA, "The plan channels must be 1 or 2.", "channels")
    frames = plan.get("frames")
    if not is_safe_integer(frames) or frames < 1:
        return failure(INVALID_SCHEMA, "The plan frames must be a positive safe integer.", "frames")
    seed = plan.get("seed", None)
    if seed is not None and (not is_safe_integer(seed) or seed < 0):
        return failure(INVALID_SCHEMA, "The plan seed must be a non-negative safe integer.", "seed")

    graph = plan.get("graph")
    if not is_record(graph):
        return failure(INVALID_SCHEMA, "The plan has no graph object.", "graph")
    if graph.get("schemaVersion") not in ("0.1.0", "0.2.0"):
        return failure(INVALID_SCHEMA, "The plan graph must be a SoundGraph 0.1.0 or 0.2.0.", "graph.schemaVersion")
    for key in ("nodes", "connections", "timeline"):
        if not isinstance(graph.get(key), list):
            return failure(INVALID_SCHEMA, f"The plan graph needs a {key} array.", f"graph.{key}")
    node_ids: set = set()
    for index, node in enumerate(graph["nodes"]):
        if not is_record(node):
            return failure(INVALID_SCHEMA, f"graph.nodes[{index}] is not an object.")
        node_id = node.get("id")
        if not isinstance(node_id, str) or len(node_id) == 0:
            return failure(INVALID_SCHEMA, f"graph.nodes[{index}].id is missing.", f"graph.nodes[{index}].id")
        if node_id in node_ids:
            return failure(INVALID_GRAPH, f"Duplicate node {node_id}.", f"graph.nodes[{index}].id")
        node_ids.add(node_id)
        module_id = node.get("moduleId")
        if not isinstance(module_id, str) or not module_id.startswith("anae."):
            return failure(INVALID_SCHEMA, f"Node {node_id} has an unsupported moduleId.", f"graph.nodes[{index}].moduleId")
        if module_id.startswith("anae.subgraph."):
            return failure(
                INVALID_GRAPH,
                f"Plan graph contains subgraph call node {node_id} ({module_id}); expand before export.",
                f"graph.nodes[{index}]",
            )

    if modules is not None:
        clean_modules = normalize_numbers(list(modules))
        graph_validation = validate_graph(graph, clean_modules)
        if not graph_validation["ok"]:
            return graph_validation
        execution = build_execution_plan(graph, clean_modules)
        if not execution["ok"]:
            return execution
        expected_order = [entry.get("id") for entry in execution["value"]["order"]]
        actual_order = [node.get("id") for node in graph["nodes"]]
        if expected_order != actual_order:
            return failure(
                INVALID_GRAPH,
                "Plan graph nodes are not stored in execution order.",
                "graph.nodes",
            )

    references = _referenced_sample_handles(graph)
    if not references["ok"]:
        return references

    assets = plan.get("assets")
    if not isinstance(assets, list):
        return failure(INVALID_SCHEMA, "The plan needs an assets array (possibly empty).", "assets")
    handles: set = set()
    for index, asset in enumerate(assets):
        path = f"assets[{index}]"
        if not is_record(asset):
            return failure(INVALID_SCHEMA, f"{path} is not an object.", path)
        handle = asset.get("handle")
        if not is_safe_integer(handle) or handle < 1:
            return failure(INVALID_SCHEMA, f"{path}.handle must start at 1 and be positive.", f"{path}.handle")
        if handle in handles:
            return failure(INVALID_SCHEMA, f"{path}.handle repeats {handle}.", f"{path}.handle")
        handles.add(handle)
        if not isinstance(asset.get("assetId"), str) or len(asset["assetId"]) == 0:
            return failure(INVALID_SCHEMA, f"{path}.assetId is missing.", f"{path}.assetId")
        if not isinstance(asset.get("name"), str) or len(asset["name"]) == 0:
            return failure(INVALID_SCHEMA, f"{path}.name is missing.", f"{path}.name")
        asset_rate = asset.get("sampleRate")
        if not is_safe_integer(asset_rate) or asset_rate < 8000 or asset_rate > 192000:
            return failure(INVALID_SCHEMA, f"{path}.sampleRate is invalid.", f"{path}.sampleRate")
        asset_channels = asset.get("channels")
        if not is_safe_integer(asset_channels) or asset_channels not in (1, 2):
            return failure(INVALID_SCHEMA, f"{path}.channels must be 1 or 2.", f"{path}.channels")
        asset_frames = asset.get("frames")
        if not is_safe_integer(asset_frames) or asset_frames < 1:
            return failure(INVALID_SCHEMA, f"{path}.frames must be positive.", f"{path}.frames")
        expected_bytes = asset_frames * asset_channels * 4
        decoded = _decode_pcm_base64(asset.get("pcmBase64"), expected_bytes)
        if not decoded["ok"]:
            return decoded

    for node_id, handle in references["value"].items():
        if handle not in handles:
            return failure(
                INVALID_GRAPH,
                f"Sample player {node_id} addresses handle {handle}, which the plan assets do not carry.",
                "assets",
            )

    return ok(plan)


# ---------------------------------------------------------------------------
# Public entry points.
# ---------------------------------------------------------------------------


def build_native_plan(project_or_document: Any, options: Optional[Mapping[str, Any]] = None) -> dict:
    """Build ``anae-native-plan/1`` from a real SoundGraph project.

    ``project_or_document`` is one of:

    * v4 project file text (``format: "anae-project"``, ``fileVersion: 4``);
    * the v4 project object (the same shape, in memory);
    * an authored document ``{graph, subgraphDefinitions, sampleBindings?,
      assets?, layout?, nodeNames?}`` — ``assets`` use the project asset shape
      (base64 WAV bytes) and are the only material source;
    * a bare SoundGraph object.

    ``options``:

    * ``modules`` (required) — the registered NodeDefinition catalog;
    * ``sampleRate`` (48000), ``blockFrames`` (128), ``channels`` (1),
      ``seed`` (the graph seed, else 42), ``durationSeconds`` or ``frames``;
    * ``sampleAssets`` — resolved session assets for the document path when the
      document has no embedded ``assets``;
    * ``limits`` — expansion limits forwarded to the subgraph expander.

    Returns ``Result[plan]``. Everything the engine needs is in the value: the
    expanded graph in execution order, the render window, the seed, and the
    project's own embedded material as float32 PCM.
    """

    options_result = _read_common_options(options)
    if not options_result["ok"]:
        return options_result
    clean = options_result["value"]

    if isinstance(project_or_document, str):
        prepared = _build_from_project(project_or_document, clean)
    elif is_record(project_or_document) and project_or_document.get("format") == "anae-project":
        prepared = _build_from_project(project_or_document, clean)
    else:
        prepared = _build_from_document(project_or_document, clean)
    if not prepared["ok"]:
        return prepared
    return _emit_plan(prepared["value"], clean)


def _plan_json_text(plan: Mapping[str, Any]) -> str:
    """Canonical file text: 2-space JSON with JavaScript-read doubles."""

    normalized = normalize_numbers(plan)
    return json.dumps(normalized, ensure_ascii=False, indent=2, allow_nan=False) + "\n"


def write_native_plan(plan: Any, path: Any, options: Optional[Mapping[str, Any]] = None) -> dict:
    """Validate and write one plan file. Returns ``Result[{path, bytes, sha256}]``."""

    modules = (options or {}).get("modules") if isinstance(options, Mapping) else None
    checked = validate_native_plan(plan, modules)
    if not checked["ok"]:
        return checked
    if not isinstance(path, (str, os.PathLike)):
        return failure(INVALID_SCHEMA, "write_native_plan needs a file path.")
    try:
        text = _plan_json_text(checked["value"])
    except (TypeError, ValueError) as error:
        return failure(INVALID_SCHEMA, f"The plan is not JSON-serializable: {error}")
    target = os.fspath(path)
    parent = os.path.dirname(os.path.abspath(target))
    try:
        os.makedirs(parent, exist_ok=True)
        with open(target, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
    except OSError as error:
        return failure(INTERNAL, f"The plan file could not be written: {error}")
    return ok({
        "path": target,
        "bytes": len(text.encode("utf-8")),
        "sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
    })


def read_native_plan(path: Any, options: Optional[Mapping[str, Any]] = None) -> dict:
    """Read and validate one plan file. Returns ``Result[plan]``."""

    if not isinstance(path, (str, os.PathLike)):
        return failure(INVALID_SCHEMA, "read_native_plan needs a file path.")
    target = os.fspath(path)
    try:
        with open(target, "r", encoding="utf-8") as handle:
            text = handle.read()
    except OSError as error:
        return failure(INTERNAL, f"The plan file could not be read: {error}")
    try:
        value = json.loads(text)
    except (TypeError, ValueError):
        return failure(INVALID_SCHEMA, "The plan file is not valid JSON.")
    modules = (options or {}).get("modules") if isinstance(options, Mapping) else None
    return validate_native_plan(normalize_numbers(value), modules)


__all__ = [
    "NATIVE_PLAN_SCHEMA",
    "DEFAULT_SAMPLE_RATE",
    "DEFAULT_BLOCK_FRAMES",
    "DEFAULT_CHANNELS",
    "DEFAULT_SEED",
    "build_native_plan",
    "read_native_plan",
    "validate_native_plan",
    "write_native_plan",
]
