<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from "vue";
import type { EngineCommand, RenderRequest, SoundGraph } from "../../../packages/contracts/src/index.ts";
import { engine, takeWav, triangleEngine } from "./engine.ts";
import { toneGraph, triangleGraph } from "./example.ts";
import SoundGraphView from "./SoundGraphView.vue";
import { buildLaserOperations, laserPreset } from "./laser-sound.ts";
import { planLocalAudioCommand } from "./local-command.ts";
import { checkValidationExample, validationExamples, type ValidationExample } from "./validation-examples.ts";

const frequencyInput = ref<string | number>(440);
const endFrequencyInput = ref<string | number>(55);
const decayStartInput = ref<string | number>(laserPreset.decayStartRatio * 100);
const gainInput = ref<string | number>(0.6);
const durationInput = ref<string | number>(0.5);
const graph = shallowRef<SoundGraph>();
const lastEvent = shallowRef<ReturnType<typeof engine.lastCommit>>();
const examples = new Map([[toneGraph.graphId, engine], [triangleGraph.graphId, triangleEngine]]);
const activeEngine = computed(() => examples.get(graph.value?.graphId ?? "") ?? engine);
const savedDurations = reactive(new Map<string, number>());
const durationSeconds = computed(() => savedDurations.get(graph.value?.graphId ?? "") ?? 0.5);
const editStatus = ref("");
const editRejected = ref(false);
const instruction = ref("");
const lastTextCommand = shallowRef<EngineCommand>();
const playback = ref<"idle" | "starting" | "playing">("idle");
const playbackError = ref("");
const exportRequest = shallowRef<AbortController>();
const exportStatus = shallowRef<{ ok: boolean; message: string }>();
const validationExample = ref<ValidationExample>("valid");
const validationResult = shallowRef<ReturnType<typeof checkValidationExample>>();
let previewRequest: AbortController | undefined;
let selection = 0;

onMounted(() => selectExample(toneGraph.graphId));

async function selectExample(graphId: string) {
  const request = ++selection;
  const source = examples.get(graphId);
  if (source === undefined || graphId === graph.value?.graphId) return;
  const result = await source.readGraph(graphId);
  if (request !== selection) return;
  if (!result.ok) {
    rejectEdit(result.error.message);
    return;
  }

  stopPreview();
  graph.value = result.value;
  const oscillator = result.value.nodes.find((node) => node.id === "osc");
  const amplifier = result.value.nodes.find((node) => node.id === "amp");
  const frequency = oscillator?.parameters.frequency ?? 440;
  frequencyInput.value = frequency;
  gainInput.value = amplifier?.parameters.gain ?? 0.6;
  durationInput.value = durationSeconds.value;
  endFrequencyInput.value = oscillator?.envelopes?.frequency?.at(-1)?.value ?? Math.max(20, frequency / 8);
  const decay = amplifier?.envelopes?.gain?.[1]?.timeSeconds;
  decayStartInput.value = decay === undefined ? laserPreset.decayStartRatio * 100
    : Math.round((10000 * decay) / durationSeconds.value) / 100;
  lastEvent.value = source.lastCommit();
  lastTextCommand.value = undefined;
  editStatus.value = "";
  playbackError.value = "";
  exportStatus.value = undefined;
}

function inputNumber(value: string | number): number {
  return String(value).trim() === "" ? Number.NaN : Number(value);
}

function rejectEdit(message: string) {
  editRejected.value = true;
  editStatus.value = message;
}

async function submitEdit(command: EngineCommand, successMessage: string, duration?: number): Promise<boolean> {
  const source = activeEngine.value;
  const result = await source.apply(command);
  if (result.ok && duration !== undefined) savedDurations.set(command.graphId, duration);
  if (graph.value?.graphId !== command.graphId) return false;
  if (!result.ok) {
    rejectEdit(`${result.error.code} · ${result.error.message}`);
    return false;
  }
  stopPreview();
  graph.value = result.value;
  lastEvent.value = source.lastCommit();
  editRejected.value = false;
  editStatus.value = successMessage;
  return true;
}

async function save(kind: "tone" | "laser") {
  if (graph.value === undefined) return;
  const frequency = inputNumber(frequencyInput.value);
  const gain = inputNumber(gainInput.value);
  const duration = inputNumber(durationInput.value);
  if (!Number.isFinite(duration) || duration < 0.08 || duration > 2) {
    rejectEdit("时长应在 0.08 到 2 秒之间。");
    return;
  }
  let operations: EngineCommand["operations"] = [
    { type: "parameter.set", nodeId: "osc", parameterId: "frequency", value: frequency },
    { type: "parameter.set", nodeId: "amp", parameterId: "gain", value: gain },
    { type: "envelope.set", nodeId: "osc", parameterId: "frequency", points: null },
    { type: "envelope.set", nodeId: "amp", parameterId: "gain", points: null },
  ];
  if (kind === "laser") {
    const plan = buildLaserOperations({
      startHz: frequency, endHz: inputNumber(endFrequencyInput.value), durationSeconds: duration,
      decayStartRatio: inputNumber(decayStartInput.value) / 100, gain,
    });
    if (!plan.ok) {
      rejectEdit(`${plan.error.code} · ${plan.error.message}`);
      return;
    }
    operations = plan.value;
  }
  const command: EngineCommand = {
    schemaVersion: "0.1.0",
    type: "graph.apply",
    commandId: crypto.randomUUID(),
    graphId: graph.value.graphId,
    expectedRevision: graph.value.revision,
    operations,
  };
  const message = kind === "tone" ? "固定音高已保存，点击播放试听。" : "下降扫频已保存，点击播放试听。";
  await submitEdit(command, message, duration);
}

