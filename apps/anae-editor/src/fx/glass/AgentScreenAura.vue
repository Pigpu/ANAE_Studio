<script setup lang="ts">
/**
 * Canvas-Scoped Sweep-to-Halo WebGL2 Overlay (Liquid Glass Sweep + Apple Intelligence Halo).
 *
 * Combines two MIT-licensed optical techniques from `bilalgursen/liquid-glass` /
 * Jakub Antalik's Distortion Waves (`glass-wave-renderer.ts` & `glass-sweep.ts`):
 *
 * 1. **Gather / Anticipation (`activating`)**: Soft dusk contrast away from the clicked
 *    button + glowing pearlescent energy pooling right behind the button origin.
 * 2. **Sweep Wave Burst (`working` launch)**: Expanding circular Distortion Wave with
 *    organic angular wobble, incandescent pearlescent crest, lobed Oklab wake, and
 *    multi-scale sparkling stardust specks floating in the wake.
 * 3. **Wave-to-Halo Hand-off**: As the circular Sweep crest strikes each edge of the
 *    Canvas, it ignites a shimmering pearlescent hairline + Gaussian feathered perimeter
 *    halo seamlessly in real time.
 * 4. **Persistent 3-State Halo**:
 *    - `working`     : breathing, flowing feathered perimeter mist around the Canvas
 *    - `draft-ready` : breathing & swirl smoothly decelerate into a calm, steady halo
 *    - `idle` / `cancelled` : fades smoothly to 0 and halts RAF completely (0% GPU)
 */
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { AgentVisualPhase } from "../../studio/store/projectStore.ts";

export interface AuraOrigin {
  readonly x: number;
  readonly y: number;
}

const props = withDefaults(
  defineProps<{
    phase: AgentVisualPhase;
    origin?: AuraOrigin | null;
    dark?: boolean;
    scope?: "container" | "viewport";
  }>(),
  {
    origin: null,
    dark: true,
    scope: "container",
  },
);

const canvasRef = ref<HTMLCanvasElement | null>(null);
const fallbackActive = ref(false);

const VERT = `#version 300 es
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG = `#version 300 es
precision highp float;

uniform vec2 uSize;
uniform vec2 uPx;
uniform vec2 uOrigin;
uniform float uGather;
uniform float uWaveRadius;
uniform float uWaveAlpha;
uniform float uWaveProgress;
uniform float uHaloAlpha;
uniform float uFlowTime;
uniform float uWaveTime;
uniform float uBreath;
uniform float uCalm;
uniform float uDark;

out vec4 outColor;

const float PI = 3.14159265;

// Oklab ethereal pastel palette (Apple Intelligence / BlueLM harmony):
// sky-blue -> soft lavender -> rose pink -> warm peach -> airy cyan -> periwinkle
const vec3 PAL[6] = vec3[6](
  vec3(0.75, -0.06, -0.15),  // sky blue
  vec3(0.72,  0.10, -0.14),  // soft lavender
  vec3(0.74,  0.16, -0.04),  // pastel rose pink
  vec3(0.79,  0.07,  0.07),  // warm soft peach
  vec3(0.80, -0.10, -0.08),  // airy cyan
  vec3(0.76, -0.02, -0.15)   // periwinkle
);

vec3 paletteAt(float u) {
  float x = fract(u) * 6.0;
  int i = min(int(x), 5);
  int j = (i + 1) == 6 ? 0 : i + 1;
  float m = fract(x);
  m = m * m * (3.0 - 2.0 * m);
  return mix(PAL[i], PAL[j], m);
}

vec3 oklabToSRGB(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  vec3 lin = clamp(vec3(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ), 0.0, 1.0);
  return mix(12.92 * lin, 1.055 * pow(lin, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), lin));
}

