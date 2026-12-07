// Minimal Node Fake OfflineAudioContext for the subgraph SDK consumer example.
//
// The public renderer schedules real Web Audio automation; this fake records the
// AudioParam calls and oscillator starts so the example can print the actual
// scheduled event trace (the same technique the repository's event tests use).
// It is only a measurement device in Node: the WAV evidence comes from Chrome.

export interface ScheduledParamWrite {
  readonly node: string;
  readonly param: string;
  readonly kind: "set" | "ramp";
  readonly value: number;
  readonly time: number;
}

export interface ScheduledStart {
  readonly node: string;
  readonly time: number;
}

class FakeParam {
  readonly node: string;
  readonly param: string;
  readonly capture: (write: ScheduledParamWrite) => void;
  readonly writes: ScheduledParamWrite[] = [];
  constructor(node: string, param: string, capture: (write: ScheduledParamWrite) => void) {
    this.node = node;
    this.param = param;
    this.capture = capture;
  }
  setValueAtTime(value: number, time: number) {
    const write: ScheduledParamWrite = { node: this.node, param: this.param, kind: "set", value, time };
    this.writes.push(write);
    this.capture(write);
    return this;
  }
  linearRampToValueAtTime(value: number, time: number) {
    const write: ScheduledParamWrite = { node: this.node, param: this.param, kind: "ramp", value, time };
    this.writes.push(write);
    this.capture(write);
    return this;
  }
  cancelScheduledValues() {
    return this;
  }
}

class FakeNode {
  readonly connections: FakeNode[] = [];
  onended: (() => void) | null = null;
  connect(other: FakeNode) {
    this.connections.push(other);
    return other;
  }
  disconnect() {}
  start(_time?: number) {}
  stop(_time?: number) {}
}

class FakeOscillator extends FakeNode {
  readonly frequency: FakeParam;
  readonly starts: ScheduledStart[];
  type = "sine";
  private readonly recordStart: (start: ScheduledStart) => void;
  constructor(capture: (write: ScheduledParamWrite) => void, starts: ScheduledStart[]) {
    super();
    this.starts = starts;
    this.frequency = new FakeParam("oscillator", "frequency", capture);
    this.recordStart = () => {};
  }
  start(time?: number) {
    this.starts.push({ node: "oscillator", time: time ?? 0 });
  }
}

class FakeGain extends FakeNode {
  readonly gain: FakeParam;
  constructor(node: string, capture: (write: ScheduledParamWrite) => void) {
    super();
    this.gain = new FakeParam(node, "gain", capture);
  }
}

export class FakeOfflineAudioContext {
  static last: FakeOfflineAudioContext | undefined;
  readonly destination = new FakeNode();
  readonly sampleRate: number;
  readonly frames: number;
  readonly paramWrites: ScheduledParamWrite[] = [];
  readonly starts: ScheduledStart[] = [];
  private gainIndex = 0;
  constructor(_channels: number, frames: number, sampleRate: number) {
    this.frames = frames;
    this.sampleRate = sampleRate;
    FakeOfflineAudioContext.last = this;
  }
  createOscillator() {
    return new FakeOscillator((write) => this.paramWrites.push(write), this.starts);
  }
  createGain() {
    this.gainIndex += 1;
    return new FakeGain(`gain${this.gainIndex}`, (write) => this.paramWrites.push(write));
  }
  createBufferSource(): never {
    throw new Error("The fake event-trace context has no sample buffers.");
  }
  createBiquadFilter(): never {
    throw new Error("The fake event-trace context has no filters.");
  }
  async startRendering() {
    return {
      sampleRate: this.sampleRate,
      length: this.frames,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array(this.frames),
    };
  }
}

/** Install the fake as the global OfflineAudioContext and restore it afterwards. */
export function withFakeOfflineContext<T>(body: () => Promise<T>): Promise<T> {
  const original = (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext;
  (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext = FakeOfflineAudioContext;
  return body().finally(() => {
    (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext = original;
  });
}

/** Gate automation writes (1 = open, 0 = close) are the scheduled event trace. */
export function gateAutomation(
  context: FakeOfflineAudioContext, offsetSeconds: number,
): { timeSeconds: number; open: boolean }[] {
  return context.paramWrites
    .filter((write) => write.param === "gain" && write.kind === "set" && (write.value === 0 || write.value === 1))
    .map((write) => ({ timeSeconds: Number((write.time - offsetSeconds).toFixed(6)), open: write.value === 1 }));
}