import type { NodeDefinition, RenderRequest, SoundGraph } from '../../../packages/contracts/src/index.ts';
import {
  buildExecutionPlan, expandSubgraphs, type ExecutionPlan, type SubgraphDefinition,
} from '../../../packages/soundgraph/src/index.ts';
import {
  createPlanWebAudioRenderer, createWebAudioPreview, createWebAudioRenderer,
} from '../../../packages/renderer-webaudio/src/index.ts';

export const planDefinitions: readonly NodeDefinition[] = [
  {
    id: 'anae.sine', version: '0.1.0', description: 'Sine',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'frequency', description: 'Pitch', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true }],
  },
  {
    id: 'anae.gain', version: '0.1.0', description: 'Gain',
    inputs: [{ id: 'audioIn', kind: 'audio' }, { id: 'modulationIn', kind: 'control' }],
    outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'gain', description: 'Gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.5, automatable: true }],
  },
  {
    id: 'anae.pan', version: '0.1.0', description: 'Pan',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'pan', description: 'Pan', unit: 'ratio', minimum: -1, maximum: 1, default: 0, automatable: true }],
  },
  {
    id: 'anae.reverb', version: '0.1.0', description: 'Reverb',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'tailSeconds', description: 'Reverb tail', unit: 's', minimum: 0.2, maximum: 3, default: 1, automatable: false },
      { id: 'wet', description: 'Wet mix', unit: 'ratio', minimum: 0, maximum: 1, default: 0.3, automatable: false },
    ],
  },
  {
    id: 'anae.mixer', version: '0.1.0', description: 'Mixer',
    inputs: [{ id: 'in1', kind: 'audio' }, { id: 'in2', kind: 'audio' }],
    outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'inputs', description: 'Inputs', unit: 'unitless', minimum: 1, maximum: 2, default: 2, automatable: false }],
  },
  {
    id: 'anae.white-noise', version: '0.1.0', description: 'Noise',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [],
  },
  {
    id: 'anae.gate', version: '0.1.0', description: 'Gate',
    inputs: [{ id: 'audioIn', kind: 'audio' }, { id: 'open', kind: 'event' }, { id: 'close', kind: 'event' }],
    outputs: [{ id: 'audioOut', kind: 'audio' }], parameters: [],
  },
  {
    id: 'anae.event-source', version: '0.1.0', description: 'Deterministic scheduled trigger source',
    inputs: [], outputs: [{ id: 'eventOut', kind: 'event' }],
    parameters: [
      { id: 'atSeconds', description: 'First trigger time', unit: 's', minimum: 0, maximum: 30, default: 0.1, automatable: false },
      { id: 'intervalSeconds', description: 'Repeat interval', unit: 's', minimum: 0, maximum: 10, default: 0, automatable: false },
      { id: 'count', description: 'Trigger count', unit: 'unitless', minimum: 1, maximum: 16, default: 1, automatable: false },
    ],
  },
  {
    id: 'anae.sample-player', version: '0.1.0', description: 'Sample player',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [{ id: 'sampleId', description: 'Sample handle', unit: 'unitless', minimum: 1, maximum: 9999, default: 1, automatable: false }],
  },
  {
    id: 'anae.fm', version: '0.1.0', description: 'FM synth',
    inputs: [], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'frequency', description: 'Carrier frequency', unit: 'Hz', minimum: 20, maximum: 8000, default: 440, automatable: true },
      { id: 'ratio', description: 'Modulator ratio', unit: 'ratio', minimum: 0.25, maximum: 12, default: 2, automatable: false },
      { id: 'depth', description: 'Modulation index', unit: 'ratio', minimum: 0, maximum: 10, default: 2, automatable: false },
    ],
  },
  {
    id: 'anae.modal-resonator', version: '0.1.0', description: 'Modal resonator',
    inputs: [{ id: 'audioIn', kind: 'audio' }], outputs: [{ id: 'audioOut', kind: 'audio' }],
    parameters: [
      { id: 'frequency', description: 'Resonance frequency', unit: 'Hz', minimum: 40, maximum: 2000, default: 440, automatable: false },
      { id: 'decay', description: 'Decay T60', unit: 's', minimum: 0.05, maximum: 1.2, default: 0.6, automatable: false },
      { id: 'gain', description: 'Output gain', unit: 'linear', minimum: 0, maximum: 1, default: 0.8, automatable: false },
    ],
  },
];

