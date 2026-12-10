"""Subgraph definition builder for the script facade (M2.5-13).

A subgraph is a real, persisted SoundGraph definition (L1 data) built with the
same node/port/parameter handles as a normal graph::

    tone = project.subgraph("tone")
    with tone.edit() as sub:
        osc = sub.add("sine")
        amp = sub.add("gain")
        sub.connect(osc, amp)
        sub.output(amp)
        sub.expose(osc, "frequency", name="pitchHz", minimum=40,
                   maximum=2000, default=440)

    with project.edit() as graph:
        call = graph.add(tone, pitchHz=330)
        graph.output(call)

The definition is committed as one ``definition.put`` document transaction and
the project catalog immediately learns the call shape; call nodes then commit
through the ordinary atomic graph command. The builder uses the accepted Core
normalizer/validator instead of duplicating definition rules.
"""

from __future__ import annotations

import copy
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

from anae_core.subgraph import subgraph_call_definition

from .errors import AneDeveloperError, UnsupportedCapability
from .graph import Graph, Node, PortRef, _port_kind, _resolve_port
from .models import Revision

__all__ = ["Subgraph", "SubgraphEdit"]

_PORT_KINDS = {"audio", "control", "event"}


def _node_ref(graph: Graph, value: Any) -> tuple:
    if isinstance(value, tuple) and len(value) == 2:
        node, port = value
    else:
        node, port = value, None
    if isinstance(node, PortRef):
        if port is not None:
            raise AneDeveloperError("pass the port inside the PortRef or the tuple")
        return node.node, node.port_id
    if not isinstance(node, Node):
        raise AneDeveloperError("targets expect Node handles, port refs or (node, port) pairs")
    if node.graph is not graph:
        raise AneDeveloperError(f"node {node.id!r} does not belong to this subgraph edit")
    return node, port


def _target_dict(node: Node, port_id: str, kind: Optional[str] = None) -> dict:
    target = {"nodeId": node.id, "parameterId": port_id}
    if kind and kind != "parameter":
        target["kind"] = kind
    return target


def _parameter_metadata(definition: Mapping[str, Any], parameter_id: str) -> Dict[str, Any]:
    for parameter in definition.get("parameters") or []:
        if isinstance(parameter, Mapping) and parameter.get("id") == parameter_id:
            return dict(parameter)
    return {}


