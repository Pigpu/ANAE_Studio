"""SDK-programming skill for the Studio agent (M3-02c repair round).

The model never writes or executes Python. It receives the real module catalog
(with parameter types, units and ranges) and a compact view of the current
project, and answers with one JSON envelope of bounded graph operations. The host
parses that envelope, checks the operation whitelist and budget, validates every
operation against the real catalog with structured diagnostics, and builds the
draft through the public Python SDK (a temporary session created from the project
document). Only after the user confirms is the operation batch committed to the
authoritative project.

This module deliberately has no FastAPI/agent-service imports so the prompt,
parser, validation and operation checks are unit-testable on their own.
"""

from __future__ import annotations

import json
import math
import re
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

MAX_OPERATIONS = 128
MAX_SUMMARY_CHARS = 2_000
MAX_INSTRUCTION_CHARS = 4_000
MAX_CODE_BYTES = 128 * 1024

ALLOWED_OPERATIONS = ("node.add", "connection.add", "parameter.set", "output.set")

SKILL = """你是 ANAE Studio 的声音程序助手。你的任务是用 ANAE Python SDK 的公共图操作，
为用户的自然语言需求编写一份可编辑的声音程序草稿。

规则：
1. 只能使用下方模块目录里真实存在的模块、版本、端口和参数；禁止编造模块、函数或端口。
2. 只输出一个 JSON 对象，不要输出 Markdown 代码块或解释文字。JSON 结构：
   {"summary": "一句话说明这份草稿的声音设计", "operations": [ ... ]}
3. operations 只允许以下四类：
   - {"type":"node.add","node":{"id":"唯一节点 id","moduleId":"目录中的 id","moduleVersion":"目录中的 version","layerId":"main","parameters":{参数: 值}}}
   - {"type":"connection.add","connection":{"id":"唯一连线 id","from":{"nodeId":"...","portId":"输出端口"},"to":{"nodeId":"...","portId":"输入端口"}}}
   - {"type":"parameter.set","nodeId":"已有或本次新增的节点","parameterId":"参数 id","value":数值}
   - {"type":"output.set","output":{"nodeId":"...","portId":"audioOut"}}
4. 参数必须落在目录给出的 minimum/maximum 之间；数值单位按目录；参数类型都是 number。
   每条 parameter.set 只改一个参数。
5. 单次最多 128 条操作。保持工程分层与前缀风格；不要删除既有节点，除非用户明确要求。
6. 音频链最后必须通过 output.set 连接到真正产生声音的节点输出端口。
7. 如果需求无法用现有模块完成，输出 {"summary":"...", "operations":[]} 并说明缺少什么，不要发明模块。
8. 如果给出「上一版校验诊断」，逐条修正：错误值、允许范围、节点/参数 id 都要按诊断处理。
"""


