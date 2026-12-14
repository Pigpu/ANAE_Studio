"""Deterministic structured answers for the mock provider (M3-04).

The mock provider already exists for automated tests and UI development and is
never selected as a fallback when no real model is configured. M3-04 added two
structured host tasks (planning and plan-driven generation); the echo reply
can't answer them, so this module builds a *deterministic* answer from the real
data the host put in the prompt:

* the plan is derived from the real module catalog in the prompt — the module
  choice is a hash of the user's request, so different requests get different
  plans and nothing here is a per-sound recipe;
* the operations are derived from the validated plan in the prompt, exactly as
  the real generation step must do.

Both are deliberately boring: they exist so browser automation and the HTTP
suite can drive the whole pipeline without a model. They are **not** evidence
that a model designs good sounds.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any, Dict, List, Mapping, Optional

from .planning import CATALOG_BEGIN, CATALOG_END, PLAN_BEGIN, PLAN_END

TASK_PLAN = "sound-plan"
TASK_PROGRAM = "sound-program"

#: Candidate excitation and body modules. The *choice* is derived from a hash of
#: the user's request, so two different requests do not collapse onto one fixed
#: recipe while the answer stays deterministic for the same request.
_EXCITATIONS = ("anae.noise-burst", "anae.sawtooth", "anae.square",
                "anae.triangle", "anae.fm", "anae.white-noise", "anae.pink-noise")
_BODIES = ("anae.modal-resonator", "anae.bandpass", "anae.lowpass",
           "anae.highpass", "anae.parametric-eq", "anae.saturation",
           "anae.reverb", "anae.delay")


def detect_task(text: str) -> str:
    if "ANAE-TASK:sound-plan" in text:
        return TASK_PLAN
    if "ANAE-TASK:sound-program" in text:
        return TASK_PROGRAM
    return ""


def _block(text: str, begin: str, end: str) -> Optional[str]:
    start = text.find(begin)
    if start < 0:
        return None
    start += len(begin)
    stop = text.find(end, start)
    if stop < 0:
        return None
    return text[start:stop].strip()


def _catalog(text: str) -> List[dict]:
    raw = _block(text, CATALOG_BEGIN, CATALOG_END)
    if raw is None:
        return []
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return []
    return [entry for entry in parsed if isinstance(entry, dict)] if isinstance(parsed, list) else []


def _plan_block(text: str) -> Optional[dict]:
    raw = _block(text, PLAN_BEGIN, PLAN_END)
    if raw is None:
        return None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _user_request(text: str) -> str:
    marker = "用户需求："
    start = text.find(marker)
    if start < 0:
        return ""
    start += len(marker)
    stop = text.find("\n", start)
    return (text[start:stop] if stop >= 0 else text[start:]).strip()


def _pick(catalog: List[Mapping[str, Any]], module_id: str) -> Optional[Mapping[str, Any]]:
    for entry in catalog:
        if entry.get("id") == module_id:
            return entry
    return None


def _automatable(entry: Optional[Mapping[str, Any]]) -> Optional[str]:
    for parameter in (entry or {}).get("parameters") or []:
        if isinstance(parameter, dict) and parameter.get("automatable"):
            return str(parameter.get("id"))
    return None


def _parameter_value(parameter: Mapping[str, Any], ratio: float) -> float:
    low = float(parameter["minimum"])
    high = float(parameter["maximum"])
    return round(low + (high - low) * ratio, 6)


def build_plan_reply(text: str) -> str:
    """A deterministic plan built only from the catalog and the request text."""

    catalog = _catalog(text)
    instruction = _user_request(text)
    digest = hashlib.sha256(instruction.encode("utf-8")).digest()

    def choose(candidates, salt: int) -> Optional[str]:
        available = [module_id for module_id in candidates
                     if _pick(catalog, module_id) is not None]
        if not available:
            return None
        mixed = (digest[salt % len(digest)] * 251
                 + digest[(salt + 1) % len(digest)]) % len(available)
        return available[mixed]

    source_id = choose(_EXCITATIONS, 0)
    resonance_id = choose(_BODIES, 2)
    # Node ids carry a short request hash so a second creation in the same
    # project cannot collide with nodes a previous plan already added.
    suffix = digest.hex()[:6]
    source_node_id = f"mock-source-{suffix}"
    body_node_id = f"mock-body-{suffix}"
    out_node_id = f"mock-out-{suffix}"
    if source_id is None or resonance_id is None:
        # Nothing to choose from: an empty plan is rejected by the host, which is
        # the honest answer for a catalog-less prompt.
        return json.dumps({"summary": "没有可用模块目录，无法制定计划。",
                           "plan": {"schemaVersion": "1.0", "intent": {
                               "summary": "缺少模块目录", "designType": "oneshot"},
                               "layers": []}}, ensure_ascii=False)
    source = _pick(catalog, source_id) or {}
    resonance = _pick(catalog, resonance_id) or {}
    layers: List[dict] = []
    nodes: Dict[str, dict] = {}

    def make_node(node_id: str, module: Mapping[str, Any], ratio: float) -> dict:
        parameters = {}
        parameters_list = [item for item in module.get("parameters") or []
                           if isinstance(item, dict)]
        for index, parameter in enumerate(parameters_list[:2]):
            parameters[str(parameter["id"])] = _parameter_value(
                parameter, ratio if index == 0 else 0.5)
        node = {"nodeId": node_id, "moduleId": module.get("id"),
                "moduleVersion": module.get("version"), "parameters": parameters}
        envelope_parameter = _automatable(module)
        if envelope_parameter and envelope_parameter in parameters:
            low = parameters[envelope_parameter]
            node["envelopes"] = {envelope_parameter: [
                {"timeSeconds": 0.0, "value": low},
                {"timeSeconds": 0.6, "value": low},
                {"timeSeconds": 1.1, "value": low},
            ]}
        nodes[node_id] = node
        return node

    source_node = make_node(source_node_id, source,
                            0.25 + (digest[0] / 255.0) * 0.5)
    layers.append({
        "layerId": "mock-excitation",
        "name": "激励层",
        "role": "产生初始能量的声源",
        "designNote": "由模拟 Provider 依据真实模块目录确定性地选出。",
        "sourceType": str(source.get("description") or "")[:80],
        "candidateModules": [f"{source.get('id')}@{source.get('version')}"],
        "nodes": [source_node],
        "relations": [{"layerId": "mock-body", "kind": "feeds"}],
    })
    body_node = make_node(body_node_id, resonance,
                          0.3 + (digest[1] / 255.0) * 0.4)
    layers.append({
        "layerId": "mock-body",
        "name": "共振层",
        "role": "塑造音色与衰减",
        "pitch": {"fundamentalHz": 220.0 + digest[2] * 2,
                  "motion": "falling" if digest[3] % 2 == 0 else "steady"},
        "candidateModules": [f"{resonance.get('id')}@{resonance.get('version')}"],
        "nodes": [body_node],
        "sharedNodeIds": [out_node_id],
    })
    mix_node = {"nodeId": out_node_id, "moduleId": "anae.gain",
                "moduleVersion": "0.1.0", "parameters": {"gain": 0.5},
                # ``gain`` is automatable, so the mock exercises the time
                # behaviour path (envelope.set) as well as static parameters.
                "envelopes": {"gain": [
                    {"timeSeconds": 0.0, "value": 0.7},
                    {"timeSeconds": 0.15, "value": 0.5},
                    {"timeSeconds": 1.2, "value": 0.0},
                ]}}
    connections = []
    if source.get("outputs") and resonance.get("inputs"):
        connections.append({
            "connectionId": f"mock-source-body-{suffix}",
            "from": {"nodeId": source_node_id,
                     "portId": str(source["outputs"][0]["id"])},
            "to": {"nodeId": body_node_id,
                   "portId": str(resonance["inputs"][0]["id"])}})
    if resonance.get("outputs"):
        connections.append({
            "connectionId": f"mock-body-out-{suffix}",
            "from": {"nodeId": body_node_id,
                     "portId": str(resonance["outputs"][0]["id"])},
            "to": {"nodeId": out_node_id, "portId": "audioIn"}})
    plan = {
        "schemaVersion": "1.0",
        "intent": {
            "summary": instruction[:120] or "模拟 Provider 的确定性计划",
            "designType": "oneshot",
            "durationSeconds": 1.2,
            "sources": [str(source_id).split(".", 1)[-1]],
        },
        "targets": {"attackMs": 4, "decayMs": 400,
                    "spectrum": {"lowHz": 120, "highHz": 9000}},
        "layers": layers,
        "sharedNodes": [mix_node],
        "connections": connections,
        "output": {"nodeId": out_node_id, "portId": "audioOut"},
        "timeline": [
            {"stageId": "mock-attack", "label": "瞬态",
             "startSeconds": 0.0, "endSeconds": 0.05},
            {"stageId": "mock-tail", "label": "尾音",
             "startSeconds": 0.05, "endSeconds": 1.2},
        ],
        "constraints": {"hard": ["必须真的渲染出声音"]},
    }
    return json.dumps({"summary": plan["intent"]["summary"], "plan": plan},
                      ensure_ascii=False)


def build_operations_reply(text: str) -> str:
    """Implement the validated plan in the prompt, operation for operation."""

    plan = _plan_block(text)
    if plan is None:
        return json.dumps({"summary": "提示词里没有已校验的计划。",
                           "operations": []}, ensure_ascii=False)
    operations: List[dict] = []
    seen: Dict[str, dict] = {}
    for node in list(plan.get("sharedNodes") or []) + [
            node for layer in plan.get("layers") or []
            for node in layer.get("nodes") or []]:
        if not isinstance(node, dict) or not isinstance(node.get("nodeId"), str):
            continue
        if node["nodeId"] in seen:
            continue
        seen[node["nodeId"]] = node
        operations.append({"type": "node.add", "node": {
            "id": node["nodeId"], "moduleId": node.get("moduleId"),
            "moduleVersion": node.get("moduleVersion"), "layerId": "main",
            "parameters": dict(node.get("parameters") or {})}})
    for connection in plan.get("connections") or []:
        if not isinstance(connection, dict):
            continue
        operations.append({"type": "connection.add", "connection": {
            "id": connection.get("connectionId"),
            "from": dict(connection.get("from") or {}),
            "to": dict(connection.get("to") or {})}})
    for node in seen.values():
        for parameter_id, points in (node.get("envelopes") or {}).items():
            operations.append({"type": "envelope.set", "nodeId": node["nodeId"],
                               "parameterId": parameter_id,
                               "points": [dict(point) for point in points
                                          if isinstance(point, dict)]})
    if plan.get("output"):
        operations.append({"type": "output.set",
                           "output": dict(plan["output"])})
    return json.dumps({"summary": "按已校验计划落实的声音程序",
                       "operations": operations}, ensure_ascii=False)


def structured_reply(text: str) -> Optional[str]:
    """The reply for a structured host task, or ``None`` for ordinary chat."""

    task = detect_task(text)
    if task == TASK_PLAN:
        return build_plan_reply(text)
    if task == TASK_PROGRAM:
        return build_operations_reply(text)
    return None
