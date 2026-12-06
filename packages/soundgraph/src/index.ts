import type { NodeDefinition, Result, SoundGraph } from "../../contracts/src/index.ts";
import { validateGraphWithOrder } from "./validation.ts";

export { channelIncompatibility, effectiveInputPorts, mixerDefaultInputs, mixerMaxInputs } from "./validation.ts";
export { inputAbsentBehavior, inputAcceptsAbsentSource, type AbsentInputBehavior } from "./input-capabilities.ts";
export { buildExecutionPlan, type ExecutionPlan } from "./execution-plan.ts";
export {
  defaultSubgraphExpansionLimits, expandSubgraphs, expandSubgraphsWithSources, isSubgraphModuleId,
  isSubgraphSampleAssetId,
  mapSubgraphParameters, mapSubgraphPublicEnvelopes,
  normalizeSubgraphDefinition, subgraphCallDefinition, subgraphCallDefinitions, subgraphConnectionId,
  subgraphInputConnectionId, subgraphInputIsRequired, subgraphNodeId, subgraphParameterOperations,
  subgraphSampleBindings, subgraphSampleHandleKey,
  validateSubgraphDefinition,
  type ExpandSubgraphOptions, type NormalizedSubgraphDefinition, type SubgraphDefinition,
  type SubgraphDefinitionV1, type SubgraphDefinitionV2, type SubgraphDefinitionV3,
  type SubgraphInputPort, type SubgraphOutputPort, type SubgraphParameterDefinition,
  type SubgraphParameterMapping, type SubgraphParameterTarget, type SubgraphParameterTargetKind,
  type SubgraphExpansion, type SubgraphExpansionLimits, type SubgraphNodeSource,
  type SubgraphPortKind, type SubgraphPublicEnvelopeMapping, type SubgraphSampleBinding,
} from "./subgraph.ts";

/**
 * Public validation keeps its original result type. Execution planning uses
 * validateGraphWithOrder inside the package.
 */
export function validateSoundGraph(graph: SoundGraph, definitions: readonly NodeDefinition[]): Result<void> {
  const result = validateGraphWithOrder(graph, definitions);
  return result.ok ? { ok: true, value: undefined } : result;
}