class ProgrammingError(Exception):
    """A structured failure with public diagnostics."""

    def __init__(self, code: str, message: str, *, diagnostics: Optional[List[dict]] = None,
                 retryable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.diagnostics = diagnostics or []
        self.retryable = retryable

    def to_dict(self) -> Dict[str, Any]:
        return {"code": self.code, "message": self.message,
                "diagnostics": self.diagnostics, "retryable": self.retryable}


def module_catalog(session: Any) -> List[dict]:
    """The real catalog the model may choose from, with types and units."""

    entries: List[dict] = []
    try:
        modules = session.modules()
    except Exception:  # pragma: no cover - the session contract owns this
        modules = []
    for module in modules:
        if not isinstance(module, Mapping):
            continue
        entries.append({
            "id": module.get("id"),
            "version": module.get("version"),
            "description": module.get("description", ""),
            "inputs": [{"id": port.get("id"), "kind": port.get("kind")}
                       for port in module.get("inputs", []) if isinstance(port, Mapping)],
            "outputs": [{"id": port.get("id"), "kind": port.get("kind")}
                        for port in module.get("outputs", []) if isinstance(port, Mapping)],
            "parameters": [
                {
                    "id": param.get("id"),
                    "type": "number",
                    "unit": param.get("unit", ""),
                    "minimum": param.get("minimum"),
                    "maximum": param.get("maximum"),
                    "default": param.get("default"),
                    "automatable": bool(param.get("automatable")),
                }
                for param in module.get("parameters", []) if isinstance(param, Mapping)
            ],
        })
    return entries


def graph_summary(graph: Mapping[str, Any], *, limit_nodes: int = 200) -> dict:
    """The compact graph view the model may reason about (no hidden data)."""

    nodes = []
    for node in (graph.get("nodes") or [])[:limit_nodes]:
        if not isinstance(node, Mapping):
            continue
        nodes.append({
            "id": node.get("id"),
            "moduleId": node.get("moduleId"),
            "moduleVersion": node.get("moduleVersion"),
            "layerId": node.get("layerId"),
            "parameters": dict(node.get("parameters") or {}),
            "envelopes": dict(node.get("envelopes") or {}),
        })
    connections = []
    for connection in graph.get("connections") or []:
        if not isinstance(connection, Mapping):
            continue
        from_port = connection.get("from") or {}
        to_port = connection.get("to") or {}
        connections.append({
            "id": connection.get("id"),
            "from": {"nodeId": from_port.get("nodeId"), "portId": from_port.get("portId")},
            "to": {"nodeId": to_port.get("nodeId"), "portId": to_port.get("portId")},
        })
    return {
        "graphId": graph.get("graphId"),
        "revision": graph.get("revision"),
        "layers": [{"id": layer.get("id"), "name": layer.get("name"),
                    "locked": bool(layer.get("locked"))}
                   for layer in graph.get("layers") or [] if isinstance(layer, Mapping)],
        "output": graph.get("output"),
        "nodes": nodes,
        "connections": connections,
    }


def build_context(session: Any) -> dict:
    """The exact project context handed to the model."""

    graph = session.read_graph()
    return {
        "catalog": module_catalog(session),
        "graph": graph_summary(graph),
        "revision": session.revision(),
    }


def _repair_text(diagnostics: Optional[Sequence[Mapping[str, Any]]],
                 previous_operations: Optional[Sequence[Mapping[str, Any]]]) -> str:
    if not diagnostics:
        return ""
    lines = ["上一版草稿没有通过宿主校验。逐条修正下列问题后重新输出完整 operations："]
    for index, diagnostic in enumerate(diagnostics, start=1):
        if not isinstance(diagnostic, Mapping):
            continue
        lines.append(f"{index}. {json.dumps(dict(diagnostic), ensure_ascii=False)}")
    if previous_operations:
        lines.append("上一版 operations：")
        lines.append(json.dumps(list(previous_operations), ensure_ascii=False))
    return "\n".join(lines)


def build_prompt(instruction: str, catalog: Sequence[Mapping[str, Any]],
                 graph: Mapping[str, Any], *,
                 diagnostics: Optional[Sequence[Mapping[str, Any]]] = None,
                 previous_operations: Optional[Sequence[Mapping[str, Any]]] = None) -> List[dict]:
    """The exact messages sent to the provider (one generation, no retry)."""

    if not isinstance(instruction, str) or instruction.strip() == "":
        raise ProgrammingError("INVALID_REQUEST", "声音草稿请求需要一段文字说明。")
    if len(instruction) > MAX_INSTRUCTION_CHARS:
        raise ProgrammingError("INVALID_REQUEST",
                               f"声音草稿请求超过 {MAX_INSTRUCTION_CHARS} 个字符。")
    module_text = json.dumps(list(catalog), ensure_ascii=False, separators=(",", ":"))
    graph_text = json.dumps(graph_summary(graph), ensure_ascii=False, separators=(",", ":"))
    repair = _repair_text(diagnostics, previous_operations)
    return [
        {"role": "system", "content": SKILL},
        {"role": "user", "content": (
            f"用户需求：{instruction.strip()}\n\n"
            f"当前工程（SoundGraph）：\n{graph_text}\n\n"
            f"可用模块目录（唯一允许的来源）：\n{module_text}\n\n"
            + (repair + "\n\n" if repair else "")
            + "请只输出上述 JSON 对象。"
        )},
    ]


def _strip_fence(text: str) -> str:
    stripped = text.strip()
    if stripped.startswith("```"):
        stripped = stripped.split("\n", 1)[1] if "\n" in stripped else stripped
        if stripped.rstrip().endswith("```"):
            stripped = stripped.rstrip()[:-3]
    return stripped.strip()


def parse_envelope(text: str) -> Tuple[str, List[dict]]:
    """Parse and shape-check the model's JSON reply. Unknown operations reject all."""

    if not isinstance(text, str) or text.strip() == "":
        raise ProgrammingError("DRAFT_INVALID", "模型没有返回任何内容。")
    try:
        payload = json.loads(_strip_fence(text))
    except json.JSONDecodeError as error:
        raise ProgrammingError("DRAFT_INVALID",
                               f"模型输出不是合法 JSON：{error.msg}。") from None
    if not isinstance(payload, Mapping):
        raise ProgrammingError("DRAFT_INVALID", "模型输出必须是 JSON 对象。")
    summary = payload.get("summary", "")
    if not isinstance(summary, str):
        raise ProgrammingError("DRAFT_INVALID", "summary 必须是字符串。")
    if len(summary) > MAX_SUMMARY_CHARS:
        raise ProgrammingError("DRAFT_INVALID", "summary 过长。")
    raw_operations = payload.get("operations")
    if not isinstance(raw_operations, list):
        raise ProgrammingError("DRAFT_INVALID", "operations 必须是数组。")
    if len(raw_operations) == 0:
        raise ProgrammingError("DRAFT_EMPTY", summary or "模型没有给出可应用的图操作。")
    if len(raw_operations) > MAX_OPERATIONS:
        raise ProgrammingError(
            "DRAFT_OVER_BUDGET",
            f"模型给出 {len(raw_operations)} 条操作，超过单轮上限 {MAX_OPERATIONS} 条。")
    operations: List[dict] = []
    for index, item in enumerate(raw_operations):
        if not isinstance(item, Mapping):
            raise ProgrammingError("DRAFT_INVALID", f"第 {index + 1} 条操作不是对象。")
        kind = item.get("type")
        if kind not in ALLOWED_OPERATIONS:
            raise ProgrammingError(
                "DRAFT_INVALID",
                f"第 {index + 1} 条操作类型 {kind!r} 不在允许列表中。",
                diagnostics=[{"severity": "error", "operationIndex": index + 1,
                              "operationType": str(kind),
                              "message": f"未知操作 {kind!r}",
                              "suggestion": "只使用 node.add / connection.add / "
                                            "parameter.set / output.set。"}])
        operations.append(dict(item))
    return summary, operations


def _number(value: Any) -> Optional[float]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return float(value)


def _diagnostic(*, operation_index: int, operation_type: str, code: str,
                message: str, suggestion: str, node_id: Optional[str] = None,
                parameter_id: Optional[str] = None, value: Any = None,
                minimum: Any = None, maximum: Any = None, unit: str = "",
                expected_type: Optional[str] = None,
                repairable: bool = True) -> dict:
    return {
        "severity": "error",
        "code": code,
        "operationIndex": operation_index,
        "operationType": operation_type,
        "nodeId": node_id,
        "moduleId": None,
        "parameterId": parameter_id,
        "value": value,
        "expectedType": expected_type,
        "allowedRange": None if minimum is None and maximum is None
        else {"minimum": minimum, "maximum": maximum},
        "unit": unit,
        "message": message,
        "suggestion": suggestion,
        "repairable": repairable,
    }


def validate_operations(session: Any, catalog: Sequence[Mapping[str, Any]],
                        graph: Mapping[str, Any],
                        operations: Sequence[Mapping[str, Any]]) -> List[dict]:
    """Validate every operation against the real catalog before the SDK run.

    Returns structured diagnostics with the node, the wrong value, the allowed
    range/unit and a concrete suggestion. An empty list means the batch may be
    handed to the SDK (which validates the full graph again).
    """

    modules: Dict[str, Mapping[str, Any]] = {}
    for entry in catalog:
        if isinstance(entry, Mapping):
            modules[f"{entry.get('id')}@{entry.get('version')}"] = entry
    layers = {str(layer.get("id")) for layer in graph.get("layers") or []
              if isinstance(layer, Mapping)}
    nodes: Dict[str, Mapping[str, Any]] = {}
    for node in graph.get("nodes") or []:
        if isinstance(node, Mapping):
            nodes[str(node.get("id"))] = {
                "moduleId": node.get("moduleId"),
                "moduleVersion": node.get("moduleVersion"),
                "parameters": dict(node.get("parameters") or {}),
            }
    connection_ids = {str(item.get("id")) for item in graph.get("connections") or []
                      if isinstance(item, Mapping)}
    diagnostics: List[dict] = []
    seen_nodes = set(nodes)
    seen_connections = set(connection_ids)

    def module_for(node_id: str) -> Optional[Mapping[str, Any]]:
        node = nodes.get(node_id)
        if node is None:
            return None
        return modules.get(f"{node.get('moduleId')}@{node.get('moduleVersion')}")

    def parameter_spec(module: Mapping[str, Any], parameter_id: str) -> Optional[Mapping[str, Any]]:
        for param in module.get("parameters", []):
            if isinstance(param, Mapping) and param.get("id") == parameter_id:
                return param
        return None

    for index, operation in enumerate(operations):
        kind = operation.get("type") if isinstance(operation, Mapping) else None
        if kind not in ALLOWED_OPERATIONS:
            diagnostics.append(_diagnostic(
                operation_index=index + 1, operation_type=str(kind), code="UNKNOWN_OPERATION",
                message=f"不支持的操作类型 {kind!r}。",
                suggestion="使用白名单中的四类操作。", repairable=False))
            continue
        if kind == "node.add":
            node = operation.get("node")
            if not isinstance(node, Mapping):
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="INVALID_NODE",
                    message="node.add 需要 node 对象。", suggestion="补齐 node 字段。"))
                continue
            node_id = node.get("id")
            if not isinstance(node_id, str) or not node_id:
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="INVALID_NODE_ID",
                    message="节点缺少 id。", suggestion="给新节点一个唯一 id。"))
                continue
            if node_id in seen_nodes:
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="DUPLICATE_NODE_ID",
                    node_id=node_id, message=f"节点 id {node_id} 已存在。",
                    suggestion="换一个唯一 id，或用 parameter.set 修改已有节点。"))
                continue
            module_id = node.get("moduleId")
            module_version = node.get("moduleVersion")
            module = modules.get(f"{module_id}@{module_version}")
            if module is None:
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="UNKNOWN_MODULE",
                    node_id=node_id, value=f"{module_id}@{module_version}",
                    message=f"模块 {module_id}@{module_version} 不在真实模块目录中。",
                    suggestion="从模块目录选择 id 与 version，例如 anae.noise-burst@0.1.0。"))
                continue
            layer_id = node.get("layerId", "main")
            if str(layer_id) not in layers:
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="UNKNOWN_LAYER",
                    node_id=node_id, value=layer_id, message=f"层 {layer_id} 不存在。",
                    suggestion=f"使用现有层：{', '.join(sorted(layers)) or 'main'}。"))
            parameters = node.get("parameters") or {}
            if not isinstance(parameters, Mapping):
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="INVALID_PARAMETERS",
                    node_id=node_id, message="parameters 必须是对象。",
                    suggestion="参数写成 {\"frequency\": 440}。"))
                parameters = {}
            for parameter_id, raw_value in parameters.items():
                spec = parameter_spec(module, str(parameter_id))
                if spec is None:
                    valid = [str(item.get("id")) for item in module.get("parameters", [])
                             if isinstance(item, Mapping)]
                    diagnostics.append(_diagnostic(
                        operation_index=index + 1, operation_type=kind,
                        code="UNKNOWN_PARAMETER", node_id=node_id,
                        parameter_id=str(parameter_id), value=raw_value,
                        message=f"模块 {module_id} 没有参数 {parameter_id}。",
                        suggestion=f"可用参数：{', '.join(valid) or '（无）'}。"))
                    continue
                number = _number(raw_value)
                minimum = spec.get("minimum")
                maximum = spec.get("maximum")
                if number is None:
                    diagnostics.append(_diagnostic(
                        operation_index=index + 1, operation_type=kind,
                        code="INVALID_VALUE", node_id=node_id,
                        parameter_id=str(parameter_id), value=raw_value,
                        minimum=minimum, maximum=maximum, unit=str(spec.get("unit", "")),
                        message=f"{parameter_id} 的值必须是数字。",
                        suggestion=f"填写 {minimum}–{maximum} 之间的数值。"))
                elif (isinstance(minimum, (int, float)) and number < float(minimum)) or (
                        isinstance(maximum, (int, float)) and number > float(maximum)):
                    diagnostics.append(_diagnostic(
                        operation_index=index + 1, operation_type=kind,
                        code="OUT_OF_RANGE", node_id=node_id,
                        parameter_id=str(parameter_id), value=raw_value,
                        minimum=minimum, maximum=maximum, unit=str(spec.get("unit", "")),
                        message=f"{parameter_id}={raw_value} 超出允许范围 "
                                f"[{minimum}, {maximum}] {spec.get('unit', '')}。",
                        suggestion=f"改为 {minimum}–{maximum} 之间；默认值 {spec.get('default')}。"))
            nodes[node_id] = {"moduleId": module_id, "moduleVersion": module_version,
                              "parameters": dict(parameters)}
            seen_nodes.add(node_id)
        elif kind == "parameter.set":
            node_id = operation.get("nodeId")
            parameter_id = operation.get("parameterId")
            if not isinstance(node_id, str) or node_id not in nodes:
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="UNKNOWN_NODE",
                    node_id=str(node_id), message=f"节点 {node_id} 不存在。",
                    suggestion="先用 node.add 创建该节点，或引用当前工程已有节点。"))
                continue
            module = module_for(node_id)
            if module is None:
                continue
            spec = parameter_spec(module, str(parameter_id))
            if spec is None:
                valid = [str(item.get("id")) for item in module.get("parameters", [])
                         if isinstance(item, Mapping)]
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, node_id=node_id,
                    parameter_id=str(parameter_id), value=operation.get("value"),
                    message=f"节点 {node_id} 的模块没有参数 {parameter_id}。",
                    suggestion=f"可用参数：{', '.join(valid) or '（无）'}。"))
                continue
            raw_value = operation.get("value")
            number = _number(raw_value)
            minimum = spec.get("minimum")
            maximum = spec.get("maximum")
            if number is None:
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, node_id=node_id,
                    parameter_id=str(parameter_id), value=raw_value,
                    minimum=minimum, maximum=maximum, unit=str(spec.get("unit", "")),
                    message=f"{parameter_id} 的值必须是数字。",
                    suggestion=f"填写 {minimum}–{maximum} 之间的数值。"))
            elif (isinstance(minimum, (int, float)) and number < float(minimum)) or (
                    isinstance(maximum, (int, float)) and number > float(maximum)):
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, node_id=node_id,
                    parameter_id=str(parameter_id), value=raw_value,
                    minimum=minimum, maximum=maximum, unit=str(spec.get("unit", "")),
                    message=f"{parameter_id}={raw_value} 超出允许范围 "
                            f"[{minimum}, {maximum}] {spec.get('unit', '')}。",
                    suggestion=f"改为 {minimum}–{maximum} 之间；默认值 {spec.get('default')}。"))
        elif kind == "connection.add":
            connection = operation.get("connection")
            if not isinstance(connection, Mapping):
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="INVALID_CONNECTION",
                    message="connection.add 需要 connection 对象。",
                    suggestion="补齐 connection 字段。"))
                continue
            connection_id = connection.get("id")
            if isinstance(connection_id, str) and connection_id in seen_connections:
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="DUPLICATE_CONNECTION_ID",
                    value=connection_id, message=f"连线 id {connection_id} 已存在。",
                    suggestion="换一个唯一连线 id。"))
            from_port = connection.get("from") or {}
            to_port = connection.get("to") or {}
            from_node = str(from_port.get("nodeId")) if isinstance(from_port, Mapping) else ""
            to_node = str(to_port.get("nodeId")) if isinstance(to_port, Mapping) else ""
            from_module = module_for(from_node)
            to_module = module_for(to_node)
            if from_module is None:
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="UNKNOWN_NODE",
                    node_id=from_node, message=f"连线起点节点 {from_node} 不存在。",
                    suggestion="先创建起点节点。"))
            else:
                outputs = {str(port.get("id")) for port in from_module.get("outputs", [])
                           if isinstance(port, Mapping)}
                if str(from_port.get("portId")) not in outputs:
                    diagnostics.append(_diagnostic(
                        operation_index=index + 1, operation_type=kind, code="UNKNOWN_PORT",
                        node_id=from_node, value=from_port.get("portId"),
                        message=f"节点 {from_node} 没有输出端口 {from_port.get('portId')}。",
                        suggestion=f"可用输出端口：{', '.join(sorted(outputs)) or '（无）'}。"))
            if to_module is None:
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="UNKNOWN_NODE",
                    node_id=to_node, message=f"连线终点节点 {to_node} 不存在。",
                    suggestion="先创建终点节点。"))
            else:
                inputs = {str(port.get("id")) for port in to_module.get("inputs", [])
                          if isinstance(port, Mapping)}
                if str(to_port.get("portId")) not in inputs:
                    diagnostics.append(_diagnostic(
                        operation_index=index + 1, operation_type=kind, code="UNKNOWN_PORT",
                        node_id=to_node, value=to_port.get("portId"),
                        message=f"节点 {to_node} 没有输入端口 {to_port.get('portId')}。",
                        suggestion=f"可用输入端口：{', '.join(sorted(inputs)) or '（无）'}。"))
            if isinstance(connection_id, str):
                seen_connections.add(connection_id)
        elif kind == "output.set":
            output = operation.get("output")
            if output is None:
                continue
            if not isinstance(output, Mapping):
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="INVALID_OUTPUT",
                    message="output 必须是 {nodeId, portId} 或 null。",
                    suggestion="例如 {\"nodeId\":\"gain-1\",\"portId\":\"audioOut\"}。"))
                continue
            node_id = str(output.get("nodeId"))
            module = module_for(node_id)
            if module is None:
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="UNKNOWN_NODE",
                    node_id=node_id, message=f"输出节点 {node_id} 不存在。",
                    suggestion="把 output.set 指到本次或工程已有的节点。"))
                continue
            outputs = {str(port.get("id")) for port in module.get("outputs", [])
                       if isinstance(port, Mapping)}
            if str(output.get("portId")) not in outputs:
                diagnostics.append(_diagnostic(
                    operation_index=index + 1, operation_type=kind, code="UNKNOWN_PORT",
                    node_id=node_id, value=output.get("portId"),
                    message=f"节点 {node_id} 没有输出端口 {output.get('portId')}。",
                    suggestion=f"可用输出端口：{', '.join(sorted(outputs)) or '（无）'}。"))
    # Fill the module id of every diagnostic that references a node so the
    # model (and the Studio UI) can read module, parameter, range and unit from
    # one object. Operation values are the source for newly added nodes.
    operation_modules: Dict[str, str] = {}
    for operation in operations:
        node = operation.get("node") if isinstance(operation, Mapping) else None
        if isinstance(node, Mapping) and isinstance(node.get("id"), str):
            operation_modules[str(node.get("id"))] = str(node.get("moduleId") or "")
    for item in diagnostics:
        node_id = item.get("nodeId")
        if item.get("moduleId") is None and isinstance(node_id, str):
            item["moduleId"] = operation_modules.get(node_id) or (
                str(nodes[node_id].get("moduleId")) if node_id in nodes else None)
    return diagnostics