const layer = [{ id: 'main', name: 'Main', locked: false }];
const link = (id: string, from: string, fromPort: string, to: string, toPort: string) => ({
  id, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
});

export function sharedEnvelopeGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-shared-envelope', revision: 4, seed: 42, layers: layer,
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      {
        id: 'left', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main',
        parameters: { gain: 0.2 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.2 }, { timeSeconds: 0.5, value: 0.4 }] },
      },
      { id: 'right', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.3 } },
      { id: 'left-pan', moduleId: 'anae.pan', moduleVersion: '0.1.0', layerId: 'main', parameters: { pan: -0.8 } },
      { id: 'right-pan', moduleId: 'anae.pan', moduleVersion: '0.1.0', layerId: 'main', parameters: { pan: 0.8 } },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
    ],
    connections: [
      link('osc-left', 'osc', 'audioOut', 'left', 'audioIn'),
      link('osc-right', 'osc', 'audioOut', 'right', 'audioIn'),
      link('left-pan', 'left', 'audioOut', 'left-pan', 'audioIn'),
      link('right-pan', 'right', 'audioOut', 'right-pan', 'audioIn'),
      link('left-mix', 'left-pan', 'audioOut', 'mix', 'in1'),
      link('right-mix', 'right-pan', 'audioOut', 'mix', 'in2'),
    ],
    timeline: [], output: { nodeId: 'mix', portId: 'audioOut' },
  };
}

export function fixedSeedNoiseGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-fixed-noise', revision: 2, seed: 12345, layers: layer,
    nodes: [
      { id: 'noise', moduleId: 'anae.white-noise', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
      { id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.2 } },
    ],
    connections: [link('noise-amp', 'noise', 'audioOut', 'amp', 'audioIn')],
    timeline: [], output: { nodeId: 'amp', portId: 'audioOut' },
  };
}

export function triggerGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-trigger', revision: 1, seed: 7, layers: layer,
    nodes: [
      { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 330 } },
      { id: 'gate', moduleId: 'anae.gate', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
    ],
    connections: [link('osc-gate', 'osc', 'audioOut', 'gate', 'audioIn')],
    timeline: [
      { id: 'open-first', type: 'trigger', timeSeconds: 0.1, target: { nodeId: 'gate', portId: 'open' } },
      { id: 'close-second', type: 'trigger', timeSeconds: 0.7, target: { nodeId: 'gate', portId: 'close' } },
    ],
    output: { nodeId: 'gate', portId: 'audioOut' },
  };
}

export function fmGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-fm', revision: 5, seed: 42, layers: layer,
    nodes: [{ id: 'fm', moduleId: 'anae.fm', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440, ratio: 2, depth: 2 } }],
    connections: [], timeline: [], output: { nodeId: 'fm', portId: 'audioOut' },
  };
}

export function modalGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-modal', revision: 6, seed: 42, layers: layer,
    nodes: [
      { id: 'noise', moduleId: 'anae.white-noise', moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
      {
        id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.8 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.02, value: 0 }] },
      },
      { id: 'modal', moduleId: 'anae.modal-resonator', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440, decay: 0.9, gain: 0.8 } },
    ],
    connections: [
      link('noise-amp', 'noise', 'audioOut', 'amp', 'audioIn'),
      link('amp-modal', 'amp', 'audioOut', 'modal', 'audioIn'),
    ],
    timeline: [], output: { nodeId: 'modal', portId: 'audioOut' },
  };
}

