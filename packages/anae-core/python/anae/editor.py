"""Python code-editor backend for the ``anae`` facade (M2.5-14, candidate).

The graph document remains authoritative. This module provides the server-side
pieces a browser code editor needs:

* ``code_payload(project)`` - the readable Python view plus module metadata;
* ``diagnose(project, source)`` - syntax / restricted-subset / static graph
  diagnostics with line/column positions;
* ``complete(project, source, offset)`` - context-aware module, parameter, port,
  method, variable and snippet completions;
* ``preview(project, source)`` - execute a candidate script in a scratch project
  and return the resulting graph/definitions/samples (Python -> visual nodes);
* ``apply_code(project, source)`` - diff a candidate graph against the current
  project and commit it as one atomic graph command (visual nodes updated).

Scope of this round: graph-only apply. Subgraph definitions, embedded sample
changes and layout/name changes are previewed but applying them is rejected with
``UnsupportedCapability`` until document transactions get an editor-specific
contract. Execution is bounded (step/time limits) but is **not** an OS sandbox;
the M3 Agent pipeline still needs an isolated process.
"""

from __future__ import annotations

import ast
import copy
import hashlib
import json
import re
import shutil
from pathlib import Path
import tempfile
import time
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

from anae_core.subgraph import subgraph_call_definition

from .catalog import SHORT_NAMES
from .code import asset_files, from_code, validate_code
from .errors import (
    AneError,
    Cancelled,
    InvalidGraph,
    InvalidSchema,
    UnknownModule,
    UnknownParameter,
    UnsupportedCapability,
    raise_for_result,
)
from .graph import (
    PARAMETER_ALIASES,
    _coerce_parameter,
    _parameter_definitions,
    _resolve_parameter_name,
)

__all__ = [
    "DIALECT",
    "apply_code",
    "code_payload",
    "complete",
    "diagnose",
    "module_catalog",
    "preview",
]

DIALECT = "anae-python/1"
MAX_SOURCE_CHARS = 64_000
MAX_AST_NODES = 6_000
MAX_GRAPH_NODES = 500
MAX_DEFINITIONS = 24
MAX_SAMPLES = 16
MAX_STEPS = 200_000
TIMEOUT_SECONDS = 2.0


def _json_equal(left: Any, right: Any) -> bool:
    return json.dumps(left, sort_keys=True, ensure_ascii=False) == \
        json.dumps(right, sort_keys=True, ensure_ascii=False)


def _short_names(module_id: str) -> List[str]:
    return [alias for alias, target in SHORT_NAMES.items() if target == module_id]


def _parameter_aliases(parameter_id: str) -> List[str]:
    return [alias for alias, target in PARAMETER_ALIASES.items()
            if target == parameter_id]


def module_catalog(project: Any) -> List[dict]:
    """Completion/module metadata for the current project catalog."""

    entries: List[dict] = []
    seen: set = set()
    definitions = list(project._base_catalog.definitions)
    for raw in project.subgraph_definitions:
        call = subgraph_call_definition(raw)
        if call:
            definitions.append(call)
    for definition in definitions:
        module_id = str(definition.get("id"))
        version = str(definition.get("version"))
        key = f"{module_id}@{version}"
        if key in seen:
            continue
        seen.add(key)
        short_names = _short_names(module_id)
        subgraph_alias = [module_id, f"subgraph.{module_id.split('.')[-1]}"]
        names = short_names or subgraph_alias
        parameters = []
        for parameter in definition.get("parameters") or []:
            if not isinstance(parameter, Mapping):
                continue
            parameter_id = str(parameter.get("id"))
            parameters.append({
                "id": parameter_id,
                "aliases": _parameter_aliases(parameter_id),
                "description": parameter.get("description"),
                "unit": parameter.get("unit"),
                "minimum": parameter.get("minimum"),
                "maximum": parameter.get("maximum"),
                "default": parameter.get("default"),
                "automatable": bool(parameter.get("automatable")),
            })
        inputs = [{"id": str(port.get("id")), "kind": port.get("kind")}
                  for port in definition.get("inputs") or [] if isinstance(port, Mapping)]
        outputs = [{"id": str(port.get("id")), "kind": port.get("kind")}
                   for port in definition.get("outputs") or [] if isinstance(port, Mapping)]
        entries.append({
            "id": module_id,
            "version": version,
            "key": key,
            "names": names,
            "description": definition.get("description"),
            "parameters": parameters,
            "inputs": inputs,
            "outputs": outputs,
        })
    entries.sort(key=lambda entry: (entry["id"], entry["version"]))
    return entries


def code_payload(project: Any, *, assets_dir: str = "assets") -> dict:
    """The generated code plus the metadata an editor needs."""

    return {
        "language": "python",
        "dialect": DIALECT,
        "source": project.to_code(assets_dir=assets_dir),
        "revision": project.revision.as_dict(),
        "modules": module_catalog(project),
    }


# ---------------------------------------------------------------------------
# diagnostics
# ---------------------------------------------------------------------------