def _sdk_diagnostics(error: Mapping[str, Any]) -> List[dict]:
    raw = error.get("diagnostics")
    if isinstance(raw, list) and raw:
        result = []
        for item in raw:
            if isinstance(item, Mapping):
                result.append({"severity": "error", "code": str(item.get("code", "DRAFT_INVALID")),
                               "message": str(item.get("message", "SDK 校验失败。")),
                               "path": item.get("path"),
                               "suggestion": "按 SDK 诊断修正节点、端口或参数后重试。"})
        return result
    return [{"severity": "error", "code": str(error.get("code", "DRAFT_INVALID")),
             "message": str(error.get("message") or "草稿操作没有通过 SDK 校验。"),
             "suggestion": "对照模块目录检查节点、端口和参数。"}]


_OPERATION_PATH_INDEX = re.compile(r"operations\[(\d+)\]")


def diagnostics_for_sdk_error(error: Mapping[str, Any],
                              operations: Sequence[Mapping[str, Any]] = ()
                              ) -> List[dict]:
    """Map an SDK/Core failure to public, actionable execution diagnostics.

    The SDK error keeps a JSON ``path`` (for example
    ``operations[5].node.parameters.frequency``); the operation index lets the
    model repair a specific operation and the Studio point at it. Lock and
    revision failures are explicitly not auto-repairable.
    """

    code = str(error.get("code") or "DRAFT_INVALID")
    raw = error.get("diagnostics")
    result: List[dict] = []
    if isinstance(raw, list):
        for item in raw:
            if not isinstance(item, Mapping):
                continue
            path = item.get("path")
            index = 0
            if isinstance(path, str):
                match = _OPERATION_PATH_INDEX.search(path)
                if match is not None:
                    index = int(match.group(1)) + 1
            operation_type = ""
            if 0 < index <= len(operations):
                candidate = operations[index - 1]
                if isinstance(candidate, Mapping):
                    operation_type = str(candidate.get("type") or "")
            item_code = str(item.get("code") or code)
            diag = _diagnostic(
                operation_index=index, operation_type=operation_type,
                code=item_code,
                message=str(item.get("message") or error.get("message")
                            or "SDK 校验失败。"),
                suggestion="按诊断修正节点、端口或参数后重试。",
                repairable=item_code not in ("LOCKED_SCOPE", "REVISION_CONFLICT"),
            )
            if isinstance(path, str):
                diag["path"] = path
            result.append(diag)
    if not result:
        result.append(_diagnostic(
            operation_index=0, operation_type="", code=code,
            message=str(error.get("message") or "草稿操作没有通过 SDK 校验。"),
            suggestion="对照模块目录检查节点、端口和参数。",
            repairable=code not in ("LOCKED_SCOPE", "REVISION_CONFLICT")))
    return result