export const energyPulseDefinition: SubgraphDefinition = {
  schemaVersion: '0.1.0',
  id: 'anae.subgraph.energy-pulse',
  version: '0.1.0',
  description: 'Sine source with a short gain decay',
  inputs: [],
  outputs: [{ id: 'audioOut', kind: 'audio' }],
  parameters: [
    {
      id: 'pitchHz', description: 'Pulse pitch', unit: 'Hz', minimum: 40, maximum: 2000, default: 440, automatable: false,
      targets: [{ nodeId: 'osc', parameterId: 'frequency' }],
    },
    {
      id: 'intensity', description: 'Pulse intensity', unit: 'ratio', minimum: 0, maximum: 1, default: 0.8, automatable: false,
      targets: [
        { nodeId: 'amp', parameterId: 'gain' },
        { nodeId: 'amp', parameterId: 'gain', kind: 'envelope-start' },
      ],
    },
  ],
  nodes: [
    { id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'local', parameters: { frequency: 440 } },
    {
      id: 'amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'local', parameters: { gain: 0.8 },
      envelopes: { gain: [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 }] },
    },
  ],
  connections: [{ id: 'osc-amp', from: { nodeId: 'osc', portId: 'audioOut' }, to: { nodeId: 'amp', portId: 'audioIn' } }],
  output: { nodeId: 'amp', portId: 'audioOut' },
};

export function energyPulseHostGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-subgraph-host', revision: 3, seed: 42, layers: layer,
    nodes: [
      { id: 'pulse-a', moduleId: energyPulseDefinition.id, moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
      { id: 'pulse-b', moduleId: energyPulseDefinition.id, moduleVersion: '0.1.0', layerId: 'main', parameters: {} },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
    ],
    connections: [
      link('a-mix', 'pulse-a', 'audioOut', 'mix', 'in1'),
      link('b-mix', 'pulse-b', 'audioOut', 'mix', 'in2'),
    ],
    timeline: [], output: { nodeId: 'mix', portId: 'audioOut' },
  };
}

export function energyPulseMixGraph(a: Record<string, number>, b: Record<string, number>): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-subgraph-mix', revision: 7, seed: 42, layers: layer,
    nodes: [
      { id: 'pulse-a', moduleId: energyPulseDefinition.id, moduleVersion: '0.1.0', layerId: 'main', parameters: a },
      { id: 'pulse-b', moduleId: energyPulseDefinition.id, moduleVersion: '0.1.0', layerId: 'main', parameters: b },
      { id: 'pan-a', moduleId: 'anae.pan', moduleVersion: '0.1.0', layerId: 'main', parameters: { pan: -1 } },
      { id: 'pan-b', moduleId: 'anae.pan', moduleVersion: '0.1.0', layerId: 'main', parameters: { pan: 1 } },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
    ],
    connections: [
      link('a-pan', 'pulse-a', 'audioOut', 'pan-a', 'audioIn'),
      link('b-pan', 'pulse-b', 'audioOut', 'pan-b', 'audioIn'),
      link('a-mix', 'pan-a', 'audioOut', 'mix', 'in1'),
      link('b-mix', 'pan-b', 'audioOut', 'mix', 'in2'),
    ],
    timeline: [], output: { nodeId: 'mix', portId: 'audioOut' },
  };
}

export function energyPulseDirectGraph(values: Record<string, number> = {}): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-subgraph-direct', revision: 9, seed: 42, layers: layer,
    nodes: [{ id: 'pulse-a', moduleId: energyPulseDefinition.id, moduleVersion: '0.1.0', layerId: 'main', parameters: values }],
    connections: [], timeline: [], output: { nodeId: 'pulse-a', portId: 'audioOut' },
  };
}

export function energyPulseDirectExpandedGraph(values: Record<string, number> = {}): SoundGraph {
  const expanded = expandSubgraphs(energyPulseDirectGraph(values), [energyPulseDefinition], planDefinitions);
  if (!expanded.ok) throw new Error(`${expanded.error.code}: ${expanded.error.message}`);
  return expanded.value;
}