async function saveFromPreviousRevision() {
  const current = graph.value;
  if (current === undefined || current.revision === 0) return;
  await submitEdit({
    schemaVersion: "0.1.0",
    type: "graph.apply",
    commandId: crypto.randomUUID(),
    graphId: current.graphId,
    expectedRevision: current.revision - 1,
    operations: [{ type: "parameter.set", nodeId: "osc", parameterId: "frequency", value: 440 }],
  }, "旧版本请求被接受。");
}

async function runInstruction() {
  const current = graph.value;
  if (current === undefined) return;

  const plan = planLocalAudioCommand(instruction.value, current);
  if (!plan.ok) {
    lastTextCommand.value = undefined;
    rejectEdit(plan.error.message);
    return;
  }

  const command: EngineCommand = {
    schemaVersion: "0.1.0",
    type: "graph.apply",
    commandId: crypto.randomUUID(),
    graphId: current.graphId,
    expectedRevision: current.revision,
    operations: plan.value.operations,
  };
  lastTextCommand.value = command;
  const laser = plan.value.laser;
  if (!await submitEdit(command, "指令已保存。", laser?.durationSeconds)) return;

  for (const operation of command.operations) {
    if (operation.type !== "parameter.set") continue;
    if (operation.parameterId === "frequency") frequencyInput.value = operation.value;
    if (operation.parameterId === "gain") gainInput.value = operation.value;
  }
  if (laser !== undefined) {
    durationInput.value = laser.durationSeconds;
    endFrequencyInput.value = laser.endHz;
    decayStartInput.value = laser.decayStartRatio * 100;
  }
  await play();
}

function stopPreview() {
  previewRequest?.abort();
  previewRequest = undefined;
  playback.value = "idle";
}

function renderRequest(graph: SoundGraph): RenderRequest {
  return { graph, durationSeconds: durationSeconds.value, sampleRateHz: 48000, channels: 1 };
}

async function downloadWav() {
  if (graph.value === undefined || exportRequest.value !== undefined) return;
  const controller = new AbortController();
  exportRequest.value = controller;
  exportStatus.value = undefined;
  try {
    const result = await activeEngine.value.render(renderRequest(graph.value), { signal: controller.signal });
    if (!result.ok) {
      if (!controller.signal.aborted) exportStatus.value = { ok: false, message: result.error.message };
      return;
    }
    const { artifact, graphId, revision } = result.value;
    const wav = takeWav(artifact.id);
    if (controller.signal.aborted) return;
    if (wav === undefined) throw new Error("无法读取渲染结果。");

    const url = URL.createObjectURL(wav);
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = `${graphId}-r${revision}.wav`;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
      }
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    exportStatus.value = { ok: true, message: `已生成版本 ${revision} 的 WAV。` };
  } catch (error) {
    if (!controller.signal.aborted) {
      exportStatus.value = { ok: false, message: error instanceof Error ? error.message : "WAV 导出失败。" };
    }
  } finally {
    exportRequest.value = undefined;
  }
}

async function play() {
  if (graph.value === undefined) return;
  stopPreview();
  const controller = new AbortController();
  previewRequest = controller;
  playback.value = "starting";
  playbackError.value = "";
  const result = await activeEngine.value.startPreview({
    render: renderRequest(graph.value),
    gain: 1,
  }, controller.signal);
  if (previewRequest !== controller) {
    if (result.ok) result.value.stop();
    return;
  }
  if (!result.ok) {
    stopPreview();
    playbackError.value = result.error.message;
    return;
  }
  playback.value = "playing";
  const outcome = await result.value.finished;
  if (previewRequest === controller) {
    stopPreview();
    if (!outcome.ok) playbackError.value = outcome.error.message;
  }
}

onBeforeUnmount(() => {
  stopPreview();
  exportRequest.value?.abort();
});
</script>

