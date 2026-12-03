import type { NodeDefinition, Result, SoundGraph } from "../../contracts/src/index.ts";
import { validateGraphWithOrder } from "./validation.ts";

export { effectiveInputPorts, mixerDefaultInputs, mixerMaxInputs } from "./validation.ts";
export { buildExecutionPlan, type ExecutionPlan } from "./execution-plan.ts";
export {
  expandSubgraphs, isSubgraphModuleId, mapSubgraphParameters, subgraphConnectionId, subgraphNodeId,
  subgraphParameterOperations, validateSubgraphDefinition,
  type SubgraphDefinition, type SubgraphParameterDefinition, type SubgraphParameterMapping,
  type SubgraphParameterTarget, type SubgraphParameterTargetKind,
} from "./subgraph.ts";

/**
 * Public validation keeps its original result type. Execution planning uses
 * validateGraphWithOrder inside the package.
 */
export function validateSoundGraph(graph: SoundGraph, definitions: readonly NodeDefinition[]): Result<void> {
  const result = validateGraphWithOrder(graph, definitions);
  return result.ok ? { ok: true, value: undefined } : result;
}