def apply_operations(sdk: Any, document: Mapping[str, Any],
                     operations: Sequence[Mapping[str, Any]],
                     code_builder: Optional[Any] = None) -> Dict[str, Any]:
    """Build an isolated draft session through the public SDK."""

    created = sdk.create_session(document)
    if not created.get("ok"):
        error = created.get("error") or {}
        raise ProgrammingError("DRAFT_SESSION_FAILED",
                               str(error.get("message") or "无法从当前工程创建草稿会话。"))
    session = created["value"]
    try:
        applied = session.apply_operations(list(operations))
        if not applied.get("ok"):
            error = applied.get("error") or {}
            raise ProgrammingError("DRAFT_INVALID",
                                   str(error.get("message") or "草稿操作没有通过 SDK 校验。"),
                                   diagnostics=_sdk_diagnostics(error))
        value = applied.get("value") or {}
        graph = value.get("graph") if isinstance(value, Mapping) and "graph" in value \
            else value
        if not isinstance(graph, Mapping) or "nodes" not in graph:
            graph = session.read_graph()
        revision = session.revision()
        code = None
        if code_builder is not None:
            try:
                code = check_code_size(str(code_builder(session)))
            except ProgrammingError:
                raise
            except Exception as error:  # noqa: BLE001 - host projection failure
                raise ProgrammingError(
                    "DRAFT_CODE_FAILED",
                    f"无法把草稿转换为 Python 脚本：{type(error).__name__}: {error}",
                ) from None
        return {"graph": graph, "revision": revision, "code": code}
    finally:
        try:
            sdk.close_session(session.session_id)
        except Exception:  # pragma: no cover - close must never mask the result
            pass


