import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SoundGraph } from '../../packages/contracts/src/index.ts';
import {
  analyzeDuration, analyzeExport, currentEditorRenderPath, currentPlanTrace, openEngine,
} from '../../apps/anae-editor/src/engine.ts';

const graph: SoundGraph = {
  schemaVersion: '0.2.0', graphId: 'editor-render-path', revision: 0, seed: 42,
  layers: [{ id: 'main', name: 'Main', locked: false }],
  nodes: [{ id: 'osc', moduleId: 'anae.sine', moduleVersion: '0.1.0', layerId: 'main', parameters: { frequency: 440 } }],
  connections: [], timeline: [], output: { nodeId: 'osc', portId: 'audioOut' },
};

test('the editor defaults to the plan path and records preview, render and duration plans', () => {
  const opened = openEngine(graph);
  assert.equal(opened.ok, true);
  assert.equal(currentEditorRenderPath(), 'plan');

  assert.deepEqual(analyzeDuration(graph), { ok: true, value: { kind: 'continuous' } });
  assert.deepEqual(currentPlanTrace(), { purpose: 'duration', order: ['osc'] });

  assert.deepEqual(analyzeExport(graph, 48000), { ok: true, value: { kind: 'continuous' } });
  assert.deepEqual(currentPlanTrace(), { purpose: 'export-duration', order: ['osc'] });
});

test('the legacy path stays available and does not record a plan', () => {
  const opened = openEngine(graph, new Map(), 'legacy');
  assert.equal(opened.ok, true);
  assert.equal(currentEditorRenderPath(), 'legacy');
  assert.deepEqual(analyzeDuration(graph), { ok: true, value: { kind: 'continuous' } });
  assert.equal(currentPlanTrace(), undefined);
  openEngine(graph);
});

test('a plan-path failure is reported instead of silently using the old path', () => {
  const opened = openEngine({ ...graph, output: null });
  assert.equal(opened.ok, true);
  const result = analyzeDuration({ ...graph, output: null });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, 'INVALID_GRAPH');
    assert.equal(result.error.message, 'The graph has no output.');
  }
  assert.equal(currentPlanTrace(), undefined);
  openEngine(graph);
});

test('direct preview and render keep the legacy no-output diagnostics on both paths', async () => {
  const noOutput = { ...graph, output: null };
  for (const path of ['plan', 'legacy'] as const) {
    const opened = openEngine(noOutput, new Map(), path);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    const request = {
      render: { graph: noOutput, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 as const },
      gain: 1,
    };
    const preview = await opened.value.startPreview(request);
    assert.equal(preview.ok, false);
    if (!preview.ok) {
      assert.equal(preview.error.code, 'UNSUPPORTED_CAPABILITY');
      assert.equal(preview.error.message, 'A mono or stereo audio output is required.');
    }
    const rendered = await opened.value.render(request.render);
    assert.equal(rendered.ok, false);
    if (!rendered.ok) {
      assert.equal(rendered.error.code, 'UNSUPPORTED_CAPABILITY');
      assert.equal(rendered.error.message, 'A mono or stereo audio output is required.');
    }
    const duration = analyzeDuration(noOutput);
    assert.equal(duration.ok, false);
    if (!duration.ok) {
      assert.equal(duration.error.code, 'INVALID_GRAPH');
      assert.equal(duration.error.message, 'The graph has no output.');
    }
    const exported = analyzeExport(noOutput, 48000);
    assert.equal(exported.ok, false);
    if (!exported.ok) {
      assert.equal(exported.error.code, 'INVALID_GRAPH');
      assert.equal(exported.error.message, 'The graph has no output.');
    }
  }
  openEngine(graph);
});

test('direct preview and render keep the legacy duration and gain diagnostics', async () => {
  for (const path of ['plan', 'legacy'] as const) {
    const opened = openEngine(graph, new Map(), path);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    const short = { graph, durationSeconds: 0.01, sampleRateHz: 48000, channels: 1 as const };
    const preview = await opened.value.startPreview({ render: short, gain: 1 });
    assert.equal(preview.ok, false);
    if (!preview.ok) {
      assert.equal(preview.error.code, 'INVALID_GRAPH');
      assert.equal(preview.error.message, 'Render duration is outside the supported range.');
    }
    const rendered = await opened.value.render(short);
    assert.equal(rendered.ok, false);
    if (!rendered.ok) {
      assert.equal(rendered.error.code, 'INVALID_GRAPH');
      assert.equal(rendered.error.message, 'Render duration is outside the supported range.');
    }
    const badGain = await opened.value.startPreview({
      render: { graph, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 },
      gain: 2,
    });
    assert.equal(badGain.ok, false);
    if (!badGain.ok) {
      assert.equal(badGain.error.code, 'INVALID_GRAPH');
      assert.equal(badGain.error.message, 'Preview gain is outside the supported range.');
    }
  }
  openEngine(graph);
});

test('a valid request still returns the plan compile error', async () => {
  const missing: SoundGraph = {
    ...graph,
    nodes: [{ id: 'sample', moduleId: 'anae.sample-player', moduleVersion: '0.1.0', layerId: 'main', parameters: { sampleId: 1 } }],
    connections: [],
    output: { nodeId: 'sample', portId: 'audioOut' },
  };
  for (const path of ['plan', 'legacy'] as const) {
    const opened = openEngine(missing, new Map(), path);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    const rendered = await opened.value.render({ graph: missing, durationSeconds: 0.5, sampleRateHz: 48000, channels: 1 });
    assert.equal(rendered.ok, false);
    if (!rendered.ok) {
      assert.equal(rendered.error.code, 'UNSUPPORTED_CAPABILITY');
      assert.equal(rendered.error.message, 'Sample 1 is missing from this session.');
    }
  }
  openEngine(graph);
});