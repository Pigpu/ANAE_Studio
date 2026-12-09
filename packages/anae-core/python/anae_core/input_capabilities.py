"""Verified input-absence behaviour for module ports.

This is a port of ``packages/soundgraph/src/input-capabilities.ts``.

A subgraph input declared ``required: false`` promises that the definition can
still execute when the host leaves that input unconnected. Only a target port
whose renderer path explicitly handles a missing source may be used for such an
input. The table below records the verified facts; anything not listed is treated
as requiring a real source, so a declaration that cannot be executed is rejected
at definition validation instead of failing inside the renderer.

Verified source evidence:

* ``anae.mixer`` ``compileNode`` in ``packages/renderer-webaudio/src/index.ts``:
  a lane with no incoming connection is skipped and contributes silence. The
  mixer still rejects a mixer where every lane is empty, so the positive subgraph
  case must keep at least one connected lane.
"""

from __future__ import annotations

from .validation import MIXER_MAX_INPUTS

SILENCE = "silence"
REQUIRED = "required"

_MIXER_LANE = {
    "kind": SILENCE,
    "note": "An unconnected mixer lane contributes silence; "
            "at least one other lane must stay connected.",
}

_ABSENCE_BEHAVIORS = {
    "anae.mixer@0.1.0": {f"in{index}": _MIXER_LANE for index in range(1, MIXER_MAX_INPUTS + 1)},
}

_REQUIRED = {"kind": REQUIRED}


def input_absent_behavior(module_id: str, module_version: str, port_id: str) -> dict:
    """How one module input behaves when no connection reaches it."""

    behaviors = _ABSENCE_BEHAVIORS.get(f"{module_id}@{module_version}")
    if behaviors is None:
        return _REQUIRED
    return behaviors.get(port_id, _REQUIRED)


def input_accepts_absent_source(module_id: str, module_version: str, port_id: str) -> bool:
    """True only when the renderer has a verified behaviour for an unconnected source."""

    return input_absent_behavior(module_id, module_version, port_id)["kind"] == SILENCE