class SubgraphGraph(Graph):
    """Graph builder for one definition (nodes use the local layer)."""

    def __init__(self, project: Any, *, command_id: str, subgraph: "Subgraph") -> None:
        super().__init__(project, command_id=command_id,
                         mode="subgraph", fixed_layer="local")
        self._subgraph = subgraph
        self._definition_inputs: List[dict] = []
        self._definition_outputs: List[dict] = []
        self._definition_parameters: List[dict] = []

    # -- inherited editing with subgraph-only constraints -------------------
    def add(self, module: Any, /, *, id: Optional[str] = None,
            layer: Any = None, sample: Any = None,
            parameters: Optional[Mapping[str, Any]] = None,
            **parameter_values: Any) -> Node:
        if sample is not None:
            raise UnsupportedCapability(
                "internal sample slots need definition schemaVersion 0.3.0 and "
                "are not part of the B0 builder; use a top-level sample instead")
        if layer is not None:
            raise AneDeveloperError("subgraph nodes always use the local layer")
        return super().add(module, id=id, parameters=parameters,
                           **parameter_values)

    def output(self, target: Optional[Node | PortRef] = None, *,
               port_id: str = "audioOut", kind: str = "audio",
               source: Any = None) -> None:
        """Expose one definition output (defaults to the last audio port)."""

        self._require_editable()
        if source is not None and target is not None:
            raise AneDeveloperError("pass output target or source=, not both")
        value = source if source is not None else target
        if value is None:
            raise AneDeveloperError("output() needs a node or port")
        if kind not in _PORT_KINDS:
            raise AneDeveloperError(f"invalid output kind {kind!r}")
        node, port = _node_ref(self, value)
        port = port or self._default_output_port(node, kind)
        self._definition_outputs.append({
            "id": str(port_id), "kind": kind,
            "source": {"nodeId": node.id, "portId": port},
        })

    def input(self, port_id: str, *, kind: str = "audio",
              targets: Any = None, required: Optional[bool] = None,
              channels: Optional[int] = None) -> None:
        """Expose one definition input mapped to internal node input ports."""

        self._require_editable()
        if kind not in _PORT_KINDS:
            raise AneDeveloperError(f"invalid input kind {kind!r}")
        if not targets:
            raise AneDeveloperError("input() needs at least one target")
        if isinstance(targets, (Node, PortRef, tuple)):
            targets = [targets]
        entries = []
        for item in targets:
            node, port = _node_ref(self, item)
            port = port or self._default_input_port(node, kind)
            entries.append({"nodeId": node.id, "portId": port})
        port: dict = {"id": str(port_id), "kind": kind, "targets": entries}
        if required is not None:
            port["required"] = bool(required)
        if channels is not None:
            port["channels"] = int(channels)
        self._definition_inputs.append(port)

    def expose(self, target: Any, parameter: Optional[str] = None, *,
               name: Optional[str] = None, targets: Any = None,
               description: Optional[str] = None, unit: Optional[str] = None,
               minimum: Optional[float] = None,
               maximum: Optional[float] = None,
               default: Optional[float] = None,
               automatable: Optional[bool] = None,
               target_kind: Optional[str] = None) -> str:
        """Declare one public subgraph parameter mapped to internal targets.

        Simple form: ``expose(node, "frequency", name="pitchHz", ...)``.
        Explicit form: ``expose("pitchHz", targets=[(node, "frequency"),
        (other, "gain", "envelope-start")], ...)``.
        """

        self._require_editable()
        explicit_targets = targets is not None
        if not explicit_targets:
            if parameter is None:
                raise AneDeveloperError("expose() needs a parameter or explicit targets")
            targets = [(target, parameter, target_kind or "parameter")]
            public_name = name if name is not None else parameter
        else:
            if name is not None:
                public_name = name
            elif parameter is not None:
                public_name = parameter
            else:
                public_name = target
            if not isinstance(public_name, str):
                raise AneDeveloperError(
                    "expose() explicit form needs the public parameter name as "
                    "the first argument or name=")
        parameter_name = str(public_name)
        if not parameter_name or not parameter_name.isidentifier():
            raise AneDeveloperError(f"invalid public parameter name {parameter_name!r}")
        if not isinstance(targets, (list, tuple)):
            targets = [targets]
        public_targets: List[dict] = []
        metadata: Dict[str, Any] = {}
        for item in targets:
            kind = "parameter"
            if isinstance(item, tuple):
                if len(item) == 3:
                    item, kind = item[0:2], item[2]
                elif len(item) == 2:
                    item = item
                else:
                    raise AneDeveloperError("target tuples are (node, parameter[, kind])")
            if isinstance(item, tuple) and len(item) == 2:
                node, internal = item
            elif isinstance(item, Mapping):
                node = item.get("node")
                internal = item.get("parameter")
                kind = str(item.get("kind", kind))
            else:
                raise AneDeveloperError("targets expect (node, parameter[, kind])")
            node, _ = _node_ref(self, node)
            internal = str(internal)
            if not metadata:
                metadata = _parameter_metadata(node.definition, internal)
            public_targets.append(_target_dict(node, internal, kind))
        effective_description = description or metadata.get("description") or parameter_name
        effective_unit = unit or metadata.get("unit") or "unitless"
        effective_minimum = minimum
        if effective_minimum is None:
            effective_minimum = metadata.get("minimum")
        effective_maximum = maximum
        if effective_maximum is None:
            effective_maximum = metadata.get("maximum")
        effective_default = default
        if effective_default is None:
            effective_default = metadata.get("default")
        if effective_default is None:
            first = targets[0]
            node = first[0] if isinstance(first, (tuple, list)) else first
            node, _ = _node_ref(self, node)
            internal = first[1] if isinstance(first, (tuple, list)) and len(first) > 1 else parameter
            effective_default = node.parameters.get(str(internal), 0.0)
        entry = {
            "id": parameter_name,
            "description": str(effective_description),
            "unit": str(effective_unit),
            "minimum": effective_minimum,
            "maximum": effective_maximum,
            "default": effective_default,
            "automatable": bool(automatable if automatable is not None
                                else metadata.get("automatable", False)),
            "targets": public_targets,
        }
        self._definition_parameters.append(entry)
        return parameter_name

    # -- definition assembly ------------------------------------------------
    def _default_output_port(self, node: Node, kind: str) -> str:
        for port in node.definition.get("outputs") or []:
            if isinstance(port, Mapping) and port.get("kind") == kind:
                return str(port.get("id"))
        raise AneDeveloperError(f"{node.module} has no {kind} output")

    def _default_input_port(self, node: Node, kind: str) -> str:
        for port in node.definition.get("inputs") or []:
            if isinstance(port, Mapping) and port.get("kind") == kind:
                return str(port.get("id"))
        raise AneDeveloperError(f"{node.module} has no {kind} input")

    def build_definition(self) -> dict:
        if not self._definition_outputs:
            raise AneDeveloperError(
                "a subgraph needs at least one output; call sub.output(node)")
        nodes = []
        for node in self._nodes.values():
            entry = {
                "id": node.id,
                "moduleId": node.module_id,
                "moduleVersion": node.module_version,
                "layerId": "local",
                "parameters": copy.deepcopy(node.parameters),
            }
            if node.envelopes:
                entry["envelopes"] = copy.deepcopy(node.envelopes)
            nodes.append(entry)
        connections = [
            {
                "id": connection.id,
                "from": {"nodeId": connection.source_node_id,
                         "portId": connection.source_port_id},
                "to": {"nodeId": connection.target_node_id,
                       "portId": connection.target_port_id},
            }
            for connection in self._connections.values()
        ]
        definition = {
            "schemaVersion": "0.2.0",
            "id": self._subgraph.id,
            "version": self._subgraph.version,
            "description": self._subgraph.description,
            "inputs": copy.deepcopy(self._definition_inputs),
            "outputs": copy.deepcopy(self._definition_outputs),
            "parameters": copy.deepcopy(self._definition_parameters),
            "nodes": nodes,
            "connections": connections,
        }
        return definition