def _diagnostic(severity: str, code: str, message: str, *,
                line: int = 1, column: int = 1,
                end_line: Optional[int] = None,
                end_column: Optional[int] = None,
                path: Optional[str] = None) -> dict:
    return {
        "severity": severity,
        "code": code,
        "message": message,
        "line": max(1, int(line or 1)),
        "column": max(1, int(column or 1)),
        "endLine": int(end_line if end_line is not None else (line or 1)),
        "endColumn": int(end_column if end_column is not None else (column or 1)),
        "path": path,
    }


def _syntax_diagnostic(error: SyntaxError) -> dict:
    return _diagnostic(
        "error", "INVALID_SCHEMA", f"syntax error: {error.msg}",
        line=error.lineno or 1, column=(error.offset or 1),
        end_line=error.end_lineno, end_column=error.end_offset)


def _restricted_issue(tree: ast.AST) -> Optional[dict]:
    """Locate the first obvious restricted-subset violation with a position."""

    forbidden_types = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef,
                       ast.Lambda, ast.While, ast.AsyncFor, ast.AsyncWith,
                       ast.Await, ast.Yield, ast.YieldFrom, ast.Try, ast.Raise,
                       ast.Global, ast.Nonlocal, ast.Delete, ast.Subscript)
    blocked_names = {"__builtins__", "__import__", "eval", "exec", "open",
                     "compile", "globals", "locals", "vars", "getattr",
                     "setattr", "delattr", "input", "breakpoint", "help",
                     "memoryview", "object", "type", "super"}

    for node in ast.walk(tree):
        if isinstance(node, forbidden_types):
            return _diagnostic(
                "error", "UNSUPPORTED_CAPABILITY",
                f"code view does not allow {type(node).__name__}",
                line=getattr(node, "lineno", 1),
                column=getattr(node, "col_offset", 0) + 1,
                end_line=getattr(node, "end_lineno", None),
                end_column=(getattr(node, "end_col_offset", 0) or 0) + 1)
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name != "anae":
                    return _diagnostic(
                        "error", "INVALID_SCHEMA",
                        f"code view only allows 'import anae'; got 'import {alias.name}'",
                        line=node.lineno, column=node.col_offset + 1)
        if isinstance(node, ast.ImportFrom):
            if node.module != "anae" or any(alias.name not in {"Project", "Catalog"}
                                            for alias in node.names):
                return _diagnostic(
                    "error", "INVALID_SCHEMA",
                    "code view only allows 'from anae import Project/Catalog'",
                    line=node.lineno, column=node.col_offset + 1)
        if isinstance(node, ast.Name) and (
                node.id.startswith("_") or node.id in blocked_names):
            return _diagnostic(
                "error", "INVALID_SCHEMA",
                f"code view does not allow the name {node.id!r}",
                line=node.lineno, column=node.col_offset + 1)
        if isinstance(node, ast.Attribute):
            if node.attr.startswith("_") or node.attr in blocked_names:
                return _diagnostic(
                    "error", "INVALID_SCHEMA",
                    f"code view does not allow attribute {node.attr!r}",
                    line=node.lineno, column=node.col_offset + 1)
            if node.attr in {"save", "export", "preview", "render", "analyze",
                             "close", "session", "sdk", "events", "undo",
                             "refresh", "read_document", "read_graph",
                             "native_library", "apply_operations",
                             "commit_operations", "save_code", "to_code"}:
                return _diagnostic(
                    "error", "UNSUPPORTED_CAPABILITY",
                    f"code view authoring subset does not allow .{node.attr}",
                    line=node.lineno, column=node.col_offset + 1)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            if node.func.id in blocked_names:
                return _diagnostic(
                    "error", "INVALID_SCHEMA",
                    f"code view does not allow calling {node.func.id!r}",
                    line=node.lineno, column=node.col_offset + 1)
    return None


def _literal_parameter_value(node: ast.AST) -> Tuple[bool, Any]:
    try:
        return True, ast.literal_eval(node)
    except (ValueError, SyntaxError):
        return False, None


def _static_graph_diagnostics(project: Any, tree: ast.AST) -> List[dict]:
    diagnostics: List[dict] = []
    seen_ids: Dict[str, ast.AST] = {}
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        function = node.func
        if not (isinstance(function, ast.Attribute) and function.attr == "add"):
            continue
        if function.value is None:
            continue
        module_name = None
        if node.args and isinstance(node.args[0], ast.Constant) and \
                isinstance(node.args[0].value, str):
            module_name = node.args[0].value
        else:
            continue
        try:
            entry = project.catalog.resolve(module_name)
            definition = entry.definition
        except UnknownModule as error:
            diagnostics.append(_diagnostic(
                "error", "UNKNOWN_MODULE", str(error),
                line=node.lineno, column=node.col_offset + 1))
            continue
        for keyword_node in node.keywords:
            if keyword_node.arg is None:
                continue
            if keyword_node.arg in {"id", "layer", "sample", "parameters"}:
                continue
            try:
                internal = _resolve_parameter_name(definition, keyword_node.arg)
            except UnknownParameter as error:
                diagnostics.append(_diagnostic(
                    "error", "UNKNOWN_MODULE" if False else "INVALID_GRAPH",
                    str(error), line=keyword_node.value.lineno,
                    column=keyword_node.value.col_offset + 1))
                continue
            literal, value = _literal_parameter_value(keyword_node.value)
            if not literal:
                continue
            try:
                _coerce_parameter(definition, internal, value)
            except (InvalidGraph, AneError) as error:
                diagnostics.append(_diagnostic(
                    "error", getattr(error, "code", "INVALID_GRAPH"),
                    getattr(error, "message", str(error)),
                    line=keyword_node.value.lineno,
                    column=keyword_node.value.col_offset + 1))
        for keyword_node in node.keywords:
            if keyword_node.arg == "id" and isinstance(keyword_node.value, ast.Constant) \
                    and isinstance(keyword_node.value.value, str):
                identifier = keyword_node.value.value
                if identifier in seen_ids:
                    diagnostics.append(_diagnostic(
                        "error", "INVALID_GRAPH",
                        f"duplicate node id {identifier!r}",
                        line=keyword_node.value.lineno,
                        column=keyword_node.value.col_offset + 1))
                else:
                    seen_ids[identifier] = keyword_node.value
    return diagnostics


