import type {
  Id, NodeDefinition, Result, SoundGraph, Version,
} from "../../contracts/src/index.ts";
import { validateGraphWithOrder } from "./validation.ts";

export interface ExecutionPlanNode {
  readonly id: Id;
  readonly moduleId: Id;
  readonly moduleVersion: Version;
}

/**
 * Make every property below T read-only, including array elements, endpoints,
 * parameter records, envelope points and timeline events. SoundGraph already
 * marks its collections readonly, but their elements are mutable; Readonly only
 * protects the top level, while this type also protects the nested records.
 */
export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

/**
 * A read-only, in-process order and an isolated graph snapshot for one
 * validated graph. The snapshot is not a public package export and is not
 * serialized.
 */
export interface ExecutionPlan {
  readonly order: readonly ExecutionPlanNode[];
  readonly snapshot: DeepReadonly<SoundGraph>;
}

function failure(message: string): Result<never> {
  return { ok: false, error: { code: "INVALID_GRAPH", message } };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

export function buildExecutionPlan(
  graph: SoundGraph, definitions: readonly NodeDefinition[],
): Result<ExecutionPlan> {
  const validation = validateGraphWithOrder(graph, definitions);
  if (!validation.ok) return validation;
  if (graph.output === null) return failure("The graph has no output.");

  const nodesById = new Map(graph.nodes.map(node => [node.id, node]));
  const order: ExecutionPlanNode[] = [];
  for (const id of validation.value) {
    const node = nodesById.get(id);
    if (node === undefined) return failure(`Execution order references missing node ${id}.`);
    order.push(Object.freeze({
      id: node.id,
      moduleId: node.moduleId,
      moduleVersion: node.moduleVersion,
    }));
  }

  const snapshot = deepFreeze(structuredClone(graph));
  return {
    ok: true,
    value: Object.freeze({
      order: Object.freeze(order),
      snapshot,
    }),
  };
}