// Two candidate repairs for a burst node that carries no `duration`.
//
// A · Reject before execution and name the missing parameter.
// B · Fill the registered catalog default at one explicit entry.
//
// Both read the requirement from the accepted M2-R-02 catalog record
// (`work/m2-r-catalog/prototype/descriptions.ts`), which marks the burst stop
// parameter as required with no renderer fallback. A final implementation would
// read the same fact from the module catalog instead of this import.

import { noiseBurst } from "../../m2-r-catalog/prototype/descriptions.ts";

function requiredParameters(moduleId, moduleVersion) {
  if (moduleId !== noiseBurst.moduleId || moduleVersion !== noiseBurst.moduleVersion) return [];
  const stop = noiseBurst.timing.stop;
  return stop.at === "parameter" && stop.required ? [stop.parameterId] : [];
}

/**
 * Option A: refuse the graph when a required parameter is absent.
 * Nothing runs, and the diagnostic names the node and the parameter.
 */
export function rejectMissingRequired(graph) {
  const problems = [];
  for (const node of graph.nodes) {
    for (const parameterId of requiredParameters(node.moduleId, node.moduleVersion)) {
      if (!Object.prototype.hasOwnProperty.call(node.parameters, parameterId)) {
        problems.push({
          nodeId: node.id, parameterId,
          moduleId: node.moduleId, moduleVersion: node.moduleVersion,
        });
      }
    }
  }
  if (problems.length === 0) return { ok: true, graph, problems };
  const first = problems[0];
  return {
    ok: false,
    problems,
    error: {
      code: "INVALID_GRAPH",
      message: `Node ${first.nodeId} is missing required parameter ${first.parameterId} `
        + `(${first.moduleId}@${first.moduleVersion}).`,
    },
  };
}

/**
 * Option B: fill absent required parameters from the module definition at the
 * single entry where a graph enters execution. Returns the filled graph plus a
 * list a host can show, log or persist. A graph that already carries the value
 * is returned unchanged.
 */
export function fillRegisteredDefaults(graph, definitions) {
  const filled = [];
  const nodes = graph.nodes.map((node) => {
    const missing = requiredParameters(node.moduleId, node.moduleVersion)
      .filter((parameterId) => !Object.prototype.hasOwnProperty.call(node.parameters, parameterId));
    if (missing.length === 0) return node;
    const definition = definitions.find((item) => item.id === node.moduleId && item.version === node.moduleVersion);
    if (definition === undefined) return node;
    const parameters = { ...node.parameters };
    for (const parameterId of missing) {
      const parameter = definition.parameters.find((item) => item.id === parameterId);
      if (parameter === undefined) continue;
      parameters[parameterId] = parameter.default;
      filled.push({
        nodeId: node.id, parameterId, value: parameter.default,
        moduleId: node.moduleId, moduleVersion: node.moduleVersion,
      });
    }
    return { ...node, parameters };
  });
  if (filled.length === 0) return { graph, filled, changed: false };
  return { graph: { ...graph, nodes }, filled, changed: true };
}