def diagnose(project: Any, source: str) -> dict:
    """Static diagnostics for the editor (syntax + restricted subset + graph calls)."""

    if not isinstance(source, str) or not source.strip():
        return {"valid": False, "dialect": DIALECT, "sourceLength": 0,
                "diagnostics": [_diagnostic(
                    "error", "INVALID_SCHEMA", "the code source must not be empty")]}
    if len(source) > MAX_SOURCE_CHARS:
        return {"valid": False, "dialect": DIALECT, "sourceLength": len(source),
                "diagnostics": [_diagnostic(
                    "error", "INVALID_SCHEMA",
                    f"the code source exceeds {MAX_SOURCE_CHARS} characters")]}
    try:
        tree = ast.parse(source, filename="<anae-code>")
    except SyntaxError as error:
        return {"valid": False, "dialect": DIALECT, "sourceLength": len(source),
                "diagnostics": [_syntax_diagnostic(error)]}
    if sum(1 for _ in ast.walk(tree)) > MAX_AST_NODES:
        return {"valid": False, "dialect": DIALECT, "sourceLength": len(source),
                "diagnostics": [_diagnostic(
                    "error", "INVALID_SCHEMA",
                    "the code source is too complex for the editor backend")]}
    diagnostics: List[dict] = []
    try:
        validate_code(source)
    except AneError as error:
        issue = _restricted_issue(tree)
        if issue is not None:
            diagnostics.append(issue)
        else:
            diagnostics.append(_diagnostic(
                "error", getattr(error, "code", "INVALID_SCHEMA"),
                getattr(error, "message", str(error)) or str(error)))
        return {"valid": False, "dialect": DIALECT,
                "sourceLength": len(source), "diagnostics": diagnostics}
    diagnostics.extend(_static_graph_diagnostics(project, tree))
    return {
        "valid": not any(item["severity"] == "error" for item in diagnostics),
        "dialect": DIALECT,
        "sourceLength": len(source),
        "diagnostics": diagnostics,
    }


# ---------------------------------------------------------------------------
# completion
# ---------------------------------------------------------------------------

_PROJECT_METHODS = [
    ("edit", "project.edit(*, expected_revision=None) -> Graph",
     "打开一次原子编辑事务"),
    ("subgraph", "project.subgraph(name, *, id=None, version='0.1.0', description=None) -> Subgraph",
     "定义子图"),
    ("add_sample", "project.add_sample(source, *, name=None) -> Sample",
     "导入内嵌采样"),
    ("set_metadata", "project.set_metadata(*, layout=None, node_names=None)",
     "设置画布布局/节点名称"),
    ("save", "project.save(path=None) -> SaveInfo", "保存工程"),
    ("render", "project.render(duration, *, sample_rate=48000, ...) -> Audio",
     "离线渲染"),
    ("export", "project.export(path, duration=...) -> SaveInfo", "渲染并导出 WAV"),
    ("undo", "project.undo() -> Revision", "撤销一步"),
]
_GRAPH_METHODS = [
    ("add", "graph.add(module, *, id=None, layer=None, sample=None, **parameters) -> Node",
     "添加节点"),
    ("connect", "graph.connect(source, target, *, source_port=None, target_port=None, id=None)",
     "连接节点/端口"),
    ("output", "graph.output(node_or_port)", "设置工程输出"),
    ("set_parameter", "graph.set_parameter(node, parameter, value)", "修改参数"),
    ("trigger", "graph.trigger(node_or_port, time_seconds, *, id=None)", "添加时间线触发器"),
    ("add_layer", "graph.add_layer(name, *, id=None, locked=False) -> Layer", "添加图层"),
    ("remove", "graph.remove(node_connection_or_id)", "删除节点/连接"),
]
_NODE_METHODS = [
    ("set_parameter", "node.set_parameter(parameter, value)", "修改这个节点的参数"),
    ("envelope", "node.envelope(parameter, [(time, value), ...])", "设置参数包络"),
    ("params", "node.params.<parameter> = value", "参数代理"),
]
_SNIPPETS = [
    ("project = anae.Project()", "创建工程"),
    ("with project.edit() as graph:", "开始编辑事务"),
    ("graph.add(", "添加节点"),
    ("graph.connect(", "连接节点"),
    ("graph.output(", "设置输出"),
    ("graph.add_layer(", "添加图层"),
    ("node.envelope(", "参数包络"),
]

_IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]*$")


def _item(label: str, kind: str, *, detail: str = "", documentation: str = "",
          insert_text: Optional[str] = None, sort: Optional[str] = None) -> dict:
    return {
        "label": label,
        "kind": kind,
        "detail": detail,
        "documentation": documentation,
        "insertText": label if insert_text is None else insert_text,
        "sortText": sort or label,
    }


def _module_items(project: Any, prefix: str, start: int, end: int) -> dict:
    items = []
    lowered = prefix.lower()
    for entry in module_catalog(project):
        labels = list(entry["names"]) + [entry["id"]]
        for label in labels:
            if lowered and not label.lower().startswith(lowered) and \
                    lowered not in label.lower():
                continue
            items.append(_item(
                label, "module", detail=f"{entry['id']}@{entry['version']}",
                documentation=entry.get("description") or "",
                insert_text=label, sort="0" + label))
    return {"context": {"kind": "module", "token": prefix},
            "replaceStart": start, "replaceEnd": end, "items": items}


def _definition_for(project: Any, module_name: str) -> Optional[Mapping[str, Any]]:
    try:
        return project.catalog.resolve(module_name).definition
    except AneError:
        return None


def _node_bindings(source: str) -> Dict[str, Mapping[str, Any]]:
    bindings: Dict[str, Mapping[str, Any]] = {}
    try:
        tree = ast.parse(source)
    except SyntaxError:
        tree = None
    if tree is not None:
        for node in ast.walk(tree):
            if not isinstance(node, ast.Assign) or len(node.targets) != 1:
                continue
            target = node.targets[0]
            value = node.value
            if not (isinstance(target, ast.Name) and isinstance(value, ast.Call)
                    and isinstance(value.func, ast.Attribute)
                    and value.func.attr == "add" and value.args
                    and isinstance(value.args[0], ast.Constant)
                    and isinstance(value.args[0].value, str)):
                continue
            bindings[target.id] = {"module": value.args[0].value}
        return bindings
    for match in re.finditer(
            r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:graph|subgraph)\.add\(\s*"
            r"[\"']([^\"']+)[\"']", source, re.MULTILINE):
        bindings[match.group(1)] = {"module": match.group(2)}
    return bindings


def _node_items(project: Any, bindings: Mapping[str, Mapping[str, Any]],
                variable: str, token: str, start: int, end: int,
                params_only: bool = False) -> dict:
    items: List[dict] = []
    binding = bindings.get(variable)
    definition = _definition_for(project, binding["module"]) if binding else None
    lowered = token.lower()
    if definition is not None:
        for parameter in definition.get("parameters") or []:
            if not isinstance(parameter, Mapping):
                continue
            identifier = str(parameter.get("id"))
            if lowered and not identifier.lower().startswith(lowered):
                continue
            aliases = _parameter_aliases(identifier)
            items.append(_item(
                identifier, "field",
                detail=f"{parameter.get('description') or identifier} "
                       f"(default {parameter.get('default')}, "
                       f"{parameter.get('minimum')}..{parameter.get('maximum')} {parameter.get('unit')})",
                documentation="parameter alias: " + ", ".join(aliases) if aliases else "",
                sort="1" + identifier))
        if not params_only:
            for port in definition.get("inputs") or []:
                if isinstance(port, Mapping):
                    identifier = str(port.get("id"))
                    if not lowered or identifier.lower().startswith(lowered):
                        items.append(_item(identifier, "field",
                                           detail=f"input port ({port.get('kind')})",
                                           sort="2" + identifier))
            for port in definition.get("outputs") or []:
                if isinstance(port, Mapping):
                    identifier = str(port.get("id"))
                    if not lowered or identifier.lower().startswith(lowered):
                        items.append(_item(identifier, "field",
                                           detail=f"output port ({port.get('kind')})",
                                           sort="2" + identifier))
            for label, detail, documentation in _NODE_METHODS:
                if not lowered or label.lower().startswith(lowered):
                    items.append(_item(label, "method", detail=detail,
                                       documentation=documentation,
                                       sort="3" + label))
    return {"context": {"kind": "node", "token": token, "variable": variable},
            "replaceStart": start, "replaceEnd": end, "items": items}


