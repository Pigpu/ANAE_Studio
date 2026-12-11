"""Graph handles for the :mod:`anae` script facade.

A :class:`Graph` exists only inside ``with project.edit() as graph:``; it
collects operations in Python and the context manager submits them as **one
atomic Core graph command** when the block exits successfully (one graph
revision, or nothing on error). Node/port/parameter handles, short module
names, parameter aliases and default port inference live here; the authoritative
validation, revisions, locks and rendering stay in the accepted Core/SDK.
"""

from __future__ import annotations

import copy
import re
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, Iterator, List, Mapping, Optional, Sequence, Tuple

from .catalog import Catalog, CatalogEntry
from .errors import (
    AneDeveloperError,
    EditContextError,
    InvalidGraph,
    StaleHandle,
    UnknownParameter,
)
from .models import Layer, Sample

__all__ = [
    "Connection",
    "Graph",
    "GraphView",
    "Node",
    "NodeView",
    "ParameterProxy",
    "PortRef",
]

#: Friendly parameter names accepted in addition to the canonical ids. A name
#: only resolves when the selected module actually has that parameter.
PARAMETER_ALIASES = {
    "value": "gain",
    "level": "gain",
    "cutoff": "frequency",
    "freq": "frequency",
    "time": "timeMs",
    "delay": "timeMs",
    "delay_ms": "timeMs",
    "tail": "tailSeconds",
    "sample": "sampleId",
    "interval": "intervalSeconds",
    "at": "atSeconds",
    "second": "duration",
    "seconds": "duration",
    "amount": "depth",
}

#: Port-friendly names; the trailing ``In``/``Out`` is optional in the script
#: (``gain.modulation`` -> ``modulationIn``, ``noise.audio`` -> ``audioOut``).
PORT_ALIASES = {
    "audio": ("audioIn", "audioOut"),
    "input": ("audioIn",),
    "output": ("audioOut",),
    "modulation": ("modulationIn",),
    "control": ("controlOut",),
    "event": ("eventOut",),
}

_TARGET_PORT_PREFERENCES = {
    "audio": ["audioIn", "in1", "in2", "in3", "in4", "in5", "in6", "in7", "in8"],
    "control": ["modulationIn"],
    "event": ["open", "start", "trigger", "close", "stop"],
}

_ID_SAFE = re.compile(r"[^a-z0-9._-]+")


def _slug(text: str) -> str:
    cleaned = _ID_SAFE.sub("-", str(text).strip().lower()).strip("-")
    return cleaned or "node"


def _normalize_points(points: Any) -> list:
    if not isinstance(points, (list, tuple)) or len(points) == 0:
        raise AneDeveloperError(
            "envelope points must be a non-empty list of (timeSeconds, value) pairs")
    normalized = []
    previous = -1.0
    for point in points:
        if isinstance(point, Mapping):
            time_seconds = point.get("timeSeconds")
            value = point.get("value")
        elif isinstance(point, (list, tuple)) and len(point) == 2:
            time_seconds, value = point
        else:
            raise AneDeveloperError(
                "envelope points must be (timeSeconds, value) pairs")
        if not isinstance(time_seconds, (int, float)) or isinstance(time_seconds, bool) \
                or time_seconds != time_seconds or time_seconds < 0 \
                or not isinstance(value, (int, float)) or isinstance(value, bool) \
                or value != value:
            raise AneDeveloperError(
                "envelope points need finite timeSeconds >= 0 and value")
        if float(time_seconds) < previous:
            raise AneDeveloperError("envelope points must be sorted by timeSeconds")
        previous = float(time_seconds)
        normalized.append({"timeSeconds": float(time_seconds), "value": float(value)})
    return normalized


def _definition(entry: CatalogEntry | Mapping[str, Any]) -> Mapping[str, Any]:
    return entry.definition if isinstance(entry, CatalogEntry) else entry


def _ports(definition: Mapping[str, Any], direction: str) -> List[Mapping[str, Any]]:
    key = "inputs" if direction == "input" else "outputs"
    ports = definition.get(key)
    return [port for port in ports or [] if isinstance(port, Mapping)]