export function energyPulseDirectManualGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-subgraph-direct-manual', revision: 9, seed: 42, layers: layer,
    nodes: [
      { id: 'a-osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      {
        id: 'a-amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.8 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 }] },
      },
    ],
    connections: [link('a-osc-amp', 'a-osc', 'audioOut', 'a-amp', 'audioIn')],
    timeline: [], output: { nodeId: 'a-amp', portId: 'audioOut' },
  };
}

export function energyPulseSingleGraph(b: Record<string, number>): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-subgraph-single', revision: 8, seed: 42, layers: layer,
    nodes: [
      { id: 'pulse-b', moduleId: energyPulseDefinition.id, moduleVersion: '0.1.0', layerId: 'main', parameters: b },
      { id: 'pan-b', moduleId: 'anae.pan', moduleVersion: '0.1.0', layerId: 'main', parameters: { pan: 1 } },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
    ],
    connections: [
      link('b-pan', 'pulse-b', 'audioOut', 'pan-b', 'audioIn'),
      link('b-mix', 'pan-b', 'audioOut', 'mix', 'in2'),
    ],
    timeline: [], output: { nodeId: 'mix', portId: 'audioOut' },
  };
}

export function energyPulseExpandedGraph(): SoundGraph {
  const expanded = expandSubgraphs(energyPulseHostGraph(), [energyPulseDefinition], planDefinitions);
  if (!expanded.ok) throw new Error(`${expanded.error.code}: ${expanded.error.message}`);
  return expanded.value;
}

export function energyPulseMixExpandedGraph(a: Record<string, number>, b: Record<string, number>): SoundGraph {
  const expanded = expandSubgraphs(energyPulseMixGraph(a, b), [energyPulseDefinition], planDefinitions);
  if (!expanded.ok) throw new Error(`${expanded.error.code}: ${expanded.error.message}`);
  return expanded.value;
}

export function energyPulseSingleExpandedGraph(b: Record<string, number>): SoundGraph {
  const expanded = expandSubgraphs(energyPulseSingleGraph(b), [energyPulseDefinition], planDefinitions);
  if (!expanded.ok) throw new Error(`${expanded.error.code}: ${expanded.error.message}`);
  return expanded.value;
}

export function energyPulseManualGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-subgraph-manual', revision: 3, seed: 42, layers: layer,
    nodes: [
      { id: 'a-osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      {
        id: 'a-amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.8 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 }] },
      },
      { id: 'b-osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } },
      {
        id: 'b-amp', moduleId: 'anae.gain', moduleVersion: '0.1.0', layerId: 'main', parameters: { gain: 0.8 },
        envelopes: { gain: [{ timeSeconds: 0, value: 0.8 }, { timeSeconds: 0.12, value: 0 }] },
      },
      { id: 'mix', moduleId: 'anae.mixer', moduleVersion: '0.1.0', layerId: 'main', parameters: { inputs: 2 } },
    ],
    connections: [
      link('a-osc-amp', 'a-osc', 'audioOut', 'a-amp', 'audioIn'),
      link('b-osc-amp', 'b-osc', 'audioOut', 'b-amp', 'audioIn'),
      link('a-mix', 'a-amp', 'audioOut', 'mix', 'in1'),
      link('b-mix', 'b-amp', 'audioOut', 'mix', 'in2'),
    ],
    timeline: [], output: { nodeId: 'mix', portId: 'audioOut' },
  };
}

export function missingSampleGraph(): SoundGraph {
  return {
    schemaVersion: '0.2.0', graphId: 'plan-missing-sample', revision: 1, seed: 7, layers: layer,
    nodes: [{ id: 'sample', moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'main', parameters: { sampleId: 1 } }],
    connections: [], timeline: [], output: { nodeId: 'sample', portId: 'audioOut' },
  };
}

export function planFor(graph: SoundGraph): ReturnType<typeof buildExecutionPlan> {
  return buildExecutionPlan(graph, planDefinitions);
}