def complete(project: Any, source: str, offset: int) -> dict:
    """Context-aware completions. Offsets are Python string offsets (code points)."""

    if not isinstance(source, str):
        raise InvalidSchema("completion needs a source string")
    if isinstance(offset, bool) or not isinstance(offset, int):
        raise InvalidSchema("completion offset must be an integer")
    offset = max(0, min(int(offset), len(source)))
    prefix = source[:offset]

    # 1) inside a graph.add("...") / subgraph.add("...") string
    quote = None
    quote_start = -1
    for index in range(offset - 1, -1, -1):
        character = source[index]
        if character == "\n":
            break
        if character in {"'", '"'}:
            quote = character
            quote_start = index
            break
    if quote is not None:
        before = source[:quote_start]
        if re.search(r"(?:graph|subgraph)\.add\(\s*$", before):
            return _module_items(project, source[quote_start + 1:offset],
                                 quote_start + 1, offset)

    # 2) attribute chain context: project., graph., node., node.params.
    match = re.search(
        r"([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\.([A-Za-z0-9_]*)$",
        prefix)
    bindings = _node_bindings(source)
    if match is not None:
        chain, token = match.group(1), match.group(2)
        start = offset - len(token)
        lowered = token.lower()
        if chain == "anae":
            items = [_item(label, "module" if label == "Project" else "function",
                           detail=label, sort="0" + label)
                     for label in ("Project", "Catalog", "default_catalog",
                                   "open", "from_code")]
            return {"context": {"kind": "anae", "token": token},
                    "replaceStart": start, "replaceEnd": offset,
                    "items": [item for item in items
                              if not lowered or item["label"].lower().startswith(lowered)]}
        if chain == "project":
            items = [_item(label, "method", detail=detail,
                           documentation=documentation, sort="0" + label)
                     for label, detail, documentation in _PROJECT_METHODS]
            return {"context": {"kind": "project", "token": token},
                    "replaceStart": start, "replaceEnd": offset,
                    "items": [item for item in items
                              if not lowered or item["label"].lower().startswith(lowered)]}
        if chain.endswith(".params") and len(chain) > 7:
            return _node_items(project, bindings, chain[:-7], token, start,
                               offset, params_only=True)
        if chain in bindings:
            return _node_items(project, bindings, chain, token, start, offset)
        if chain in {"graph", "subgraph"}:
            items = [_item(label, "method", detail=detail,
                           documentation=documentation, sort="0" + label)
                     for label, detail, documentation in _GRAPH_METHODS]
            return {"context": {"kind": "graph", "token": token},
                    "replaceStart": start, "replaceEnd": offset,
                    "items": [item for item in items
                              if not lowered or item["label"].lower().startswith(lowered)]}

    # 3) call arguments: graph.connect( / output( / trigger(
    call_match = re.search(
        r"(?:graph|subgraph)\.(connect|output|trigger)\(([^)]*)$", prefix)
    if call_match is not None:
        method = call_match.group(1)
        arguments = call_match.group(2)
        current = arguments.split(",")[-1]
        token_match = _IDENTIFIER.search(current)
        token = token_match.group(0) if token_match else ""
        start = offset - len(token)
        values = list(bindings)
        if method == "output":
            values = values + ["None"]
        items = [_item(name, "variable",
                       detail=f"node from {bindings[name]['module']}"
                       if name in bindings else "value",
                       sort="0" + name)
                 for name in values
                 if not token or name.lower().startswith(token.lower())]
        return {"context": {"kind": method, "token": token},
                "replaceStart": start, "replaceEnd": offset, "items": items}

    # 4) generic identifier: variables, snippets and keywords
    token_match = _IDENTIFIER.search(prefix)
    token = token_match.group(0) if token_match else ""
    start = offset - len(token)
    lowered = token.lower()
    items = [_item(name, "variable", detail=f"node from {info['module']}",
                   sort="0" + name) for name, info in bindings.items()]
    items += [_item(text, "snippet", detail=description,
                    documentation=description, sort="1" + text)
              for text, description in _SNIPPETS]
    items += [_item(keyword, "keyword", sort="2" + keyword)
              for keyword in ("for", "in", "range", "import", "with")]
    return {"context": {"kind": "statement", "token": token},
            "replaceStart": start, "replaceEnd": offset,
            "items": [item for item in items
                      if not lowered or item["label"].lower().startswith(lowered)]}


# ---------------------------------------------------------------------------
# preview / apply
# ---------------------------------------------------------------------------

def _execution_error_diagnostics(error: BaseException) -> List[dict]:
    if isinstance(error, AneError):
        return [_diagnostic("error", getattr(error, "code", "INTERNAL"),
                            getattr(error, "message", str(error)) or str(error))]
    if isinstance(error, SyntaxError):
        return [_syntax_diagnostic(error)]
    message = f"{type(error).__name__}: {error}"
    if "step limit" in message or "time limit" in message:
        return [_diagnostic("error", "CANCELLED",
                            "代码执行超出编辑器限制（循环/节点过多）")]
    return [_diagnostic("error", "INTERNAL", message)]