class SubgraphEdit:
    """``with subgraph.edit() as graph:`` — commits one definition.put."""

    def __init__(self, subgraph: "Subgraph", *, command_id: Optional[str] = None) -> None:
        self._subgraph = subgraph
        self._command_id = command_id
        self._graph: Optional[SubgraphGraph] = None
        self._entered = False

    def __enter__(self) -> SubgraphGraph:
        project = self._subgraph._project
        project._ensure_open()
        if project._active_edit is not None:
            raise AneDeveloperError("nested edit blocks are not supported")
        if self._subgraph.committed:
            raise AneDeveloperError("this subgraph definition is already committed")
        if self._command_id is None:
            self._command_id = project._sdk.next_id("subgraph")
        graph = SubgraphGraph(project, command_id=str(self._command_id),
                              subgraph=self._subgraph)
        project._active_edit = self
        self._graph = graph
        self._entered = True
        return graph

    def __exit__(self, exc_type, exc_value, traceback) -> bool:
        project = self._subgraph._project
        graph = self._graph
        try:
            if graph is not None and self._entered and exc_type is None:
                definition = graph.build_definition()
                project._commit_definition(definition, graph, str(self._command_id))
                self._subgraph._committed = True
        finally:
            if graph is not None:
                graph._close()
            if project._active_edit is self:
                project._active_edit = None
            self._entered = False
        return False


class Subgraph:
    """Handle to one named subgraph definition (``project.subgraph(...)``)."""

    def __init__(self, project: Any, name: str, *, id: Optional[str] = None,
                 version: str = "0.1.0",
                 description: Optional[str] = None) -> None:
        self._project = project
        self.name = str(name)
        module_id = str(id) if id is not None else f"anae.subgraph.{_slug(self.name)}"
        if not module_id.startswith("anae.subgraph."):
            raise AneDeveloperError(
                "subgraph definition ids must start with 'anae.subgraph.'")
        self.id = module_id
        self.version = str(version)
        self.description = str(
            description if description is not None else f"{self.name} subgraph")
        self._committed = False

    @property
    def module_id(self) -> str:
        return self.id

    @property
    def committed(self) -> bool:
        return self._committed

    @property
    def key(self) -> str:
        return f"{self.id}@{self.version}"

    def call_definition(self) -> dict:
        return subgraph_call_definition(self._definition())

    def _definition(self) -> dict:
        for definition in self._project.subgraph_definitions:
            if definition.get("id") == self.id and definition.get("version") == self.version:
                return definition
        raise AneDeveloperError(
            "the subgraph definition has not been committed; use " 
            "'with subgraph.edit() as graph:' first")

    def edit(self, *, command_id: Optional[str] = None) -> SubgraphEdit:
        return SubgraphEdit(self, command_id=command_id)

    def __repr__(self) -> str:
        state = "committed" if self._committed else "draft"
        return f"<Subgraph {self.id}@{self.version} {state}>"


def _slug(text: str) -> str:
    import re

    cleaned = re.sub(r"[^a-z0-9]+", "-", str(text).strip().lower()).strip("-")
    return cleaned or "subgraph"
