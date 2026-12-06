// M2-R-07a: verified input-absence behaviour for module ports.
//
// A subgraph input declared `required: false` promises that the definition can
// still execute when the host leaves that input unconnected. Only a target port
// whose renderer path explicitly handles a missing source may be used for such
// an input. The table below records the verified facts; anything not listed is
// treated as requiring a real source, so a declaration that cannot be executed
// is rejected at definition validation instead of failing inside the renderer.
//
// Verified source evidence:
// - `anae.mixer` compileNode (packages/renderer-webaudio/src/index.ts): a lane
//   with no incoming connection is skipped and contributes silence. The mixer
//   still rejects a mixer where every lane is empty, so the positive subgraph
//   case must keep at least one connected lane.

import { mixerMaxInputs } from "./validation.ts";

export type AbsentInputBehavior =
  | {
    readonly kind: "silence";
    /** What the renderer does and what the definition still has to guarantee. */
    readonly note: string;
  }
  | { readonly kind: "required" };

const mixerLane: AbsentInputBehavior = Object.freeze({
  kind: "silence",
  note: "An unconnected mixer lane contributes silence; at least one other lane must stay connected.",
});

function mixerLanes(): Readonly<Record<string, AbsentInputBehavior>> {
  const lanes: Record<string, AbsentInputBehavior> = {};
  for (let index = 1; index <= mixerMaxInputs; index += 1) lanes[`in${index}`] = mixerLane;
  return Object.freeze(lanes);
}

const absenceBehaviors: Readonly<Record<string, Readonly<Record<string, AbsentInputBehavior>>>> = Object.freeze({
  "anae.mixer@0.1.0": mixerLanes(),
});

/** How one module input behaves when no connection reaches it. */
export function inputAbsentBehavior(moduleId: string, moduleVersion: string, portId: string): AbsentInputBehavior {
  return absenceBehaviors[`${moduleId}@${moduleVersion}`]?.[portId] ?? { kind: "required" };
}

/** True only when the renderer has a verified behavior for an unconnected source. */
export function inputAcceptsAbsentSource(moduleId: string, moduleVersion: string, portId: string): boolean {
  return inputAbsentBehavior(moduleId, moduleVersion, portId).kind === "silence";
}