def _checked_source(source: str) -> Tuple[Optional[ast.AST], Optional[dict]]:
    if not isinstance(source, str) or not source.strip():
        return None, {"valid": False, "dialect": DIALECT, "sourceLength": 0,
                      "diagnostics": [_diagnostic(
                          "error", "INVALID_SCHEMA", "the code source must not be empty")]}
    if len(source) > MAX_SOURCE_CHARS:
        return None, {"valid": False, "dialect": DIALECT, "sourceLength": len(source),
                      "diagnostics": [_diagnostic(
                          "error", "INVALID_SCHEMA",
                          f"the code source exceeds {MAX_SOURCE_CHARS} characters")]}
    try:
        tree = ast.parse(source, filename="<anae-code>")
    except SyntaxError as error:
        return None, {"valid": False, "dialect": DIALECT,
                      "sourceLength": len(source),
                      "diagnostics": [_syntax_diagnostic(error)]}
    if sum(1 for _ in ast.walk(tree)) > MAX_AST_NODES:
        return None, {"valid": False, "dialect": DIALECT,
                      "sourceLength": len(source),
                      "diagnostics": [_diagnostic(
                          "error", "INVALID_SCHEMA",
                          "the code source is too complex for the editor backend")]}
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) \
                and node.func.id == "range" and node.args:
            literal, value = _literal_parameter_value(node.args[0])
            if literal and isinstance(value, int) and value > 1000:
                return None, {"valid": False, "dialect": DIALECT,
                              "sourceLength": len(source),
                              "diagnostics": [_diagnostic(
                                  "error", "CANCELLED",
                                  "the editor backend limits range() loops to 1000 iterations",
                                  line=node.lineno, column=node.col_offset + 1)]}
    try:
        validate_code(source)
    except AneError as error:
        issue = _restricted_issue(tree)
        return None, {"valid": False, "dialect": DIALECT,
                      "sourceLength": len(source),
                      "diagnostics": [issue] if issue is not None
                      else _execution_error_diagnostics(error)}
    return tree, None


def _sample_reference_paths(project: Any, tree: ast.AST) -> None:
    """Only current-project extracted sample paths may be referenced."""

    document = project.session.read_document()
    entries = asset_files(document)
    allowed = {f"assets/{entry['filename']}" for entry in entries}
    for node in ast.walk(tree):
        if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                and node.func.attr == "add_sample"):
            continue
        if not node.args or not isinstance(node.args[0], ast.Constant) \
                or not isinstance(node.args[0].value, str):
            raise UnsupportedCapability(
                "the editor backend only supports sample references by generated asset path")
        reference = node.args[0].value.replace("\\", "/")
        while reference.startswith("./"):
            reference = reference[2:]
        if reference not in allowed:
            raise UnsupportedCapability(
                "the editor backend cannot read arbitrary files; keep the generated assets/<name>.wav reference",
                path=None)


def _materialize_assets(project: Any, directory: Path) -> None:
    assets_dir = directory / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)
    for entry in asset_files(project.session.read_document()):
        (assets_dir / entry["filename"]).write_bytes(entry["payload"])


def preview(project: Any, source: str, *,
            max_steps: int = MAX_STEPS,
            timeout_seconds: float = TIMEOUT_SECONDS) -> dict:
    """Execute a candidate script in a scratch project (Python -> visual nodes)."""

    tree, failure = _checked_source(source)
    if failure is not None:
        return failure
    try:
        _sample_reference_paths(project, tree)  # type: ignore[arg-type]
    except UnsupportedCapability as error:
        return {"valid": False, "dialect": DIALECT,
                "sourceLength": len(source),
                "elapsedMilliseconds": 0,
                "diagnostics": _execution_error_diagnostics(error)}
    started = time.monotonic()
    directory = Path(tempfile.mkdtemp(prefix="anae-editor-"))
    try:
        _materialize_assets(project, directory)
        scratch = from_code(source, base_dir=directory, max_steps=max_steps,
                            timeout_seconds=timeout_seconds)
    except BaseException as error:  # noqa: BLE001 - editor envelope
        return {"valid": False, "dialect": DIALECT,
                "sourceLength": len(source),
                "elapsedMilliseconds": int((time.monotonic() - started) * 1000),
                "diagnostics": _execution_error_diagnostics(error)}
    finally:
        shutil.rmtree(directory, ignore_errors=True)
    try:
        document = scratch.session.read_document()
        graph = document.get("graph") or {}
        definitions = document.get("subgraphDefinitions") or []
        assets = document.get("assets") or []
        bindings = document.get("sampleBindings") or {}
        if len(graph.get("nodes") or []) > MAX_GRAPH_NODES:
            return {"valid": False, "dialect": DIALECT,
                    "sourceLength": len(source),
                    "diagnostics": [_diagnostic(
                        "error", "CANCELLED",
                        f"the generated graph exceeds {MAX_GRAPH_NODES} nodes")]}
        if len(definitions) > MAX_DEFINITIONS:
            return {"valid": False, "dialect": DIALECT,
                    "sourceLength": len(source),
                    "diagnostics": [_diagnostic(
                        "error", "CANCELLED",
                        f"the generated document exceeds {MAX_DEFINITIONS} definitions")]}
        if len(assets) > MAX_SAMPLES:
            return {"valid": False, "dialect": DIALECT,
                    "sourceLength": len(source),
                    "diagnostics": [_diagnostic(
                        "error", "CANCELLED",
                        f"the generated document exceeds {MAX_SAMPLES} samples")]}
        samples = []
        for asset in assets:
            if not isinstance(asset, Mapping):
                continue
            sample_id = str(asset.get("assetId"))
            binding = next((item for item in bindings.values()
                            if isinstance(item, Mapping)
                            and item.get("assetId") == sample_id), None)
            samples.append({
                "assetId": sample_id,
                "name": asset.get("name"),
                "mimeType": asset.get("mimeType"),
                "sampleRate": (binding or {}).get("sampleRate"),
                "durationSeconds": (binding or {}).get("durationSeconds"),
                "channels": (binding or {}).get("channels"),
            })
        return {
            "valid": True,
            "dialect": DIALECT,
            "sourceLength": len(source),
            "elapsedMilliseconds": int((time.monotonic() - started) * 1000),
            "diagnostics": [],
            "revision": project.revision.as_dict(),
            "graphId": graph.get("graphId"),
            "seed": graph.get("seed"),
            "graph": graph,
            "definitions": definitions,
            "samples": samples,
            "sampleBindings": bindings,
            "layout": document.get("layout") or {},
            "nodeNames": document.get("nodeNames") or {},
            "stats": {
                "nodes": len(graph.get("nodes") or []),
                "connections": len(graph.get("connections") or []),
                "definitions": len(definitions),
                "samples": len(samples),
                "layers": len(graph.get("layers") or []),
            },
        }
    finally:
        scratch.close()