def graph_diff(base: Mapping[str, Any], draft: Mapping[str, Any]) -> dict:
    """A readable difference between the current graph and the draft."""

    def node_map(graph: Mapping[str, Any]) -> Dict[str, Mapping[str, Any]]:
        return {str(node.get("id")): node for node in graph.get("nodes") or []
                if isinstance(node, Mapping)}

    def connection_map(graph: Mapping[str, Any]) -> Dict[str, Mapping[str, Any]]:
        return {str(item.get("id")): item for item in graph.get("connections") or []
                if isinstance(item, Mapping)}

    base_nodes, draft_nodes = node_map(base), node_map(draft)
    base_connections, draft_connections = connection_map(base), connection_map(draft)
    added_nodes = [draft_nodes[key] for key in draft_nodes.keys() - base_nodes.keys()]
    removed_nodes = [base_nodes[key] for key in base_nodes.keys() - draft_nodes.keys()]
    added_connections = [draft_connections[key]
                         for key in draft_connections.keys() - base_connections.keys()]
    removed_connections = [base_connections[key]
                           for key in base_connections.keys() - draft_connections.keys()]
    changed_parameters: List[dict] = []
    for node_id, draft_node in draft_nodes.items():
        base_node = base_nodes.get(node_id)
        if base_node is None:
            continue
        before = dict(base_node.get("parameters") or {})
        after = dict(draft_node.get("parameters") or {})
        for parameter in sorted(set(before) | set(after)):
            if before.get(parameter) != after.get(parameter):
                changed_parameters.append({
                    "nodeId": node_id, "parameterId": parameter,
                    "before": before.get(parameter), "after": after.get(parameter),
                })
    output_before = base.get("output")
    output_after = draft.get("output")
    return {
        "addedNodes": [{"id": node.get("id"), "moduleId": node.get("moduleId")}
                       for node in added_nodes],
        "removedNodes": [{"id": node.get("id"), "moduleId": node.get("moduleId")}
                         for node in removed_nodes],
        "addedConnections": [{"id": item.get("id"), "from": item.get("from"),
                              "to": item.get("to")} for item in added_connections],
        "removedConnections": [{"id": item.get("id")} for item in removed_connections],
        "changedParameters": changed_parameters,
        "outputChanged": output_before != output_after,
        "outputBefore": output_before,
        "outputAfter": output_after,
    }