float continuousRectSDF(vec2 p, vec2 halfSize, float radius) {
  float a = min(radius * 1.528665, min(halfSize.x, halfSize.y));
  vec2 q = abs(p) - (halfSize - a);
  if (q.x <= 0.0 || q.y <= 0.0) return max(abs(p.x) - halfSize.x, abs(p.y) - halfSize.y);
  const float n = 3.26;
  vec2 u = q / a;
  float norm = pow(pow(u.x, n) + pow(u.y, n), 1.0 / n);
  vec2 gg = pow(u / max(norm, 1e-4), vec2(n - 1.0));
  return (norm - 1.0) * a / max(length(gg), 1e-3);
}

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float dither(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5;
}

// Multi-scale glittering stardust specks inside the Sweep wave wake (adapted from glass-sweep.ts)
float wakeSpecks(vec2 p, vec2 dirO, float far, float b, float time) {
  if (far > 14.0 || b >= 1.0) return 0.0;
  // Gentle outward drift as the wave sweeps past each speck
  vec2 drifted = p - dirO * (b * 18.0);

  // Layer 1: crisp pinpoint stardust (18px CSS cells)
  vec2 cell1 = floor(drifted / 18.0);
  float h1 = hash21(cell1);
  vec2 spot1 = (cell1 + 0.18 + 0.64 * vec2(fract(h1 * 17.3), fract(h1 * 71.9))) * 18.0;
  float dot1 = step(0.68, h1) * (1.0 - smoothstep(0.65, 1.95, distance(drifted, spot1)));
  float tw1 = 0.35 + 0.65 * (0.5 + 0.5 * sin(time * 5.2 + h1 * 48.0));

  // Layer 2: slightly larger luminous bokeh sparks (34px CSS cells)
  vec2 cell2 = floor((drifted + vec2(13.0, 7.0)) / 34.0);
  float h2 = hash21(cell2 + vec2(41.0, 19.0));
  vec2 spot2 = (cell2 + 0.22 + 0.56 * vec2(fract(h2 * 23.7), fract(h2 * 53.1))) * 34.0 - vec2(13.0, 7.0);
  float d2 = distance(drifted, spot2);
  float dot2 = step(0.76, h2) * (1.0 - smoothstep(1.0, 3.2, d2)) * 0.85;
  float tw2 = 0.4 + 0.6 * (0.5 + 0.5 * sin(time * 3.8 + h2 * 62.0));

  float crestEnv = smoothstep(14.0, -10.0, far);
  float wakeEnv = 1.0 - smoothstep(0.14, 0.96, b);
  return clamp((dot1 * tw1 + dot2 * tw2) * crestEnv * wakeEnv, 0.0, 1.0);
}