def _compare_document_sections(project: Any, target: Mapping[str, Any]) -> None:
    current = project.session.read_document()
    sections = (
        ("subgraphDefinitions", "subgraph definitions"),
        ("sampleBindings", "sample bindings"),
        ("layout", "layout metadata"),
        ("nodeNames", "node names"),
    )
    for key, label in sections:
        if not _json_equal(current.get(key) or {}, target.get(key) or {}):
            raise UnsupportedCapability(
                f"代码编辑器 P0 只支持修改图；检测到 {label} 变化，请先在可视化侧调整"
                "（子图/采样/布局的代码应用将在后续接口提供）")


def _diff_graph(current: Mapping[str, Any], target: Mapping[str, Any]) -> List[dict]:
    operations: List[dict] = []
    current_layers = {str(item.get("id")): item for item in current.get("layers") or []}
    target_layers = {str(item.get("id")): item for item in target.get("layers") or []}
    for layer_id, layer in target_layers.items():
        existing = current_layers.get(layer_id)
        if existing is None:
            operations.append({"type": "layer.add", "layer": {
                "id": layer_id, "name": layer.get("name"),
                "locked": bool(layer.get("locked"))}})
        elif (existing.get("name") != layer.get("name")
              or bool(existing.get("locked")) != bool(layer.get("locked"))):
            raise UnsupportedCapability(
                "代码编辑器 P0 不支持重命名/锁定图层；请先在可视化侧调整")
    for layer_id in current_layers:
        if layer_id not in target_layers:
            raise UnsupportedCapability(
                "代码编辑器 P0 不支持删除图层；请先在可视化侧调整")

    current_nodes = {str(item.get("id")): item for item in current.get("nodes") or []}
    target_nodes = {str(item.get("id")): item for item in target.get("nodes") or []}
    removed_nodes = [node_id for node_id in current_nodes if node_id not in target_nodes]
    added_nodes = [node_id for node_id in target_nodes if node_id not in current_nodes]
    changed_nodes: List[str] = []
    for node_id in current_nodes.keys() & target_nodes.keys():
        before, after = current_nodes[node_id], target_nodes[node_id]
        if bool(before.get("locked")) or bool(after.get("locked")):
            raise UnsupportedCapability("代码编辑器 P0 不支持锁定节点")
        if (before.get("moduleId") != after.get("moduleId")
                or before.get("moduleVersion") != after.get("moduleVersion")
                or str(before.get("layerId")) != str(after.get("layerId"))):
            changed_nodes.append(node_id)

    current_connections = {str(item.get("id")): item
                           for item in current.get("connections") or []}
    target_connections = {str(item.get("id")): item
                          for item in target.get("connections") or []}
    for connection_id, connection in current_connections.items():
        after = target_connections.get(connection_id)
        endpoints_before = (connection.get("from"), connection.get("to"))
        endpoints_after = ((after or {}).get("from"), (after or {}).get("to"))
        if after is None or endpoints_before != endpoints_after:
            operations.append({"type": "connection.remove",
                               "connectionId": connection_id})
    for node_id in removed_nodes + changed_nodes:
        operations.append({"type": "node.remove", "nodeId": node_id})
    for node_id in added_nodes + changed_nodes:
        node = target_nodes[node_id]
        operations.append({"type": "node.add", "node": {
            "id": node_id,
            "moduleId": node.get("moduleId"),
            "moduleVersion": node.get("moduleVersion"),
            "layerId": node.get("layerId"),
            "parameters": copy.deepcopy(node.get("parameters") or {}),
        }})
        for parameter_id, points in (node.get("envelopes") or {}).items():
            operations.append({"type": "envelope.set", "nodeId": node_id,
                               "parameterId": parameter_id,
                               "points": copy.deepcopy(points)})
    for node_id in current_nodes.keys() & target_nodes.keys():
        if node_id in changed_nodes:
            continue
        before, after = current_nodes[node_id], target_nodes[node_id]
        before_parameters = before.get("parameters") or {}
        after_parameters = after.get("parameters") or {}
        for parameter_id in after_parameters:
            if before_parameters.get(parameter_id) != after_parameters.get(parameter_id):
                operations.append({"type": "parameter.set", "nodeId": node_id,
                                   "parameterId": parameter_id,
                                   "value": after_parameters[parameter_id]})
        for parameter_id in before_parameters:
            if parameter_id not in after_parameters:
                raise UnsupportedCapability(
                    f"节点 {node_id} 的参数 {parameter_id} 无法从代码中删除；请改用默认值")
        before_envelopes = before.get("envelopes") or {}
        after_envelopes = after.get("envelopes") or {}
        for parameter_id, points in after_envelopes.items():
            if not _json_equal(before_envelopes.get(parameter_id), points):
                operations.append({"type": "envelope.set", "nodeId": node_id,
                                   "parameterId": parameter_id,
                                   "points": copy.deepcopy(points)})
        for parameter_id in before_envelopes:
            if parameter_id not in after_envelopes:
                operations.append({"type": "envelope.set", "nodeId": node_id,
                                   "parameterId": parameter_id,
                                   "points": None})

    for connection_id, connection in target_connections.items():
        before = current_connections.get(connection_id)
        if before is None or (before.get("from"), before.get("to")) != \
                (connection.get("from"), connection.get("to")):
            operations.append({"type": "connection.add", "connection": {
                "id": connection_id,
                "from": copy.deepcopy(connection.get("from")),
                "to": copy.deepcopy(connection.get("to")),
            }})
    if not _json_equal(current.get("output"), target.get("output")):
        operations.append({"type": "output.set",
                           "output": copy.deepcopy(target.get("output"))})
    current_timeline = {str(item.get("id")): item
                        for item in current.get("timeline") or []}
    target_timeline = {str(item.get("id")): item
                       for item in target.get("timeline") or []}
    for event_id, event in current_timeline.items():
        if event_id not in target_timeline or \
                not _json_equal(event, target_timeline[event_id]):
            operations.append({"type": "timeline.remove", "eventId": event_id})
    for event_id, event in target_timeline.items():
        if event_id not in current_timeline or \
                not _json_equal(event, current_timeline[event_id]):
            operations.append({"type": "timeline.add",
                               "event": copy.deepcopy(event)})
    return operations


