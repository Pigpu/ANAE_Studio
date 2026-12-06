import type { NodeDefinition, Result, SoundGraph } from "../../contracts/src/index.ts";
import { validateGraphWithOrder } from "./validation.ts";

export { channelIncompatibility, effectiveInputPorts, mixerDefaultInputs, mixerMaxInputs } from "./validation.ts";
export { inputAbsentBehavior, inputAcceptsAbsentSource, type AbsentInputBehavior } from "./input-capabilities.ts";
export { buildExecutionPlan, type ExecutionPlan } from "./execution-plan.ts";
export {
  expandSubgraphs, isSubgraphModuleId, mapSubgraphParameters, mapSubgraphPublicEnvelopes,
  normalizeSubgraphDefinition, subgraphCallDefinition, subgraphCallDefinitions, subgraphConnectionId,
  subgraphInputConnectionId, subgraphInputIsRequired, subgraphNodeId, subgraphParameterOperations,
  validateSubgraphDefinition,
  type ExpandSubgraphOptions, type SubgraphDefinition, type SubgraphDefinitionV1, type SubgraphDefinitionV2,
  type SubgraphInputPort, type SubgraphOutputPort, type SubgraphParameterDefinition,
  type SubgraphParameterMapping, type SubgraphParameterTarget, type SubgraphParameterTargetKind,
  type SubgraphPortKind, type SubgraphPublicEnvelopeMapping,
} from "./subgraph.ts";

/**
 * Public validation keeps its original result type. Execution planning uses
 * validateGraphWithOrder inside the package.
 */
export function validateSoundGraph(graph: SoundGraph, definitions: readonly NodeDefinition[]): Result<void> {
  const result = validateGraphWithOrder(graph, definitions);
  return result.ok ? { ok: true, value: undefined } : result;
}