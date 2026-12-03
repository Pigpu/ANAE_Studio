import type { ExecutionPlan } from '../../../packages/soundgraph/src/index.ts';

/**
 * This file is included in the root TypeScript build but is not a runtime test.
 * Normal reads must keep compiling; every write below must fail, or the
 * corresponding @ts-expect-error becomes an error.
 */
export function readSnapshotFields(plan: ExecutionPlan): {
  nodeId: string;
  moduleId: string;
  frequency: number;
  portId: string;
  eventTime: number;
  envelopeValue: number;
  layerName: string;
  outputNode: string;
} {
  const node = plan.snapshot.nodes[0];
  const connection = plan.snapshot.connections[0];
  const event = plan.snapshot.timeline[0];
  const envelope = node?.envelopes?.gain;
  return {
    nodeId: node?.id ?? '',
    moduleId: node?.moduleId ?? '',
    frequency: node?.parameters.frequency ?? 0,
    portId: connection?.to.portId ?? '',
    eventTime: event?.timeSeconds ?? 0,
    envelopeValue: envelope?.[0]?.value ?? 0,
    layerName: plan.snapshot.layers[0]?.name ?? '',
    outputNode: plan.snapshot.output?.nodeId ?? '',
  };
}

export function rejectedSnapshotWrites(plan: ExecutionPlan): void {
  // @ts-expect-error an endpoint port is read-only
  plan.snapshot.connections[0]!.to.portId = 'other';
  // @ts-expect-error an endpoint object is read-only
  plan.snapshot.connections[0]!.to = { nodeId: 'other', portId: 'audioIn' };
  // @ts-expect-error the parameter record is read-only
  plan.snapshot.nodes[0]!.parameters = {};
  // @ts-expect-error a parameter value is read-only
  plan.snapshot.nodes[0]!.parameters.frequency = 1;
  // @ts-expect-error the envelope map is read-only
  plan.snapshot.nodes[0]!.envelopes = {};
  // @ts-expect-error an envelope point value is read-only
  plan.snapshot.nodes[0]!.envelopes!.gain[0]!.value = 0;
  // @ts-expect-error an envelope point time is read-only
  plan.snapshot.nodes[0]!.envelopes!.gain[0]!.timeSeconds = 0;
  // @ts-expect-error a timeline event field is read-only
  plan.snapshot.timeline[0]!.timeSeconds = 0;
  // @ts-expect-error a node field is read-only
  plan.snapshot.nodes[0]!.moduleId = 'anae.fm';
  // @ts-expect-error a layer field is read-only
  plan.snapshot.layers[0]!.name = 'Other';
  // @ts-expect-error the output endpoint is read-only
  plan.snapshot.output!.nodeId = 'other';
  // @ts-expect-error the snapshot node array is read-only
  plan.snapshot.nodes.push(plan.snapshot.nodes[0]!);
}