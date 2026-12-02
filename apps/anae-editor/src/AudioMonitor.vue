<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { drawableDb, formatDb, FFT_SIZE, type MonitorFrame } from "./audio-monitor.ts";

export type MonitorState = "idle" | "live" | "unavailable";
const props = defineProps<{ state: MonitorState; frame: MonitorFrame | undefined }>();

const waveCanvas = ref<HTMLCanvasElement>();
const spectrumCanvas = ref<HTMLCanvasElement>();
const leftColor = "#a8e3c8";
const rightColor = "#e7c889";

function contextOf(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  return canvas.getContext("2d");
}

function clear(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#10191c";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = "#314247";
  context.lineWidth = 1;
}

function drawWaveform() {
  const canvas = waveCanvas.value;
  const context = canvas ? contextOf(canvas) : null;
  if (!canvas || !context) return;
  clear(canvas, context);
  for (const fraction of [0.25, 0.5, 0.75]) {
    context.beginPath();
    context.moveTo(0, canvas.height * fraction);
    context.lineTo(canvas.width, canvas.height * fraction);
    context.stroke();
  }
  const frame = props.frame;
  if (frame === undefined) return;
  const draw = (samples: Float32Array, color: string) => {
    context.strokeStyle = color;
    context.lineWidth = 1.5;
    context.beginPath();
    for (let index = 0; index < samples.length; index += 1) {
      const x = samples.length === 1 ? 0 : index * canvas.width / (samples.length - 1);
      const y = canvas.height / 2 - samples[index]! * canvas.height * 0.46;
      if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
    }
    context.stroke();
  };
  draw(frame.waveform[0], leftColor);
  draw(frame.waveform[1], rightColor);
}

function spectrumX(frequency: number, width: number, sampleRate: number): number {
  const minimum = 20;
  const maximum = sampleRate / 2;
  const clamped = Math.max(minimum, Math.min(maximum, frequency));
  return Math.log(clamped / minimum) / Math.log(maximum / minimum) * width;
}

function drawSpectrum() {
  const canvas = spectrumCanvas.value;
  const context = canvas ? contextOf(canvas) : null;
  if (!canvas || !context) return;
  clear(canvas, context);
  for (const db of [0, -25, -50, -75, -100]) {
    const y = db === 0 ? 0 : canvas.height * (-db / 100);
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(canvas.width, y);
    context.stroke();
  }
  const frame = props.frame;
  for (const frequency of [100, 1000, 10000]) {
    const x = frame === undefined ? 0 : spectrumX(frequency, canvas.width, frame.sampleRate);
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, canvas.height);
    context.stroke();
  }
  if (frame === undefined) return;
  const draw = (values: Float32Array, color: string) => {
    context.strokeStyle = color;
    context.lineWidth = 1.2;
    context.beginPath();
    let started = false;
    for (let bin = 1; bin < values.length; bin += 1) {
      const frequency = bin * frame.sampleRate / frame.fftSize;
      if (frequency < 20) continue;
      const x = spectrumX(frequency, canvas.width, frame.sampleRate);
      const y = canvas.height * (-drawableDb(values[bin] ?? -100) / 100);
      if (!started) { context.moveTo(x, y); started = true; } else context.lineTo(x, y);
    }
    context.stroke();
  };
  draw(frame.spectrumDb[0], leftColor);
  draw(frame.spectrumDb[1], rightColor);
  const marker = (frequency: number | null, color: string) => {
    if (frequency === null) return;
    const x = spectrumX(frequency, canvas.width, frame.sampleRate);
    context.strokeStyle = color;
    context.globalAlpha = 0.7;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, canvas.height);
    context.stroke();
    context.globalAlpha = 1;
  };
  marker(frame.dominantHz[0], leftColor);
  marker(frame.dominantHz[1], rightColor);
}

function draw() {
  drawWaveform();
  drawSpectrum();
}
function dominantLabel(channel: 0 | 1) {
  const value = props.frame?.dominantHz[channel];
  return value === undefined || value === null ? "—" : `${value.toFixed(0)} Hz`;
}
watch(() => props.frame, draw);
onMounted(draw);
</script>

<template>
  <section class="monitor-panel" :data-state="state" aria-label="试听输出监测">
    <div class="monitor-head">
      <div><div class="section-label">OUTPUT MONITOR</div><h2>输出监测</h2></div>
      <span class="monitor-state">{{ state === 'live' ? '监测中' : state === 'unavailable' ? '监测不可用' : '未试听' }}</span>
    </div>
    <div class="monitor-body">
      <div class="monitor-metrics">
        <div class="monitor-channel"><span class="monitor-dot left"></span><b>左</b><strong class="monitor-peak-left">{{ state === 'live' ? formatDb(frame?.peakDb[0] ?? null) : '—' }}</strong><small class="monitor-dominant-left">{{ dominantLabel(0) }}</small></div>
        <div class="monitor-channel"><span class="monitor-dot right"></span><b>右</b><strong class="monitor-peak-right">{{ state === 'live' ? formatDb(frame?.peakDb[1] ?? null) : '—' }}</strong><small class="monitor-dominant-right">{{ dominantLabel(1) }}</small></div>
        <p class="monitor-hint">{{ state === 'unavailable' ? '浏览器没有提供可用的分析节点。试听仍可继续。' : state === 'live' ? '峰值取自最近 2,048 个样本，频谱不平滑。' : '点击「试听」后显示实际播放输出。' }}</p>
      </div>
      <div class="monitor-charts">
        <div class="monitor-chart"><span>波形 <small>固定 ±1 振幅轴</small></span><canvas ref="waveCanvas" class="monitor-wave" width="640" height="96" aria-label="输出波形"></canvas></div>
        <div class="monitor-chart"><span>频谱 <small>20 Hz–{{ frame ? (frame.sampleRate / 2000).toFixed(1) : '24' }} kHz（对数）</small></span><canvas ref="spectrumCanvas" class="monitor-spectrum" width="640" height="96" aria-label="输出频谱"></canvas></div>
      </div>
    </div>
    <p class="monitor-meta" v-if="frame">{{ frame.sampleRate.toLocaleString('en-US') }} Hz · {{ FFT_SIZE }} 点 · {{ (frame.sampleRate / FFT_SIZE).toFixed(2) }} Hz/格</p>
  </section>
</template>