<template>
  <main>
    <h1>Sonic Kiln 引擎实验页</h1>
    <label for="sound-example">声音工程</label>
    <select id="sound-example" :value="graph?.graphId ?? toneGraph.graphId"
      @change="selectExample(($event.target as HTMLSelectElement).value)">
      <option :value="toneGraph.graphId">正弦波示例</option>
      <option :value="triangleGraph.graphId">三角波示例</option>
    </select>
    <SoundGraphView v-if="graph" :graph="graph" :engine="activeEngine" />

    <form @submit.prevent="runInstruction" aria-label="本地声音指令">
      <label for="sound-instruction">本地声音指令</label>
      <input id="sound-instruction" class="instruction" v-model="instruction" type="text" maxlength="120"
        placeholder="把频率改成 880 Hz" />
      <div class="actions">
        <button type="submit" :disabled="!graph || !instruction.trim()">运行并试听</button>
      </div>
      <details v-if="lastTextCommand">
        <summary>查看指令生成的工程补丁</summary>
        <pre>{{ JSON.stringify(lastTextCommand, null, 2) }}</pre>
      </details>
    </form>

    <form @submit.prevent="save('tone')">
      <label>起始频率（Hz） <input v-model="frequencyInput" type="number" step="any" /></label>
      <label>增益（0–1） <input v-model="gainInput" type="number" step="any" /></label>
      <label>时长（秒） <input v-model="durationInput" type="number" step="any" /></label>
      <label>激光结束频率（Hz） <input v-model="endFrequencyInput" type="number" step="any" /></label>
      <label title="相对于总时长">激光衰减起点（%） <input v-model="decayStartInput" type="number" step="any" /></label>
      <div class="actions">
        <button type="submit" :disabled="!graph">
          {{ graph?.graphId === triangleGraph.graphId ? "保存固定音高" : "保存纯音" }}
        </button>
        <button type="button" :disabled="!graph" @click="save('laser')">保存激光音</button>
        <button type="button" :disabled="!graph || graph.revision === 0" @click="saveFromPreviousRevision">
          用旧版本保存
        </button>
      </div>
    </form>
    <p v-if="editStatus" :role="editRejected ? 'alert' : 'status'">{{ editStatus }}</p>

    <div class="actions">
      <button :disabled="!graph" @click="play">播放当前工程</button>
      <button :disabled="playback === 'idle'" @click="stopPreview">停止</button>
      <span aria-live="polite">{{ playback === "playing" ? "播放中" : playback === "starting" ? "准备中" : "已停止" }}</span>
    </div>
    <p v-if="playbackError" role="alert">{{ playbackError }}</p>
    <button type="button" :disabled="!graph || !!exportRequest" @click="downloadWav">
      {{ exportRequest ? "正在导出…" : "下载当前工程 WAV" }}
    </button>
    <p v-if="exportStatus" :role="exportStatus.ok ? 'status' : 'alert'">{{ exportStatus.message }}</p>

    <section v-if="graph" aria-label="当前工程">
      <h2>SoundGraph · 版本 {{ graph.revision }}</h2>
      <p>当前起始频率 {{ graph.nodes.find((node) => node.id === "osc")?.parameters.frequency }} Hz，时长 {{ durationSeconds }} 秒</p>
      <details>
        <summary>查看工程 JSON</summary>
        <pre>{{ JSON.stringify(graph, null, 2) }}</pre>
      </details>
      <details v-if="lastEvent">
        <summary>最近一次 Core 事件 · {{ lastEvent.type }}</summary>
        <pre>{{ JSON.stringify(lastEvent, null, 2) }}</pre>
      </details>
    </section>

    <section aria-labelledby="validation-heading">
      <h2 id="validation-heading">SoundGraph 校验演示</h2>
      <p>这里校验示例配方的副本，当前工程可以继续试听和编辑。</p>
      <label for="validation-example">校验用例</label>
      <select id="validation-example" v-model="validationExample" @change="validationResult = undefined">
        <option v-for="(example, id) in validationExamples" :key="id" :value="id">{{ example.label }}</option>
      </select>
      <button type="button" @click="validationResult = checkValidationExample(validationExample)">校验</button>
      <p v-if="validationResult" role="status">
        {{ validationResult.ok ? "通过" : `拒绝 · ${validationResult.error.code} · ${validationResult.error.message}` }}
      </p>
    </section>

    <details>
      <summary>这页用到了哪些模块？</summary>
      <ul>
        <li><strong>SoundGraph</strong> 是配方，记录用了哪些节点、怎么连、参数是多少。</li>
        <li><strong>SDK</strong> 把按钮发出的改参指令交给 Core。后续 Agent 也会从这里提交。</li>
        <li><strong>ANAE Core</strong> 检查指令，接受时保存新版本并记录事件。</li>
        <li><strong>Web Audio</strong> 按已保存的配方创建振荡器和增益节点，生成实际声音。</li>
      </ul>
    </details>
  </main>
</template>

<style>
:root { font-family: system-ui, sans-serif; }
body { margin: 0; }
main { max-width: 42rem; margin: 2rem auto; padding: 0 1rem; }
form { display: grid; gap: 0.6rem; }
label { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; max-width: 21rem; }
input { width: 8rem; }
.instruction { box-sizing: border-box; width: 100%; max-width: 27rem; }
button, input { padding: 0.35rem 0.5rem; font: inherit; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
form + p, .actions + p { overflow-wrap: anywhere; }
form + p[role="alert"], p[role="alert"] { color: #9b1c1c; }
form { margin-bottom: 1rem; }
details { margin-top: 0.6rem; }
pre { padding: 0.75rem; overflow: auto; max-height: 21rem; background: #f1f1f1; }
</style>