def _port_kind(definition: Mapping[str, Any], direction: str, port_id: str) -> Optional[str]:
    for port in _ports(definition, direction):
        if port.get("id") == port_id:
            kind = port.get("kind")
            return str(kind) if isinstance(kind, str) else None
    return None


def _normalise_port_token(text: str) -> str:
    token = re.sub(r"[_\s-]+", "", str(text)).lower()
    for suffix in ("in", "out"):
        if token.endswith(suffix) and len(token) > len(suffix):
            token = token[: -len(suffix)]
            break
    return token


def _resolve_port(definition: Mapping[str, Any], direction: str, name: str) -> str:
    ports = _ports(definition, direction)
    wanted = str(name)
    for port in ports:
        if port.get("id") == wanted:
            return wanted
    normalised = _normalise_port_token(wanted)
    for port in ports:
        if _normalise_port_token(str(port.get("id", ""))) == normalised:
            return str(port.get("id"))
    aliases = PORT_ALIASES.get(wanted.lower(), ())
    for alias in aliases:
        for port in ports:
            if port.get("id") == alias:
                return alias
    available = ", ".join(str(port.get("id")) for port in ports) or "none"
    raise InvalidGraph(
        f"{definition.get('id')}@{definition.get('version')} has no {direction} port "
        f"{wanted!r} (available: {available})"
    )


def _parameter_definitions(definition: Mapping[str, Any]) -> Dict[str, Mapping[str, Any]]:
    result: Dict[str, Mapping[str, Any]] = {}
    for parameter in definition.get("parameters") or []:
        if isinstance(parameter, Mapping) and isinstance(parameter.get("id"), str):
            result[str(parameter["id"])] = parameter
    return result


def _resolve_parameter_name(definition: Mapping[str, Any], name: str) -> str:
    parameters = _parameter_definitions(definition)
    if name in parameters:
        return name
    camel = re.sub(r"_([a-z0-9])", lambda match: match.group(1).upper(), name)
    if camel in parameters:
        return camel
    lowered = {key.lower(): key for key in parameters}
    if name.lower() in lowered:
        return lowered[name.lower()]
    alias = PARAMETER_ALIASES.get(name)
    if alias in parameters:
        return alias
    alias = PARAMETER_ALIASES.get(name.lower())
    if alias in parameters:
        return alias
    available = ", ".join(sorted(parameters)) or "none"
    raise UnknownParameter(
        f"{definition.get('id')}@{definition.get('version')} has no parameter "
        f"{name!r} (available: {available})"
    )


def _coerce_parameter(definition: Mapping[str, Any], name: str, value: Any) -> Any:
    parameter = _parameter_definitions(definition)[name]
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise InvalidGraph(
            f"parameter {name!r} of {definition.get('id')} must be a number, "
            f"got {type(value).__name__}"
        )
    minimum = parameter.get("minimum")
    maximum = parameter.get("maximum")
    if isinstance(minimum, (int, float)) and value < minimum:
        raise InvalidGraph(
            f"parameter {name!r} of {definition.get('id')} is {value}, below the "
            f"minimum {minimum}"
        )
    if isinstance(maximum, (int, float)) and value > maximum:
        raise InvalidGraph(
            f"parameter {name!r} of {definition.get('id')} is {value}, above the "
            f"maximum {maximum}"
        )
    default = parameter.get("default")
    if isinstance(default, int):
        if isinstance(value, float) and value.is_integer():
            return int(value)
        if isinstance(value, float):
            return value
        return int(value)
    return value


def _resolve_parameters(definition: Mapping[str, Any],
                        parameters: Mapping[str, Any]) -> Dict[str, Any]:
    resolved: Dict[str, Any] = {}
    for raw_name, value in parameters.items():
        if not isinstance(raw_name, str):
            raise AneDeveloperError("parameter names must be strings")
        name = _resolve_parameter_name(definition, raw_name)
        resolved[name] = _coerce_parameter(definition, name, value)
    return resolved


