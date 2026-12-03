import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectMonitorBranch } from '../../apps/anae-editor/src/monitor-branch.ts';

class FakeNode {
  readonly connections = new Set<FakeNode>();
  readonly incoming = new Set<FakeNode>();
  connect(target: FakeNode, _outputIndex?: number, _inputIndex?: number) {
    this.connections.add(target);
    target.incoming.add(this);
    return target;
  }
  disconnect(target?: FakeNode) {
    if (target === undefined) {
      for (const next of this.connections) next.incoming.delete(this);
      this.connections.clear();
      return;
    }
    this.connections.delete(target);
    target.incoming.delete(this);
  }
}
class FakeGain extends FakeNode {
  channelCount = 1;
  channelCountMode = 'max';
  channelInterpretation = 'speakers';
}
class FakeSplitter extends FakeNode {}
class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  smoothingTimeConstant = 0;
  readonly frequencyBinCount = 1024;
}
class FakeContext {
  analyserCalls = 0;
  readonly gains: FakeGain[] = [];
  readonly splitters: FakeSplitter[] = [];
  readonly analysers: FakeAnalyser[] = [];
  readonly failAtAnalyser: number | undefined;
  constructor(failAtAnalyser?: number) { this.failAtAnalyser = failAtAnalyser; }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
  createChannelSplitter() { const node = new FakeSplitter(); this.splitters.push(node); return node; }
  createAnalyser() {
    this.analyserCalls += 1;
    if (this.analyserCalls === this.failAtAnalyser) throw new Error('analyser unavailable');
    const node = new FakeAnalyser();
    this.analysers.push(node);
    return node;
  }
}

function connect(context: FakeContext) {
  const output = new FakeNode();
  try {
    const branch = connectMonitorBranch(output as unknown as AudioNode, context as unknown as BaseAudioContext);
    return { output, branch };
  } catch (error) {
    return { output, error };
  }
}

test('the first analyser failure disconnects the already connected branch', () => {
  const context = new FakeContext(1);
  const { output, error } = connect(context);
  assert.ok(error instanceof Error);
  assert.equal(context.analyserCalls, 1);
  assert.equal(output.connections.size, 0);
  assert.equal(context.gains[0]?.connections.size, 0);
  assert.equal(context.splitters[0]?.connections.size, 0);
});

test('the second analyser failure also disconnects the first analyser', () => {
  const context = new FakeContext(2);
  const { output, error } = connect(context);
  assert.ok(error instanceof Error);
  assert.equal(context.analyserCalls, 2);
  assert.equal(output.connections.size, 0);
  assert.equal(context.gains[0]?.connections.size, 0);
  assert.equal(context.splitters[0]?.connections.size, 0);
  assert.equal(context.analysers[0]?.connections.size, 0);
});

test('a successful branch connects both channels and can be released', () => {
  const context = new FakeContext();
  const { output, branch } = connect(context);
  assert.ok(branch !== undefined && !('error' in branch));
  assert.equal(output.connections.size, 1);
  assert.equal(context.gains[0]?.connections.size, 1);
  assert.equal(context.splitters[0]?.connections.size, 2);
  assert.equal(context.analysers.length, 2);
  branch.disconnect();
  assert.equal(output.connections.size, 0);
  assert.equal(context.gains[0]?.connections.size, 0);
  assert.equal(context.splitters[0]?.connections.size, 0);
});