def check_code_size(code: str) -> str:
    encoded = code.encode("utf-8")
    if len(encoded) > MAX_CODE_BYTES:
        raise ProgrammingError("DRAFT_TOO_LARGE",
                               f"生成的脚本超过 {MAX_CODE_BYTES} 字节。")
    return code


# ---------------------------------------------------------------------------
# Unified agent routing (chat / project question / SDK draft)
# ---------------------------------------------------------------------------

ROUTER_SKILL = """你是 ANAE Studio 的 Agent 调度器。根据用户最新消息与会话上下文，
从当前可用能力中选择最合适的一个，并用模型理解语义，不要依赖关键词匹配：

- "chat"：普通对话、解释、建议，不涉及当前工程的具体内容，也不需要修改工程。
- "project"：用户在询问当前工程的结构、节点、参数、修订或 ANAE 模块能力，回答需要读取工程上下文。
- "draft"：用户想创建或修改声音程序（声音设计、加节点、改参数、连线、输出等）。

规则：
1. 只输出一个 JSON 对象：{"action":"chat"|"project"|"draft","instruction":"给声音草稿工具的完整指令","reason":"一句理由"}。
2. instruction 只在 action=draft 时必填：保留用户目标，不要发明模块或参数；后续 SDK 工具会做真实校验。
3. 不确定时选择 "chat"。
"""