def _effective_parameters(definition: Mapping[str, Any],
                          provided: Mapping[str, Any]) -> Dict[str, Any]:
    effective = {
        str(parameter["id"]): copy.deepcopy(parameter.get("default"))
        for parameter in definition.get("parameters") or []
        if isinstance(parameter, Mapping) and isinstance(parameter.get("id"), str)
    }
    effective.update(copy.deepcopy(dict(provided)))
    return effective


@dataclass(frozen=True)
class PortRef:
    """A specific port on a node handle (source or target)."""

    node: "Node"
    port_id: str

    @property
    def direction(self) -> str:
        definition = self.node.definition
        if _port_kind(definition, "input", self.port_id) is not None:
            return "input"
        if _port_kind(definition, "output", self.port_id) is not None:
            return "output"
        return "unknown"

    @property
    def kind(self) -> Optional[str]:
        definition = self.node.definition
        for direction in ("input", "output"):
            kind = _port_kind(definition, direction, self.port_id)
            if kind is not None:
                return kind
        return None

    def __repr__(self) -> str:
        return f"<Port {self.node.id}.{self.port_id}>"


class ParameterProxy:
    """``node.params.gain = 0.5`` / ``node.params["gain"]`` inside an edit."""

    def __init__(self, node: "Node") -> None:
        object.__setattr__(self, "_node", node)

    def _value(self, name: str) -> Any:
        return self._node.parameters.get(name)

    def __getattr__(self, name: str) -> Any:
        if name.startswith("_"):
            raise AttributeError(name)
        try:
            return self._value(name)
        except KeyError as error:
            raise AttributeError(name) from error

    def __setattr__(self, name: str, value: Any) -> None:
        if name.startswith("_"):
            object.__setattr__(self, name, value)
            return
        self._node.set_parameter(name, value)

    def __getitem__(self, name: str) -> Any:
        return self._value(name)

    def __setitem__(self, name: str, value: Any) -> None:
        self._node.set_parameter(name, value)

    def to_dict(self) -> Dict[str, Any]:
        return dict(self._node.parameters)

    def __repr__(self) -> str:
        return f"<parameters {self._node.id}: {self._node.parameters}>"


class Node:
    """A node handle created by ``graph.add`` (valid for the graph's lifetime)."""

    def __init__(self, graph: "Graph", node_id: str, entry: CatalogEntry,
                 provided_parameters: Mapping[str, Any], layer_id: str) -> None:
        object.__setattr__(self, "_graph", graph)
        object.__setattr__(self, "_id", node_id)
        object.__setattr__(self, "_entry", entry)
        object.__setattr__(self, "_provided", dict(provided_parameters))
        object.__setattr__(self, "_layer", layer_id)
        object.__setattr__(self, "_envelopes", {})
        object.__setattr__(self, "_sample", None)

    # -- identity -----------------------------------------------------------
    @property
    def id(self) -> str:
        return self._id

    @property
    def graph(self) -> "Graph":
        return self._graph

    @property
    def definition(self) -> Mapping[str, Any]:
        return self._entry.definition

    @property
    def module_id(self) -> str:
        return self._entry.module_id

    @property
    def module_version(self) -> str:
        return self._entry.version

    @property
    def module(self) -> str:
        return self._entry.key

    @property
    def layer_id(self) -> str:
        return self._layer

    @property
    def parameters(self) -> Dict[str, Any]:
        return _effective_parameters(self.definition, self._provided)

    @property
    def params(self) -> ParameterProxy:
        return ParameterProxy(self)

    @property
    def inputs(self) -> Tuple[str, ...]:
        return tuple(str(port.get("id")) for port in _ports(self.definition, "input"))

    @property
    def outputs(self) -> Tuple[str, ...]:
        return tuple(str(port.get("id")) for port in _ports(self.definition, "output"))

    @property
    def envelopes(self) -> Dict[str, list]:
        return copy.deepcopy(self._envelopes)

    @property
    def sample(self) -> Optional[Sample]:
        return self._sample

    def envelope(self, parameter: str, points: Any) -> "Node":
        """Attach (or replace, with ``None``) one parameter envelope."""

        self._graph._append_envelope(self, parameter, points)
        return self

    # -- editing ------------------------------------------------------------
    def set_parameter(self, name: str, value: Any) -> "Node":
        parameter = _resolve_parameter_name(self.definition, name)
        coerced = _coerce_parameter(self.definition, parameter, value)
        self._graph._append_parameter(self, parameter, coerced)
        self._provided[parameter] = coerced
        return self

    def __setitem__(self, name: str, value: Any) -> None:
        self.set_parameter(name, value)

    def __getitem__(self, name: str) -> Any:
        return self.parameters[name]

    def __getattr__(self, name: str) -> Any:
        if name.startswith("_"):
            raise AttributeError(name)
        definition = object.__getattribute__(self, "_entry").definition
        for direction in ("input", "output"):
            try:
                port_id = _resolve_port(definition, direction, name)
            except InvalidGraph:
                continue
            return PortRef(self, port_id)
        raise AttributeError(
            f"{self.module} has no port or attribute {name!r}; "
            f"inputs={list(self.inputs)}, outputs={list(self.outputs)}"
        )

    def __repr__(self) -> str:
        return f"<Node {self._id} = {self.module}>"