void main() {
  // CSS-px coordinates from top-left of the host Canvas
  vec2 p = vec2(gl_FragCoord.x, uPx.y - gl_FragCoord.y) * (uSize.x / max(uPx.x, 1.0));
  vec2 halfSize = uSize * 0.5;
  vec2 c = p - halfSize;
  float minDim = min(uSize.x, uSize.y);

  // Vector from clicked button origin
  vec2 fromOrigin = p - uOrigin;
  float distO = length(fromOrigin);
  vec2 dirO = distO > 1e-3 ? fromOrigin / distO : vec2(0.0, -1.0);
  float angO = atan(fromOrigin.y, fromOrigin.x);
  float turn = angO / (2.0 * PI);

  // ── 1) Gather / Anticipation energy right behind clicked button + subtle outer dusk ──
  float gatherGlowA = 0.0;
  float duskA = 0.0;
  if (uGather > 0.001) {
    float pool = exp(-pow(distO / 128.0, 2.0));
    gatherGlowA = pool * uGather * 0.52;
    float away = 1.0 - exp(-distO / (0.42 * max(minDim, 1.0)));
    duskA = away * uGather * mix(0.05, 0.14, uDark);
  }

  // ── 2) Liquid Glass Sweep Ring Wave (Distortion Waves field + lobed wake + crest + stardust) ──
  float bend = 0.62 * sin(2.0 * angO + uWaveTime * 1.1) + 0.38 * sin(3.0 * angO - uWaveTime * 1.5 + 1.7);
  float swell = 16.0 * smoothstep(24.0, 140.0, uWaveRadius);
  float dWave = (distO - uWaveRadius) + swell * bend;

  float lobes = 0.5 + 0.5 * sin(2.0 * angO + uWaveTime * 1.4) * cos(angO - uWaveTime * 0.7 + 1.2);
  float unevenWake = 1.0 + 0.18 * sin(angO * 3.0 + uWaveTime * 0.7) + 0.08 * sin(angO * 7.0 - uWaveTime * 0.5);

  float leadW = 64.0;
  float tailW = clamp(minDim * 0.44, 190.0, 310.0) * mix(0.66, 1.26, lobes) * unevenWake;

  float waveBandA = 0.0;
  float crestLineA = 0.0;
  float aheadHazeA = 0.0;
  float speckA = 0.0;

  if (uWaveAlpha > 0.001) {
    float launchFade = smoothstep(6.0, 48.0, distO);
    if (dWave >= 0.0) {
      // Smooth quintic leading shoulder
      float k = clamp(1.0 - dWave / leadW, 0.0, 1.0);
      waveBandA = k * k * k * (k * (k * 6.0 - 15.0) + 10.0);
      // Faint atmospheric haze just ahead of the wave crest for depth
      float aH = dWave / (tailW * 0.34);
      aheadHazeA = 0.24 * exp(-aH * aH * 1.6) * uWaveAlpha * launchFade;
    } else {
      // Rich organic trailing wake behind the crest
      float b = clamp(-dWave / max(tailW, 1.0), 0.0, 1.0);
      waveBandA = min(0.92 * exp(-b * 3.4) + 0.34 * pow(1.0 - b, 2.2), 1.0);
      // Sparkling stardust specks scattered inside the wake
      speckA = wakeSpecks(p, dirO, dWave, b, uWaveTime) * uWaveAlpha * launchFade;
    }

    // Incandescent pearlescent line right on the advancing crest
    float lineW = 24.0;
    crestLineA = 0.72 * exp(-pow((dWave + 6.0) / lineW, 2.0)) * uWaveAlpha * launchFade;
    waveBandA *= uWaveAlpha * launchFade * 0.86;
  }

  // ── 3) Canvas Perimeter Halo + Shimmering Hairline (ignited dynamically as Sweep hits edges!) ──
  float cornerR = clamp(minDim * 0.036, 14.0, 28.0);
  float dRect = continuousRectSDF(c, halfSize, cornerR);
  float inset = max(-dRect, 0.0);
  // Smooth outer mask keeps the 4 continuous corners silky with zero solid bright wedges
  float cornerMask = 1.0 - smoothstep(0.0, 3.0, dRect);

  float around = atan(c.y / max(halfSize.y, 1.0), c.x / max(halfSize.x, 1.0));
  float uPerim = around / (2.0 * PI);

  float lump1 = 0.5 + 0.5 * sin(around * 2.0 + uFlowTime * 0.85);
  float lump2 = 0.5 + 0.5 * sin(around * 3.0 - uFlowTime * 1.15 + 1.8);
  float lump3 = 0.5 + 0.5 * cos(around * 5.0 + uFlowTime * 0.6 + 0.7);
  float organic = 0.74 + 0.30 * lump1 + 0.20 * lump2 + 0.12 * lump3;

  // Dynamic arrival ignition: edge lights up the exact moment the circular Sweep wave crosses it!
  float reached = uWaveAlpha > 0.001 ? (1.0 - smoothstep(-leadW * 0.85, leadW * 0.45, dWave)) : 1.0;
  // Extra pearlescent flash right when the Sweep wave strikes the canvas border (decays into steady breathing)
  float impactSurge = uWaveAlpha > 0.001
    ? exp(-pow((dWave + 18.0) / 76.0, 2.0)) * uWaveAlpha * 0.65
    : 0.0;

  float breathScale = mix(0.84 + 0.30 * uBreath, 0.86, uCalm);
  float baseWidth = clamp(minDim * 0.044, 18.0, 34.0) * organic * (breathScale + impactSurge * 0.42);
  float hk = inset / max(baseWidth, 1.0);
  float softMist = exp(-hk * hk) * mix(0.68, 0.48, uCalm);

  float coreW = clamp(minDim * 0.010, 4.0, 7.5) * (0.86 + 0.20 * lump1) * mix(0.9 + 0.18 * uBreath, 0.84, uCalm);
  float ck = inset / max(coreW, 1.0);
  float brightCore = exp(-ck * ck) * mix(0.76, 0.56, uCalm);

  // Shimmering hairline right along the edge (peaks on wave arrival, gently shimmers while working)
  float edgeShimmer = 0.5 + 0.5 * sin(uFlowTime * 3.1 - around * 2.0);
  float hairLine = (1.0 - smoothstep(1.2, 2.8, inset)) * mix(0.42 + 0.34 * edgeShimmer, 0.28, uCalm);
  float hairBoost = hairLine * (0.55 + impactSurge * 1.15);

  float haloA = clamp(softMist * 0.68 + brightCore * 0.52 + hairBoost * 0.45, 0.0, 1.0)
    * cornerMask * uHaloAlpha * reached;

  // Combine wave, gather pool, crest line, halo, and stardust specks
  float waveTotalA = clamp(waveBandA + crestLineA * 0.65 + gatherGlowA, 0.0, 1.0);
  float lightA = 1.0 - (1.0 - waveTotalA) * (1.0 - haloA);
  float totalA = 1.0 - (1.0 - lightA) * (1.0 - speckA);

  if (totalA <= 0.001 && duskA <= 0.001 && aheadHazeA <= 0.001) {
    outColor = vec4(0.0);
    return;
  }

  // ── 4) Perceptual Oklab Colour Grading (wave crest -> wake -> perimeter halo -> white specks) ──
  float flow = 0.62 + turn + uWaveTime * 0.14 + dWave * 0.0015;
  vec3 waveLab = paletteAt(flow);
  // Cool airy ahead tint & rich deep wake tint (from glass-wave-renderer.ts)
  vec3 aheadLab = vec3(0.84, -0.05, -0.10);
  vec3 behindLab = vec3(0.68, 0.12, -0.14);
  waveLab = mix(waveLab, aheadLab, 0.46 * exp(-pow((dWave - 26.0) / 48.0, 2.0)));
  waveLab = mix(waveLab, behindLab, 0.46 * exp(-pow((dWave + 82.0) / 72.0, 2.0)));
  waveLab.yz *= 1.24;
  // Incandescent pearlescent white along the leading crest & gather origin
  float pearlCrest = clamp(crestLineA * 0.78 + gatherGlowA * 0.45, 0.0, 0.85);
  waveLab = mix(waveLab, vec3(0.98, -0.005, -0.02), pearlCrest);

  vec3 rimLab = paletteAt(uPerim + uFlowTime * 0.14 + inset * 0.0022);
  rimLab.yz *= mix(1.16, 0.92, uCalm);
  float coreMix = clamp(brightCore * 0.58 + hairBoost * 0.5 + impactSurge * 0.35, 0.0, 0.76);
  rimLab = mix(rimLab, vec3(0.97, -0.008, -0.025), coreMix);

  vec3 lab = mix(waveLab, rimLab, haloA / max(haloA + waveTotalA, 1e-4));
  vec3 rgb = oklabToSRGB(lab);
  rgb = mix(mix(rgb, vec3(1.0), 0.12), rgb, uDark);

  // Subtle dark atmospheric contrast during gather & ahead-of-wave haze
  float shadeA = clamp(duskA + aheadHazeA * mix(0.28, 0.65, uDark), 0.0, 0.45);
  vec3 shadeRgb = mix(vec3(0.08, 0.10, 0.18), vec3(0.03, 0.04, 0.08), uDark);

  // Composite: atmospheric shade -> luminous wave & perimeter halo -> crisp white stardust specks on top
  vec3 premul = shadeRgb * shadeA;
  float outA = shadeA;

  premul = premul * (1.0 - lightA) + rgb * lightA;
  outA = outA * (1.0 - lightA) + lightA;

  vec3 speckCol = mix(vec3(0.28, 0.56, 1.0), vec3(1.0, 0.99, 1.0), uDark);
  premul = premul * (1.0 - speckA) + speckCol * speckA;
  outA = outA * (1.0 - speckA) + speckA;

  float noise = dither(gl_FragCoord.xy) * 1.5 / 255.0;
  float finalA = clamp(outA + noise * step(0.004, outA), 0.0, 1.0);
  outColor = vec4(clamp(premul + noise * finalA, 0.0, 1.0), finalA);
}
`;

let gl: WebGL2RenderingContext | null = null;
let prog: WebGLProgram | null = null;
let quadBuf: WebGLBuffer | null = null;
let loc: Record<string, WebGLUniformLocation | null> = {};

let rafId = 0;
let lastTs = 0;
let resizeObserver: ResizeObserver | null = null;
let cssW = 800;
let cssH = 500;

// Smooth animated state variables
let flowTime = 0;
let flowSpeed = 0;
let breathPhase = 0;
let haloAlpha = 0;
let calmMix = 0;
let gatherMix = 0;

// Sweep expanding ring wave state
let waveActive = false;
let waveElapsed = 0;
let waveTime = 0;
let waveRadius = 0;
let waveAlpha = 0;
let waveProgress = 0;
let waveOriginX = 400;
let waveOriginY = 440;

function initWebGL(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (ctx === null) return false;

  const compile = (type: number, src: string): WebGLShader | null => {
    const sh = ctx.createShader(type);
    if (sh === null) return null;
    ctx.shaderSource(sh, src);
    ctx.compileShader(sh);
    if (!ctx.getShaderParameter(sh, ctx.COMPILE_STATUS)) {
      ctx.deleteShader(sh);
      return null;
    }
    return sh;
  };

  const vs = compile(ctx.VERTEX_SHADER, VERT);
  const fs = compile(ctx.FRAGMENT_SHADER, FRAG);
  const p = ctx.createProgram();
  if (vs === null || fs === null || p === null) return false;

  ctx.attachShader(p, vs);
  ctx.attachShader(p, fs);
  ctx.bindAttribLocation(p, 0, "aPos");
  ctx.linkProgram(p);
  ctx.deleteShader(vs);
  ctx.deleteShader(fs);

  if (!ctx.getProgramParameter(p, ctx.LINK_STATUS)) {
    ctx.deleteProgram(p);
    return false;
  }

  const buf = ctx.createBuffer();
  ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
  ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), ctx.STATIC_DRAW);

  gl = ctx;
  prog = p;
  quadBuf = buf;
  for (const name of [
    "uSize",
    "uPx",
    "uOrigin",
    "uGather",
    "uWaveRadius",
    "uWaveAlpha",
    "uWaveProgress",
    "uHaloAlpha",
    "uFlowTime",
    "uWaveTime",
    "uBreath",
    "uCalm",
    "uDark",
  ]) {
    loc[name] = ctx.getUniformLocation(p, name);
  }
  return true;
}

function measureBounds(): { left: number; top: number; width: number; height: number } {
  if (props.scope === "viewport") {
    return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  }
  const host = canvasRef.value?.parentElement;
  if (host) {
    const rect = host.getBoundingClientRect();
    if (rect.width > 1 && rect.height > 1) {
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    }
  }
  return { left: 0, top: 0, width: Math.max(1, cssW), height: Math.max(1, cssH) };
}

function resizeCanvas(): void {
  const canvas = canvasRef.value;
  if (canvas === null) return;
  const bounds = measureBounds();
  cssW = Math.max(1, bounds.width);
  cssH = Math.max(1, bounds.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

function syncOriginFromProp(): void {
  const bounds = measureBounds();
  cssW = Math.max(1, bounds.width);
  cssH = Math.max(1, bounds.height);
  if (props.origin) {
    const localX = props.origin.x - bounds.left;
    const localY = props.origin.y - bounds.top;
    waveOriginX = Math.max(-48, Math.min(cssW + 48, localX));
    waveOriginY = Math.max(-48, Math.min(cssH + 48, localY));
  } else {
    waveOriginX = cssW * 0.5;
    waveOriginY = cssH - 46;
  }
}

function triggerSweepWave(): void {
  syncOriginFromProp();
  waveActive = true;
  waveElapsed = 0;
  waveRadius = 10;
  waveAlpha = 1;
  waveProgress = 0;
}

function wake(): void {
  if (rafId === 0 && gl !== null) {
    lastTs = 0;
    rafId = window.requestAnimationFrame(frame);
  }
}

function frame(now: number): void {
  rafId = 0;
  if (gl === null || prog === null || quadBuf === null || canvasRef.value === null) return;

  const dt = lastTs === 0 ? 1 / 60 : Math.min((now - lastTs) / 1000, 0.05);
  lastTs = now;

  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const phase = props.phase;
  const isActivating = phase === "activating";
  const isWorking = phase === "working";
  const isApproval = phase === "draft-ready";
  const isHaloVisible = isWorking || isApproval;

  // Gather anticipation during `activating`, releases smoothly once Sweep erupts on `working`
  const targetGather = isActivating && !reduced ? 1 : 0;
  const targetHalo = isHaloVisible ? 1 : 0;
  const targetCalm = isApproval ? 1 : 0;
  const targetSpeed = (isWorking || isActivating) && !reduced ? 1 : 0;

  gatherMix += (targetGather - gatherMix) * Math.min(1, dt * (isActivating ? 9.5 : 7.5));
  haloAlpha += (targetHalo - haloAlpha) * Math.min(1, dt * (isHaloVisible ? 6.2 : 4.2));
  calmMix += (targetCalm - calmMix) * Math.min(1, dt * 4.5);
  flowSpeed += (targetSpeed - flowSpeed) * Math.min(1, dt * 3.8);

  if (!reduced) {
    flowTime += dt * flowSpeed;
    waveTime += dt;
    breathPhase += dt * 2.15 * flowSpeed;
  }

  resizeCanvas();

  // Advance Sweep ring wave from clicked button outward across the Canvas into the perimeter edges
  if (waveActive && !reduced) {
    waveElapsed += dt;
    const w = cssW;
    const h = cssH;
    const maxDist =
      Math.hypot(
        Math.max(Math.abs(waveOriginX), Math.abs(w - waveOriginX)),
        Math.max(Math.abs(waveOriginY), Math.abs(h - waveOriginY)),
      ) + 260;
    const dur = 1.38;
    const t = Math.min(1, waveElapsed / dur);
    waveProgress = t;
    // Expressive Sweep travel curve (fast luminous burst, graceful wake glide across corners)
    const eased = 1 - Math.pow(1 - t, 2.25);
    waveRadius = 10 + eased * maxDist;
    waveAlpha = t < 0.09 ? Math.max(0.015, t / 0.09) : Math.pow(Math.max(0, 1 - (t - 0.09) / 0.91), 1.28);
    if (t >= 1) {
      waveActive = false;
      waveAlpha = 0;
    }
  } else {
    waveActive = false;
    waveAlpha = 0;
    waveProgress = 0;
  }

  const settled = !isHaloVisible && !isActivating && haloAlpha < 0.004 && waveAlpha < 0.004 && gatherMix < 0.004;

  const canvas = canvasRef.value;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);

  if (settled) {
    haloAlpha = 0;
    waveAlpha = 0;
    gatherMix = 0;
    return;
  }

  const breath = 0.5 + 0.5 * Math.sin(breathPhase);

  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.uniform2f(loc.uSize ?? null, cssW, cssH);
  gl.uniform2f(loc.uPx ?? null, canvas.width, canvas.height);
  gl.uniform2f(loc.uOrigin ?? null, waveOriginX, waveOriginY);
  gl.uniform1f(loc.uGather ?? null, gatherMix);
  gl.uniform1f(loc.uWaveRadius ?? null, waveRadius);
  gl.uniform1f(loc.uWaveAlpha ?? null, waveAlpha);
  gl.uniform1f(loc.uWaveProgress ?? null, waveProgress);
  gl.uniform1f(loc.uHaloAlpha ?? null, haloAlpha);
  gl.uniform1f(loc.uFlowTime ?? null, flowTime);
  gl.uniform1f(loc.uWaveTime ?? null, waveTime);
  gl.uniform1f(loc.uBreath ?? null, breath);
  gl.uniform1f(loc.uCalm ?? null, calmMix);
  gl.uniform1f(loc.uDark ?? null, props.dark ? 1 : 0);

  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  const calmSettled =
    isApproval &&
    Math.abs(calmMix - 1) < 0.003 &&
    flowSpeed < 0.003 &&
    !waveActive &&
    gatherMix < 0.003 &&
    haloAlpha > 0.995;
  if (!calmSettled) {
    rafId = window.requestAnimationFrame(frame);
  }
}

watch(
  () => props.phase,
  (next, prev) => {
    if (next === "activating") {
      syncOriginFromProp();
      waveActive = false;
      waveAlpha = 0;
    } else if (next === "working" && prev !== "working") {
      triggerSweepWave();
    }
    if (fallbackActive.value) return;
    wake();
  },
);

watch(
  () => props.dark,
  () => {
    if (haloAlpha > 0.004 || waveAlpha > 0.004 || gatherMix > 0.004) wake();
  },
);

onMounted(() => {
  const canvas = canvasRef.value;
  if (canvas === null) return;
  const ok = initWebGL(canvas);
  if (!ok) {
    fallbackActive.value = true;
    return;
  }
  window.addEventListener("resize", wake, { passive: true });
  if (props.scope === "container" && canvas.parentElement !== null && typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      resizeCanvas();
      if (haloAlpha > 0.004 || waveAlpha > 0.004 || gatherMix > 0.004 || props.phase !== "idle") {
        wake();
      }
    });
    resizeObserver.observe(canvas.parentElement);
  }
  resizeCanvas();
  if (props.phase !== "idle" && props.phase !== "cancelled") {
    wake();
  }
});

onBeforeUnmount(() => {
  if (rafId !== 0) window.cancelAnimationFrame(rafId);
  window.removeEventListener("resize", wake);
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (gl !== null) {
    if (quadBuf !== null) gl.deleteBuffer(quadBuf);
    if (prog !== null) gl.deleteProgram(prog);
  }
  gl = null;
  prog = null;
  quadBuf = null;
});
</script>

<template>
  <canvas
    v-if="!fallbackActive"
    ref="canvasRef"
    class="agent-aura-canvas"
    :class="`scope-${scope}`"
    aria-hidden="true"
  ></canvas>

  <!-- Soft feathered CSS fallback when WebGL2 is unavailable (no hard rectangle border) -->
  <div
    v-else
    class="agent-aura-fallback"
    :class="[`scope-${scope}`, `phase-${phase}`, { visible: phase === 'activating' || phase === 'working' || phase === 'draft-ready' }]"
    aria-hidden="true"
  ></div>
</template>

<style scoped>
.agent-aura-canvas {
  pointer-events: none;
}

.agent-aura-canvas.scope-container {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 25;
}

.agent-aura-canvas.scope-viewport {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  z-index: 9000;
}

.agent-aura-fallback {
  pointer-events: none;
  opacity: 0;
  box-shadow:
    inset 0 0 34px 8px rgba(96, 165, 250, 0.5),
    inset 0 0 64px 14px rgba(192, 132, 252, 0.34),
    inset 0 0 96px 18px rgba(244, 114, 182, 0.2);
  transition: opacity 0.45s ease;
}

.agent-aura-fallback.scope-container {
  position: absolute;
  inset: 0;
  z-index: 25;
}

.agent-aura-fallback.scope-viewport {
  position: fixed;
  inset: 0;
  z-index: 9000;
}

.agent-aura-fallback.visible {
  opacity: 1;
}

.agent-aura-fallback.phase-working {
  animation: fallback-breathe 2.6s ease-in-out infinite;
}

@keyframes fallback-breathe {
  0%,
  100% {
    opacity: 0.68;
  }
  50% {
    opacity: 1;
  }
}
</style>
