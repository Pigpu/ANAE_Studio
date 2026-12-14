"""M3-01 Model Provider for ANAE Studio.

This package is the single model-call infrastructure of the Studio backend
(``services/anae-api``). It owns provider adapters, BYOK profile storage,
conversations, agent execution events and usage statistics. The Studio reaches
every capability through ``/api/anae/v1/agent/*``; secrets never leave this
process unredacted.

Modules
-------
- ``contracts``: transport-neutral provider and event value objects.
- ``errors``: the public agent error codes and their HTTP mapping.
- ``urls``: Base URL normalisation and target-scope validation.
- ``credentials``: Windows DPAPI credential protection (optional).
- ``config``: BYOK profiles, redacted status and safe persistence.
- ``providers``: openai-compatible, local and mock adapters.
- ``prompts``: the truthful system instruction for this stage.
- ``conversations``: conversations, runs, the event log and cancellation.
- ``service``: the high-level facade used by the HTTP router.
- ``routes``: FastAPI routes under ``/api/anae/v1/agent``.
"""

from __future__ import annotations

__all__ = ["__version__"]

#: Contract generation of the agent API. The wire format lives in
#: ``docs/contracts/agent-model-provider.md`` and does not follow the product
#: version; bump it only for a breaking change.
CONTRACT_VERSION = "anae-agent/1"

__version__ = CONTRACT_VERSION