@dataclass(frozen=True)
class Connection:
    """One connection created by ``graph.connect``."""

    id: str
    source_node_id: str
    source_port_id: str
    target_node_id: str
    target_port_id: str

    def __repr__(self) -> str:
        return (f"<Connection {self.id}: {self.source_node_id}.{self.source_port_id} -> "
                f"{self.target_node_id}.{self.target_port_id}>")


@dataclass(frozen=True)
class NodeView:
    """Read-only node facts from ``project.graph``."""

    id: str
    module: str
    module_id: str
    module_version: str
    layer_id: str
    parameters: Mapping[str, Any]
    envelopes: Mapping[str, Any]

    @classmethod
    def from_plain(cls, value: Mapping[str, Any]) -> "NodeView":
        module_id = str(value.get("moduleId", ""))
        module_version = str(value.get("moduleVersion", ""))
        return cls(
            id=str(value.get("id", "")),
            module=f"{module_id}@{module_version}",
            module_id=module_id,
            module_version=module_version,
            layer_id=str(value.get("layerId", "")),
            parameters=copy.deepcopy(dict(value.get("parameters") or {})),
            envelopes=copy.deepcopy(dict(value.get("envelopes") or {})),
        )


@dataclass(frozen=True)
class GraphView:
    """Read-only snapshot returned by ``project.graph``."""

    graph_id: str
    revision: Any
    nodes: Tuple[NodeView, ...]
    connections: Tuple[Mapping[str, Any], ...]
    output: Optional[Mapping[str, Any]]
    timeline: Tuple[Mapping[str, Any], ...]
    layers: Tuple[Mapping[str, Any], ...]

    @classmethod
    def from_plain(cls, graph: Mapping[str, Any], revision: Any = None) -> "GraphView":
        return cls(
            graph_id=str(graph.get("graphId", "")),
            revision=revision,
            nodes=tuple(NodeView.from_plain(node) for node in graph.get("nodes") or []),
            connections=tuple(copy.deepcopy(dict(item)) for item in graph.get("connections") or []),
            output=copy.deepcopy(graph.get("output")),
            timeline=tuple(copy.deepcopy(dict(item)) for item in graph.get("timeline") or []),
            layers=tuple(copy.deepcopy(dict(item)) for item in graph.get("layers") or []),
        )

    def __len__(self) -> int:
        return len(self.nodes)

    def __iter__(self) -> Iterator[NodeView]:
        return iter(self.nodes)

    def __getitem__(self, node_id: str) -> NodeView:
        for node in self.nodes:
            if node.id == node_id:
                return node
        raise KeyError(node_id)

    def find(self, module: Optional[str] = None) -> List[NodeView]:
        if module is None:
            return list(self.nodes)
        return [node for node in self.nodes
                if module in (node.module, node.module_id, node.module_id.split(".")[-1])]

    def __repr__(self) -> str:
        return f"<Graph {self.graph_id}: {len(self.nodes)} nodes, {len(self.connections)} connections>"