def router_project_summary(session: Any) -> dict:
    graph = session.read_graph()
    modules = session.modules()
    return {
        "graphId": graph.get("graphId"),
        "revision": session.revision(),
        "layers": [layer.get("id") for layer in graph.get("layers") or []
                   if isinstance(layer, Mapping)],
        "nodeCount": len(graph.get("nodes") or []),
        "connectionCount": len(graph.get("connections") or []),
        "output": graph.get("output"),
        "moduleIds": [module.get("id") for module in modules
                      if isinstance(module, Mapping)],
    }


def build_router_prompt(text: str, recent_messages: Sequence[Mapping[str, Any]],
                        project_summary: Mapping[str, Any]) -> List[dict]:
    if not isinstance(text, str) or text.strip() == "":
        raise ProgrammingError("INVALID_REQUEST", "消息不能为空。")
    recent = []
    for message in list(recent_messages)[-10:]:
        if not isinstance(message, Mapping):
            continue
        role = message.get("role")
        content = message.get("text")
        if role in ("user", "assistant") and isinstance(content, str):
            recent.append({"role": role, "text": content[:600]})
    return [
        {"role": "system", "content": ROUTER_SKILL},
        {"role": "user", "content": (
            "会话最近消息：\n" + json.dumps(recent, ensure_ascii=False)
            + "\n\n当前工程摘要：\n" + json.dumps(dict(project_summary), ensure_ascii=False)
            + "\n\n用户最新消息：\n" + text.strip()
            + "\n\n请只输出调度 JSON。")},
    ]


