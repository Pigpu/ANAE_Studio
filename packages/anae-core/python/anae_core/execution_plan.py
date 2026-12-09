"""Execution planning for one validated graph.

This is a port of ``packages/soundgraph/src/execution-plan.ts``.

The plan carries an in-process, topological node order and an isolated graph
snapshot. Neither value is serialized; the renderer reads the snapshot so a
caller cannot mutate the graph between validation and execution.
"""

from __future__ import annotations

import copy
from typing import Any, List, Sequence

from .errors import INVALID_GRAPH, failure, is_record, ok
from .validation import validate_graph


def build_execution_plan(graph: Any, definitions: Sequence[Any]) -> dict:
    """Return ``Result[{"order": [...], "snapshot": {...}}]`` for a validated graph."""

    validation = validate_graph(graph, definitions)
    if not validation["ok"]:
        return validation
    if graph.get("output") is None:
        return failure(INVALID_GRAPH, "The graph has no output.")

    nodes_by_id = {
        node.get("id"): node
        for node in graph.get("nodes") or []
        if is_record(node)
    }
    order: List[dict] = []
    for node_id in validation["value"]:
        node = nodes_by_id.get(node_id)
        if node is None:
            return failure(INVALID_GRAPH, f"Execution order references missing node {node_id}.")
        order.append({
            "id": node.get("id"),
            "moduleId": node.get("moduleId"),
            "moduleVersion": node.get("moduleVersion"),
        })

    return ok({"order": order, "snapshot": copy.deepcopy(graph)})
