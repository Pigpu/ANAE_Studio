"""ANAE Core, Python implementation (M2.5-03 to M2.5-04).

The public behaviour mirrors the accepted TypeScript implementation:

* ``anae_core.core`` — ``packages/anae-core/src/index.ts``: one SoundGraph per
  Core, all-or-nothing ``graph.apply`` batches, monotonic revisions, command
  receipts, lock scopes and a single ``graph.committed`` event. One-step undo for
  the graph slice follows ``SubgraphWorkspace``.
* ``anae_core.validation`` and ``anae_core.execution_plan`` —
  ``packages/soundgraph/src/validation.ts`` and ``execution-plan.ts``.
* ``anae_core.subgraph`` — ``packages/soundgraph/src/subgraph.ts``: definition
  validation, exact ``id@version`` resolution, multi-port mapping, public
  parameters, sample slots and nested expansion.
* ``anae_core.subgraph_document`` and ``anae_core.project_v4`` —
  ``packages/sdk/src/subgraph-document.ts`` and ``project-v4.ts``: document
  diagnostics, the v4 project wrapper, legacy definition formats and sample
  resolution from embedded bytes only.
* ``anae_core.authoring`` and ``anae_core.workspace`` —
  ``packages/sdk/src/subgraph-authoring.ts`` and ``subgraph-workspace.ts``: edit
  staging and the atomic graph+definition transaction, reusing ``Core`` for the
  graph slice.

Typical use::

    from anae_core import create_anae_core, unwrap

    core = unwrap(create_anae_core(graph, modules))
    saved = unwrap(core.apply(command))
    event = core.last_commit()

Results are plain dicts shaped like the contract ``Result<T>``::

    {"ok": True, "value": ...}
    {"ok": False, "error": {"code": "REVISION_CONFLICT", "message": "..."}}
"""

from .core import Core, create_anae_core
from .errors import (
    CANCELLED,
    ERROR_CODES,
    INTERNAL,
    INVALID_GRAPH,
    INVALID_SCHEMA,
    LOCKED_SCOPE,
    NOT_FOUND,
    REVISION_CONFLICT,
    UNKNOWN_MODULE,
    UNSUPPORTED_CAPABILITY,
    CoreResultError,
    error_code,
    failure,
    is_ok,
    ok,
    unwrap,
)
from .execution_plan import build_execution_plan
from .input_capabilities import input_absent_behavior, input_accepts_absent_source
from .schema import check_command_document, check_graph_document
from .validation import validate_graph

__all__ = [
    "CANCELLED",
    "Core",
    "CoreResultError",
    "ERROR_CODES",
    "INTERNAL",
    "INVALID_GRAPH",
    "INVALID_SCHEMA",
    "LOCKED_SCOPE",
    "NOT_FOUND",
    "REVISION_CONFLICT",
    "UNKNOWN_MODULE",
    "UNSUPPORTED_CAPABILITY",
    "build_execution_plan",
    "check_command_document",
    "check_graph_document",
    "create_anae_core",
    "error_code",
    "failure",
    "input_absent_behavior",
    "input_accepts_absent_source",
    "is_ok",
    "ok",
    "unwrap",
    "validate_graph",
]

__version__ = "0.2.0"