def parse_router(text: str) -> dict:
    if not isinstance(text, str) or text.strip() == "":
        raise ProgrammingError("ROUTER_INVALID", "调度器没有返回内容。")
    try:
        payload = json.loads(_strip_fence(text))
    except json.JSONDecodeError as error:
        raise ProgrammingError("ROUTER_INVALID",
                               f"调度输出不是合法 JSON：{error.msg}。") from None
    if not isinstance(payload, Mapping):
        raise ProgrammingError("ROUTER_INVALID", "调度输出必须是 JSON 对象。")
    action = payload.get("action")
    if action not in ("chat", "project", "draft"):
        raise ProgrammingError("ROUTER_INVALID", "调度动作不在允许范围。")
    instruction = payload.get("instruction", "")
    if not isinstance(instruction, str):
        instruction = ""
    instruction = instruction[:MAX_INSTRUCTION_CHARS]
    reason = payload.get("reason", "")
    if not isinstance(reason, str):
        reason = ""
    return {"action": action, "instruction": instruction, "reason": reason[:500]}


def context_for_action(session: Any, action: str) -> str:
    """The read-only project context injected into a chat/project answer."""

    graph = session.read_graph()
    revision = session.revision()
    if action != "project":
        return json.dumps({
            "graphId": graph.get("graphId"),
            "graphRevision": revision.get("graphRevision"),
            "nodeCount": len(graph.get("nodes") or []),
            "output": graph.get("output"),
            "layers": [layer.get("id") for layer in graph.get("layers") or []
                       if isinstance(layer, Mapping)],
        }, ensure_ascii=False)
    modules = module_catalog(session)
    return json.dumps({
        "revision": revision,
        "graph": graph_summary(graph, limit_nodes=100),
        "modules": modules,
    }, ensure_ascii=False)