class Graph:
    """Editable graph handle used inside ``with project.edit() as graph``."""

    def __init__(self, project: Any, *, command_id: str,
                 mode: str = "graph", fixed_layer: Optional[str] = None) -> None:
        self._project = project
        self._catalog: Catalog = project.catalog
        self._command_id = command_id
        self._mode = mode
        self._fixed_layer = fixed_layer
        self._operations: List[dict] = []
        self._nodes: Dict[str, Node] = {}
        self._connections: Dict[str, Connection] = {}
        self._output: Optional[dict] = None
        self._timeline: List[dict] = []
        self._layers: Dict[str, Layer] = {}
        self._pending_samples: List[tuple] = []
        self._editable = True
        self._id_counters: Dict[str, int] = {}

    # -- container ----------------------------------------------------------
    @property
    def project(self) -> Any:
        return self._project

    @property
    def catalog(self) -> Catalog:
        return self._catalog

    @property
    def editable(self) -> bool:
        return self._editable

    @property
    def nodes(self) -> Tuple[Node, ...]:
        return tuple(self._nodes.values())

    @property
    def connections(self) -> Tuple[Connection, ...]:
        return tuple(self._connections.values())

    @property
    def output_node(self) -> Optional[Node]:
        if not self._output:
            return None
        return self._nodes.get(str(self._output.get("nodeId")))

    @property
    def output(self) -> Optional[Mapping[str, Any]]:
        return copy.deepcopy(self._output)

    @property
    def timeline(self) -> Tuple[Mapping[str, Any], ...]:
        return tuple(copy.deepcopy(event) for event in self._timeline)

    @property
    def layers(self) -> Tuple[Layer, ...]:
        return tuple(self._layers.values())

    @property
    def layer_ids(self) -> Tuple[str, ...]:
        if self._mode == "subgraph":
            return ("local",)
        return tuple(self._layers)

    # -- layers / envelopes / samples ---------------------------------------
    def add_layer(self, name: str, *, id: Optional[str] = None,
                  locked: bool = False) -> Layer:
        """Add a graph layer; nodes pick it up with ``layer=...``."""

        self._require_editable()
        if self._mode == "subgraph":
            raise AneDeveloperError("subgraph definitions have no layers")
        layer_id = str(id) if id is not None else _slug(name)
        if not layer_id:
            raise AneDeveloperError("layer id must not be empty")
        if layer_id in self._layers:
            raise AneDeveloperError(f"duplicate layer id: {layer_id!r}")
        layer = Layer(layer_id, str(name), bool(locked))
        self._layers[layer_id] = layer
        self._operations.append({"type": "layer.add", "layer": {
            "id": layer.id, "name": layer.name, "locked": layer.locked}})
        return layer

    def layer(self, layer: str | Layer) -> str:
        if isinstance(layer, Layer):
            return layer.id
        return str(layer)

    def _append_envelope(self, node: Node, parameter: str,
                         points: Any) -> None:
        self._require_editable()
        parameter_id = _resolve_parameter_name(node.definition, str(parameter))
        if points is None:
            normalized: Optional[list] = None
        else:
            normalized = _normalize_points(points)
        if normalized is None:
            node._envelopes.pop(parameter_id, None)
        else:
            node._envelopes[parameter_id] = normalized
        self._operations.append({
            "type": "envelope.set", "nodeId": node.id,
            "parameterId": parameter_id, "points": copy.deepcopy(normalized),
        })

    def _take_pending_samples(self) -> List[tuple]:
        pending = list(self._pending_samples)
        self._pending_samples.clear()
        return pending

    def __len__(self) -> int:
        return len(self._nodes)

    def __iter__(self) -> Iterator[Node]:
        return iter(self._nodes.values())

    def __getitem__(self, node_id: str) -> Node:
        try:
            return self._nodes[node_id]
        except KeyError as error:
            raise KeyError(f"no node {node_id!r} in this edit") from error

    def find(self, module: Optional[str] = None) -> List[Node]:
        if module is None:
            return list(self._nodes.values())
        return [node for node in self._nodes.values()
                if module in (node.module, node.module_id, node.module_id.split(".")[-1])]

    # -- editing ------------------------------------------------------------
    def _require_editable(self) -> None:
        if not self._editable:
            raise EditContextError(
                "this Graph is closed; create changes inside the "
                "'with project.edit() as graph' block that produced it"
            )

    def _next_node_id(self, entry: CatalogEntry) -> str:
        base = _slug(entry.module_id.split(".")[-1])
        counter = self._id_counters.get(base, 0) + 1
        self._id_counters[base] = counter
        candidate = base if counter == 1 else f"{base}-{counter}"
        while candidate in self._nodes:
            counter += 1
            self._id_counters[base] = counter
            candidate = f"{base}-{counter}"
        return candidate

    def _next_connection_id(self, source: Node, target: Node) -> str:
        base = _slug(f"{source.id}-{target.id}")
        candidate = base
        counter = 1
        while candidate in self._connections:
            counter += 1
            candidate = f"{base}-{counter}"
        return candidate

    def add(self, module: str, /, *, id: Optional[str] = None,
            layer: Optional[str | Layer] = None,
            sample: Optional[Sample] = None,
            parameters: Optional[Mapping[str, Any]] = None,
            **parameter_values: Any) -> Node:
        """Add one node from a short/canonical module name; returns a handle."""

        self._require_editable()
        if not isinstance(module, str):
            module_id = getattr(module, "id", None)
            version = getattr(module, "version", None)
            if not isinstance(module_id, str):
                raise AneDeveloperError("graph.add expects a module name or Subgraph handle")
            module = f"{module_id}@{version}" if version else module_id
        entry = self._catalog.resolve(module)
        merged: Dict[str, Any] = {}
        if parameters is not None:
            if not isinstance(parameters, Mapping):
                raise AneDeveloperError("parameters must be a mapping")
            merged.update(parameters)
        merged.update(parameter_values)
        if sample is not None:
            if not isinstance(sample, Sample):
                raise AneDeveloperError("sample= expects an anae.Sample")
            if entry.module_id != "anae.sample-player":
                raise AneDeveloperError(
                    "sample= is only valid for anae.sample-player nodes")
            merged["sampleId"] = 1
        resolved = _resolve_parameters(entry.definition, merged)

        node_id = str(id) if id is not None else self._next_node_id(entry)
        if not node_id or node_id in self._nodes:
            raise AneDeveloperError(f"duplicate or empty node id: {node_id!r}")
        if self._fixed_layer is not None:
            layer_id = self._fixed_layer
        elif isinstance(layer, Layer):
            layer_id = layer.id
        else:
            layer_id = str(layer or self._project.default_layer_id)
        node = Node(self, node_id, entry, resolved, layer_id)
        if sample is not None:
            node._sample = sample
            self._pending_samples.append((node_id, sample))
        self._nodes[node_id] = node
        self._operations.append({
            "type": "node.add",
            "node": {
                "id": node_id,
                "moduleId": entry.module_id,
                "moduleVersion": entry.version,
                "layerId": layer_id,
                "parameters": _effective_parameters(entry.definition, resolved),
            },
        })
        return node

    def connect(self, source: Node | PortRef, target: Node | PortRef, /, *,
                source_port: Optional[str] = None,
                target_port: Optional[str] = None,
                id: Optional[str] = None) -> Connection:
        """Connect two nodes/ports; audio/control/event ports are inferred."""

        self._require_editable()
        source_node, source_ref = self._as_node_and_port(source, "output", source_port)
        target_node, target_ref = self._as_node_and_port(target, "input", target_port)

        source_candidates = _ports(source_node.definition, "output")
        if source_ref is None:
            if len(source_candidates) == 1:
                source_ref = str(source_candidates[0].get("id"))
            else:
                preferred = ["audioOut", "controlOut", "eventOut"]
                for candidate in preferred:
                    if any(port.get("id") == candidate for port in source_candidates):
                        source_ref = candidate
                        break
            if source_ref is None:
                raise InvalidGraph(f"{source_node.module} has multiple outputs; "
                                   f"pass source_port= explicitly")
        source_kind = _port_kind(source_node.definition, "output", source_ref)
        if source_kind is None:
            raise InvalidGraph(f"{source_node.module} has no output port {source_ref!r}")

        if target_ref is None:
            target_ref = self._preferred_input(target_node, source_kind)
        target_kind = _port_kind(target_node.definition, "input", target_ref)
        if target_kind is None:
            raise InvalidGraph(f"{target_node.module} has no input port {target_ref!r}")
        if target_kind != source_kind:
            raise InvalidGraph(
                f"cannot connect {source_node.module}.{source_ref} ({source_kind}) to "
                f"{target_node.module}.{target_ref} ({target_kind})"
            )

        connection_id = str(id) if id is not None else self._next_connection_id(
            source_node, target_node)
        if not connection_id or connection_id in self._connections:
            raise AneDeveloperError(f"duplicate or empty connection id: {connection_id!r}")
        connection = Connection(connection_id, source_node.id, source_ref,
                                target_node.id, target_ref)
        self._connections[connection_id] = connection
        self._operations.append({
            "type": "connection.add",
            "connection": {
                "id": connection_id,
                "from": {"nodeId": source_node.id, "portId": source_ref},
                "to": {"nodeId": target_node.id, "portId": target_ref},
            },
        })
        return connection

    def _as_node_and_port(self, value: Node | PortRef, direction: str,
                          explicit: Optional[str]) -> Tuple[Node, Optional[str]]:
        if isinstance(value, PortRef):
            node = value.node
            if explicit is not None:
                raise AneDeveloperError("pass either a PortRef or a port name, not both")
            port: Optional[str] = value.port_id
            if _port_kind(node.definition, direction, port) is None:
                # Friendly direction fix: ``gain.audio`` resolves to audioIn as an
                # input, but in a source position the same name means audioOut.
                try:
                    port = _resolve_port(node.definition, direction, port)
                except InvalidGraph:
                    port = value.port_id
        elif isinstance(value, Node):
            node, port = value, None
        else:
            raise TypeError("connect() expects Node or PortRef handles")
        if node.graph is not self:
            raise StaleHandle(f"node {node.id!r} does not belong to this edit")
        if explicit is not None:
            port = _resolve_port(node.definition, direction, explicit)
        return node, port

    @staticmethod
    def _preferred_input(node: Node, kind: Optional[str]) -> str:
        ports = _ports(node.definition, "input")
        if not ports:
            raise InvalidGraph(f"{node.module} has no inputs")
        candidates = [str(port.get("id")) for port in ports
                      if port.get("kind") == kind]
        if not candidates:
            raise InvalidGraph(f"{node.module} has no {kind or 'matching'} input")
        for preferred in _TARGET_PORT_PREFERENCES.get(str(kind), []):
            if preferred in candidates:
                return preferred
        return candidates[0]

    def output(self, target: Optional[Node | PortRef]) -> Optional[PortRef]:
        """Set (or clear, with ``None``) the graph output."""

        self._require_editable()
        if target is None:
            self._output = None
            self._operations.append({"type": "output.set", "output": None})
            return None
        node, port = self._as_node_and_port(target, "output", None)
        if port is None:
            audio_outputs = [str(item.get("id")) for item in _ports(node.definition, "output")
                             if item.get("kind") == "audio"]
            if not audio_outputs:
                raise InvalidGraph(f"{node.module} has no audio output")
            port = "audioOut" if "audioOut" in audio_outputs else audio_outputs[0]
        kind = _port_kind(node.definition, "output", port)
        if kind != "audio":
            raise InvalidGraph(f"graph output must be an audio port, got {node.module}.{port} ({kind})")
        self._output = {"nodeId": node.id, "portId": port}
        self._operations.append({"type": "output.set", "output": copy.deepcopy(self._output)})
        return PortRef(node, port)

    def set_parameter(self, node: Node, parameter: str, value: Any) -> Node:
        if not isinstance(node, Node) or node.graph is not self:
            raise StaleHandle("set_parameter() expects a node from this edit")
        return node.set_parameter(parameter, value)

    def _append_parameter(self, node: Node, parameter: str, value: Any) -> None:
        self._require_editable()
        if node.id not in self._nodes:
            raise StaleHandle(f"node {node.id!r} is not in this edit")
        self._operations.append({
            "type": "parameter.set",
            "nodeId": node.id,
            "parameterId": parameter,
            "value": value,
        })

    def trigger(self, target: Node | PortRef, time_seconds: float, *, id: Optional[str] = None) -> dict:
        """Add one timeline trigger event on an event input port."""

        self._require_editable()
        node, port = self._as_node_and_port(target, "input", None)
        if port is None:
            port = _resolve_port(node.definition, "input", "open")
        if _port_kind(node.definition, "input", port) != "event":
            raise InvalidGraph(f"{node.module}.{port} is not an event input")
        if not isinstance(time_seconds, (int, float)) or isinstance(time_seconds, bool) \
                or time_seconds < 0:
            raise InvalidGraph("trigger time_seconds must be a non-negative number")
        event_id = str(id) if id is not None else _slug(f"trigger-{node.id}-{port}") + f"-{len(self._timeline) + 1}"
        if any(event.get("id") == event_id for event in self._timeline):
            raise AneDeveloperError(f"duplicate timeline event id: {event_id!r}")
        event = {
            "id": event_id,
            "type": "trigger",
            "timeSeconds": float(time_seconds),
            "target": {"nodeId": node.id, "portId": port},
        }
        self._timeline.append(event)
        self._operations.append({"type": "timeline.add", "event": copy.deepcopy(event)})
        return copy.deepcopy(event)

    def remove(self, target: Node | Connection | str) -> None:
        """Remove a node (with its connections) or a connection.

        ``target`` may be a handle from this edit or a node/connection id from
        the current project document (so existing graphs can be edited too).
        """

        self._require_editable()
        if isinstance(target, str):
            if target in self._nodes:
                target = self._nodes[target]
            elif target in self._connections:
                target = self._connections[target]
            else:
                snapshot = self._project.session.read_graph()
                node_ids = {str(node.get("id")) for node in snapshot.get("nodes") or []}
                connection_ids = {str(item.get("id")) for item in
                                  snapshot.get("connections") or []}
                if target in node_ids:
                    self._operations.append({"type": "node.remove", "nodeId": target})
                    if self._output and self._output.get("nodeId") == target:
                        self._output = None
                        self._operations.append({"type": "output.set", "output": None})
                    return
                if target in connection_ids:
                    self._operations.append({
                        "type": "connection.remove", "connectionId": target})
                    return
                raise StaleHandle(
                    f"no node or connection {target!r} in this edit or project graph")
        if isinstance(target, Connection):
            if target.id not in self._connections:
                raise StaleHandle(f"connection {target.id!r} is not in this edit")
            del self._connections[target.id]
            self._operations.append({"type": "connection.remove", "connectionId": target.id})
            return
        if isinstance(target, Node) and target.graph is self and target.id in self._nodes:
            for connection in list(self._connections.values()):
                if target.id in (connection.source_node_id, connection.target_node_id):
                    del self._connections[connection.id]
                    self._operations.append({
                        "type": "connection.remove", "connectionId": connection.id})
            del self._nodes[target.id]
            self._operations.append({"type": "node.remove", "nodeId": target.id})
            if self._output and self._output.get("nodeId") == target.id:
                self._output = None
                self._operations.append({"type": "output.set", "output": None})
            return
        raise StaleHandle("remove() expects a node, connection or their ids")

    # -- commit (called by the edit context manager) ------------------------
    @property
    def _pending_operations(self) -> List[dict]:
        return list(self._operations)

    def _close(self) -> None:
        self._editable = False

    def __repr__(self) -> str:
        return (f"<Graph edit command={self._command_id}: {len(self._nodes)} nodes, "
                f"{len(self._connections)} connections>")