def apply_code(project: Any, source: str, *,
               expected_revision: Optional[int] = None,
               command_id: Optional[str] = None) -> dict:
    """Apply a code candidate to the current project as one atomic graph command."""

    preview_payload = preview(project, source)
    if not preview_payload.get("valid"):
        diagnostics = preview_payload.get("diagnostics") or []
        message = diagnostics[0]["message"] if diagnostics else "invalid code"
        raise InvalidSchema(message)
    target = preview_payload
    current_document = project.session.read_document()
    current_graph = current_document.get("graph") or {}
    target_graph = target.get("graph") or {}
    if current_graph.get("graphId") != target_graph.get("graphId"):
        raise UnsupportedCapability(
            "代码编辑器不能修改 graphId；请在工程内保持当前 graphId")
    if current_graph.get("seed") != target_graph.get("seed"):
        raise UnsupportedCapability("代码编辑器 P0 不支持修改工程 seed")
    current_samples = [
        {"assetId": asset.get("assetId"), "name": asset.get("name")}
        for asset in current_document.get("assets") or []
        if isinstance(asset, Mapping)
    ]
    target_samples = [
        {"assetId": sample.get("assetId"), "name": sample.get("name")}
        for sample in target.get("samples") or []
        if isinstance(sample, Mapping)
    ]
    if not _json_equal(current_samples, target_samples):
        raise UnsupportedCapability(
            "代码编辑器 P0 不支持增加/删除/替换内嵌采样；请先在可视化侧调整")
    _compare_document_sections(project, {
        "subgraphDefinitions": target.get("definitions") or [],
        "sampleBindings": target.get("sampleBindings") or {},
        "layout": target.get("layout") or {},
        "nodeNames": target.get("nodeNames") or {},
    })
    operations = _diff_graph(current_graph, target_graph)
    if not operations:
        return {
            "revision": project.revision.as_dict(),
            "graph": current_graph,
            "receipt": None,
            "applied": {"operations": 0},
            "sourceRevision": project.revision.as_dict(),
        }
    if len(operations) > 2000:
        raise Cancelled("the generated edit exceeds the editor operation limit")
    source_revision = project.revision.as_dict()
    identifier = command_id or ("code-apply-" + hashlib.sha1(
        source.encode("utf-8")).hexdigest()[:16])
    result = project._session.apply_operations(
        operations, command_id=identifier, expected_revision=expected_revision)
    value = raise_for_result(result)
    project._load_document_state()
    return {
        "revision": project.revision.as_dict(),
        "graph": value,
        "receipt": getattr(project._session, "last_commit", lambda: None)(),
        "applied": {"operations": len(operations)},
        "sourceRevision": source_revision,
    }