export function planRequest(plan: ExecutionPlan, durationSeconds = 1, channels: 1 | 2 = 2): RenderRequest {
  return { graph: plan.snapshot, durationSeconds, sampleRateHz: 48000, channels };
}

export interface WavEnvelope {
  ok: true;
  base64: string;
}
export interface WavFailure {
  ok: false;
  code: string;
  message: string;
}

type ResolveOscillatorArg = Parameters<typeof createWebAudioRenderer>[1];
type ResolveSampleArg = Parameters<typeof createWebAudioRenderer>[2];

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export async function renderToBase64(
  graph: SoundGraph, request: Omit<RenderRequest, 'graph'>, resolve?: ResolveOscillatorArg, resolveSample?: ResolveSampleArg,
): Promise<WavEnvelope | WavFailure> {
  const blobs = new Map<string, Blob>();
  let next = 0;
  const renderer = createWebAudioRenderer((wav) => {
    const id = `wav-${next++}`;
    blobs.set(id, wav);
    return id;
  }, resolve, resolveSample);
  const result = await renderer.render({ ...request, graph });
  if (!result.ok) return { ok: false, code: result.error.code, message: result.error.message };
  const blob = blobs.get(result.value.artifact.id);
  if (blob === undefined) return { ok: false, code: 'INTERNAL', message: 'Rendered WAV was not stored.' };
  return { ok: true, base64: await blobToBase64(blob) };
}

export async function renderPlanToBase64(
  plan: ExecutionPlan, request: Omit<RenderRequest, 'graph'>, resolve?: ResolveOscillatorArg, resolveSample?: ResolveSampleArg,
): Promise<WavEnvelope | WavFailure> {
  const blobs = new Map<string, Blob>();
  let next = 0;
  const renderer = createPlanWebAudioRenderer((wav) => {
    const id = `wav-${next++}`;
    blobs.set(id, wav);
    return id;
  }, resolve, resolveSample);
  const result = await renderer.render({ plan, ...request });
  if (!result.ok) return { ok: false, code: result.error.code, message: result.error.message };
  const blob = blobs.get(result.value.artifact.id);
  if (blob === undefined) return { ok: false, code: 'INTERNAL', message: 'Rendered WAV was not stored.' };
  return { ok: true, base64: await blobToBase64(blob) };
}

export async function previewSessions(graph: SoundGraph): Promise<{
  order: string[];
  aFinishedAfterStop: boolean;
  bFinishedWhileAStopped: boolean;
  bFinishedAtEnd: boolean;
}> {
  const host = {};
  const a = createWebAudioPreview(undefined, undefined, undefined, host);
  const b = createWebAudioPreview(undefined, undefined, undefined, host);
  const request = { render: { graph, durationSeconds: 1, sampleRateHz: 48000, channels: 2 as const }, gain: 1 };
  let aDone = false;
  let bDone = false;
  const order: string[] = [];
  const startedA = await a.startPreview(request);
  if (!startedA.ok) throw new Error(`${startedA.error.code}: ${startedA.error.message}`);
  order.push('start:A');
  startedA.value.finished.then(() => { aDone = true; order.push('finished:A'); });
  const startedB = await b.startPreview(request);
  if (!startedB.ok) throw new Error(`${startedB.error.code}: ${startedB.error.message}`);
  order.push('start:B');
  startedB.value.finished.then(() => { bDone = true; order.push('finished:B'); });
  await new Promise(resolve => setTimeout(resolve, 150));
  startedA.value.stop();
  order.push('stop:A');
  await new Promise(resolve => setTimeout(resolve, 250));
  const aFinishedAfterStop = aDone;
  const bFinishedWhileAStopped = bDone;
  order.push(`alive:B=${!bDone}`);
  startedB.value.stop();
  order.push('stop:B');
  await new Promise(resolve => setTimeout(resolve, 150));
  return { order, aFinishedAfterStop, bFinishedWhileAStopped, bFinishedAtEnd: bDone };
}