/**
 * Pure WebGL2 Liquid Glass Slider Runtime & Analytic Spring Physics.
 *
 * Optical shader, shared-context WebGL2 UBO runtime, and rest->pressed lens morph
 * ported from `bilalgursen/liquid-glass` (MIT License, https://github.com/bilalgursen/liquid-glass).
 * Extended with audio-parameter helpers (bipolar center-zero track and logarithmic Hz mapping).
 */

export interface SpringState {
  value: number;
  velocity: number;
}

export function stepSpring(
  state: SpringState,
  target: number,
  omega: number,
  zeta: number,
  dt: number,
): boolean {
  const clampedDt = Math.min(Math.max(dt, 0.001), 0.05);
  const d = state.value - target;

  if (zeta > 0.9995) {
    const b = state.velocity + omega * d;
    const e = Math.exp(-omega * clampedDt);
    state.value = target + (d + b * clampedDt) * e;
    state.velocity = (state.velocity - omega * b * clampedDt) * e;
  } else {
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const b = (state.velocity + zeta * omega * d) / wd;
    const e = Math.exp(-zeta * omega * clampedDt);
    const cos = Math.cos(wd * clampedDt);
    const sin = Math.sin(wd * clampedDt);
    const x = (d * cos + b * sin) * e;
    state.value = target + x;
    state.velocity = e * wd * (b * cos - d * sin) - zeta * omega * x;
  }

  const settled =
    Math.abs(state.value - target) < 5e-4 * Math.max(1, Math.abs(target)) &&
    Math.abs(state.velocity) < 0.005;
  if (settled) {
    state.value = target;
    state.velocity = 0;
  }
  return !settled;
}

/** Pure value-mapping helpers (unit-tested under Node 24). */
export function isLogarithmicParameter(min: number, max: number, unit: string): boolean {
  return unit === "Hz" && min > 0 && max / min >= 20;
}

export function isBipolarParameter(min: number, max: number): boolean {
  return min < 0 && max > 0;
}

export function valueToNormalized(value: number, min: number, max: number, logarithmic: boolean): number {
  if (max <= min) return 0;
  const clamped = Math.min(max, Math.max(min, value));
  if (logarithmic && min > 0) {
    return Math.log(clamped / min) / Math.log(max / min);
  }
  return (clamped - min) / (max - min);
}

export function normalizedToValue(norm: number, min: number, max: number, logarithmic: boolean): number {
  const t = Math.min(1, Math.max(0, norm));
  if (logarithmic && min > 0) {
    return min * Math.pow(max / min, t);
  }
  return min + t * (max - min);
}

export function roundForDisplay(value: number, min: number, max: number, unit: string): number {
  const span = Math.abs(max - min);
  if (unit === "Hz") {
    if (Math.abs(value) >= 100) return Math.round(value * 10) / 10;
    return Math.round(value * 100) / 100;
  }
  if (span >= 100) return Math.round(value * 10) / 10;
  if (span >= 10) return Math.round(value * 100) / 100;
  return Math.round(value * 1000) / 1000;
}

export const SLIDER_DESIGN = {
  TRACK: 32,
  REST: { w: 132, h: 68 },
  LENS: { w: 245, h: 120 },
  PRESS_LEAD: 22,
  MARGIN: { x: 80, top: 80, bottom: 220 },
  PRESS_SPRING: { omega: 16, zeta: 0.6 },
} as const;

export const GLASS_SURFACE_TOKENS = {
  dark: {
    surface: "#17181c",
    track: "#34353b",
    accent: "#3291FF",
    frostCenter: "#ffffff",
    frostEdge: "#e9ebef",
  },
  light: {
    surface: "#eceef2",
    track: "#c6c5c9",
    accent: "#3291FF",
    frostCenter: "#ffffff",
    frostEdge: "#e9ebef",
  },
} as const;

const SLIDER_OPTICS = {
  refraction: 37,
  restRefraction: 6,
  bevelWidth: 62,
  cornerRadius: 126,
  magnification: 0,
  dispersion: 0.12,
  blurCenter: 0.35,
  blurEdge: 2.2,
  frostBlur: 4,
  rimIntensity: 0.55,
  topReflection: 0.3,
  innerShading: 0.1,
  causticStrength: 0.08,
  shadowOpacity: 0.12,
  shadowSoftness: 34,
  shadowOffset: 22,
} as const;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function saturate(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function hexToRgb01(hex: string): [number, number, number] {
  const h = hex.replace("#", "").trim();
  const norm = h.length === 3 ? h.replace(/./g, "$&$&") : h.slice(0, 6);
  const n = Number.parseInt(norm, 16);
  if (!Number.isFinite(n)) return [0.09, 0.095, 0.11];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export interface LensDrawResult {
  readonly x: number;
  readonly y: number;
  readonly hx: number;
  readonly hy: number;
  readonly radius: number;
  readonly bevel: number;
  readonly refract: number;
  readonly mag: number;
  readonly disp: number;
  readonly blurCenter: number;
  readonly blurEdge: number;
  readonly frost: number;
  readonly rim: number;
  readonly caustic: number;
  readonly inner: number;
  readonly topRefl: number;
  readonly shadowOpacity: number;
  readonly shadowSoftness: number;
  readonly shadowOffset: number;
  readonly stretchX: number;
  readonly stretchY: number;
  readonly shiftX: number;
  readonly surfaceHex: string;
  readonly frostCenterHex: string;
  readonly frostEdgeHex: string;
  readonly fgHide?: number;
}

export function computePressedLens(press: number, scale = 0.88): Omit<
  LensDrawResult,
  "x" | "y" | "stretchX" | "stretchY" | "shiftX" | "surfaceHex" | "frostCenterHex" | "frostEdgeHex"
> {
  const s = Math.min(1, Math.max(SLIDER_DESIGN.REST.h / SLIDER_DESIGN.LENS.h, scale));
  const held = { w: SLIDER_DESIGN.LENS.w * s, h: SLIDER_DESIGN.LENS.h * s };
  const p = Math.max(-0.12, Math.min(1.15, press));
  const pc = saturate(press);
  const hx = lerp(SLIDER_DESIGN.REST.w / 2, held.w / 2, p);
  const hy = lerp(SLIDER_DESIGN.REST.h / 2, held.h / 2, p);
  const frost = 1 - pc;
  const clear = 1 - frost;
  return {
    hx,
    hy,
    radius: Math.min(lerp(SLIDER_DESIGN.REST.h / 2, SLIDER_OPTICS.cornerRadius, pc), Math.min(hx, hy) - 1),
    bevel: Math.max(lerp(SLIDER_DESIGN.REST.h * 0.42, SLIDER_OPTICS.bevelWidth * s, pc), 2),
    refract: lerp(SLIDER_OPTICS.restRefraction * s, SLIDER_OPTICS.refraction * s, pc) * lerp(0.06, 1, clear),
    mag: SLIDER_OPTICS.magnification * pc,
    disp: SLIDER_OPTICS.dispersion * clear,
    blurCenter: lerp(SLIDER_OPTICS.blurCenter, SLIDER_OPTICS.frostBlur, frost),
    blurEdge: lerp(SLIDER_OPTICS.blurEdge, SLIDER_OPTICS.frostBlur, frost),
    frost,
    rim: SLIDER_OPTICS.rimIntensity * lerp(0.04, 1, clear),
    caustic: SLIDER_OPTICS.causticStrength * clear,
    inner: SLIDER_OPTICS.innerShading * clear,
    topRefl: SLIDER_OPTICS.topReflection * clear,
    shadowOpacity: SLIDER_OPTICS.shadowOpacity * lerp(0.55, 1, pc) * clear,
    shadowSoftness: SLIDER_OPTICS.shadowSoftness * s * lerp(0.6, 1, pc),
    shadowOffset: SLIDER_OPTICS.shadowOffset * s * lerp(0.5, 1, pc),
  };
}

const SHADER_DPR_REF = 2.27;
const QUAD = new Float32Array([-1, 1, 0, 1, -1, -1, 0, 0, 1, 1, 1, 1, -1, -1, 0, 0, 1, -1, 1, 0, 1, 1, 1, 1]);

const VERTEX = `#version 300 es
in vec2 aPos;
in vec2 aUv;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Exact optical shader ported from bilalgursen/liquid-glass (MIT)
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

layout( std140 ) uniform Lens {
  vec2 uSize;
  float uUnit;
  vec2 uCenter;
  vec2 uStretch;
  vec2 uHalf;
  float uRadius;
  float uBevel;
  float uRefract;
  vec2 uShift;
  float uMag;
  float uDisp;
  float uBlurC;
  float uBlurE;
  float uBlurShift;
  vec3 uSurface;
  float uTopRefl;
  vec3 uFrostCenter;
  vec3 uFrostEdge;
  float uFrost;
  float uInner;
  vec2 uLightDir;
  float uLightMix;
  float uDevicePx;
  float uRim;
  float uCaustic;
  vec4 uLight;
  float uLensOn;
  float uFgHide;
  float uShSoft;
  float uShOff;
  float uShOp;
};
uniform sampler2D uBack;
uniform sampler2D uFront;

in vec2 vUv;
out vec4 outColor;

void main() {
  vec2 px = vec2( vUv.x, ( 1.0 - vUv.y ) ) * uSize;
  vec2 p = px / vec2( uUnit );
  vec2 st = vec2( vUv.x, vUv.y );
  vec4 base = texture( uBack, st );

  vec2 local = ( p - uCenter ) / uStretch;
  vec2 q = ( abs( local ) - uHalf ) + vec2( uRadius );
  float dist = ( length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) ) - uRadius;

  vec2 qH = ( abs( local ) - uHalf ) + vec2( uRadius );
  float h = sqrt( 1.0 - pow( 1.0 - pow( clamp( ( - ( ( length( max( qH, 0.0 ) ) + min( max( qH.x, qH.y ), 0.0 ) ) - uRadius ) ) / uBevel, 0.0, 1.0 ), 0.7142857142857143 ), 2.0 ) );
  vec2 qHx = ( abs( local + vec2( 1.25, 0.0 ) ) - uHalf ) + vec2( uRadius );
  vec2 qHy = ( abs( local + vec2( 0.0, 1.25 ) ) - uHalf ) + vec2( uRadius );
  float hX = sqrt( 1.0 - pow( 1.0 - pow( clamp( ( - ( ( length( max( qHx, 0.0 ) ) + min( max( qHx.x, qHx.y ), 0.0 ) ) - uRadius ) ) / uBevel, 0.0, 1.0 ), 0.7142857142857143 ), 2.0 ) );
  float hY = sqrt( 1.0 - pow( 1.0 - pow( clamp( ( - ( ( length( max( qHy, 0.0 ) ) + min( max( qHy.x, qHy.y ), 0.0 ) ) - uRadius ) ) / uBevel, 0.0, 1.0 ), 0.7142857142857143 ), 2.0 ) );
  vec3 normal = normalize( vec3( -( vec2( hX - h, hY - h ) / vec2( 1.25 ) ) * vec2( 42.0 ), 1.0 ) );
  float depth = clamp( 1.0 - h, 0.0, 1.0 );
  float edge = smoothstep( uBevel * 0.35, 0.0, -dist );

  vec2 qDx = ( abs( local + vec2( 1.25, 0.0 ) ) - uHalf ) + vec2( uRadius );
  vec2 qDy = ( abs( local + vec2( 0.0, 1.25 ) ) - uHalf ) + vec2( uRadius );
  vec2 rawDir = vec2(
    ( ( length( max( qDx, 0.0 ) ) + min( max( qDx.x, qDx.y ), 0.0 ) ) - uRadius ) - dist,
    ( ( length( max( qDy, 0.0 ) ) + min( max( qDy.x, qDy.y ), 0.0 ) ) - uRadius ) - dist
  );
  vec2 sdfDir = length( rawDir ) > 1e-5 ? normalize( rawDir ) : vec2( 0.0, -1.0 );

  vec2 refr = -( sdfDir * vec2( uRefract ) * vec2( pow( edge, 1.6 ) ) );
  vec2 origin = uCenter + uShift;
  vec2 magnified = local * vec2( 1.0 / ( uMag * h + 1.0 ) );
  float disp = uDisp * 0.35;
  float lod = max( mix( uBlurC, uBlurE, pow( edge, 1.3 ) ) + uBlurShift, 0.0 );

  vec2 atG = ( origin + magnified + refr ) * vec2( uUnit );
  vec2 uvG = clamp( vec2( atG.x / uSize.x, 1.0 - atG.y / uSize.y ), vec2( 0.0005 ), vec2( 0.9995 ) );
  vec2 atR = ( origin + magnified + refr * vec2( disp + 1.0 ) ) * vec2( uUnit );
  vec2 uvR = clamp( vec2( atR.x / uSize.x, 1.0 - atR.y / uSize.y ), vec2( 0.0005 ), vec2( 0.9995 ) );
  vec2 atB = ( origin + magnified + refr * vec2( 1.0 - disp ) ) * vec2( uUnit );
  vec2 uvB = clamp( vec2( atB.x / uSize.x, 1.0 - atB.y / uSize.y ), vec2( 0.0005 ), vec2( 0.9995 ) );

  vec4 texelR = textureLod( uBack, uvR, lod );
  vec4 texelG = textureLod( uBack, uvG, lod );
  vec4 texelB = textureLod( uBack, uvB, lod );

  vec3 glass = vec3(
    ( texelR.xyz + vec3( 1.0 - texelR.w ) * uSurface ).x,
    ( texelG.xyz + vec3( 1.0 - texelG.w ) * uSurface ).y,
    ( texelB.xyz + vec3( 1.0 - texelB.w ) * uSurface ).z
  );

  float nx = local.x / uHalf.x;
  glass = glass * pow( clamp( vec3( 1.0 ) - vec3( 1.0, 1.0, 0.72 ) * vec3( ( smoothstep( 0.75, -0.05, local.y / uHalf.y ) * ( nx * -0.12 + 1.0 ) * uTopRefl * 0.6 ) + 0.02 ), vec3( 0.0 ), vec3( 1.0 ) ), vec3( 0.45454545454545453 ) );

  glass = mix( glass, mix( uFrostCenter, uFrostEdge, pow( depth, 1.6 ) ), uFrost );

  float up = clamp( -sdfDir.y, 0.0, 1.0 );
  float left = clamp( -sdfDir.x, 0.0, 1.0 );
  float right = clamp( sdfDir.x, 0.0, 1.0 );
  float down = clamp( sdfDir.y, 0.0, 1.0 );
  glass = glass * vec3( pow( clamp( 1.0 - ( smoothstep( uBevel * -0.19, uBevel * -0.024, dist ) * ( up + left * 0.6 + right * 0.3 + down * 0.15 ) * uInner * 2.2 ), 0.0, 1.0 ), 0.45454545454545453 ) );
  glass = glass * vec3( pow( clamp( 1.0 - ( smoothstep( uBevel * -0.73, uBevel * -0.13, dist ) * left * uInner * 2.0 ), 0.0, 1.0 ), 0.45454545454545453 ) );
  glass = glass * vec3( pow( clamp( 1.0 - ( exp( -pow( ( dist + uBevel * 0.45 ) / ( uBevel * 0.26 ), 2.0 ) ) * ( right * 0.9 + up * 0.5 + left * 0.4 + down * 0.3 ) * uInner * 1.5 ), 0.0, 1.0 ), 0.45454545454545453 ) );

  float lightCos = dot( sdfDir, uLightDir );
  float facing = clamp( lightCos, 0.0, 1.0 );
  vec3 rimCol = mix( vec3( 1.0 ), mix( vec3( 0.82, 0.9, 1.08 ), vec3( 1.2, 0.95, 0.78 ), smoothstep( 0.1, -0.5, nx ) ), down * 0.6 );
  float away = clamp( -lightCos, 0.0, 1.0 );
  float lean = uLightMix * 0.4;
  rimCol = mix( rimCol, vec3( 0.12, 0.6, 1.2 ), mix( left, away, lean ) * 0.85 );
  float rimW = max( uDevicePx * 1.1, 1.0 );
  glass = glass + rimCol * vec3( ( smoothstep( rimW * 1.6, 0.0, abs( dist + rimW * 1.8 ) ) * mix( pow( right, 2.0 ) * exp( -pow( local.y / 30.0, 2.0 ) ) * 0.9 + pow( down, 2.0 ) * 0.2 + pow( left, 2.0 ) * 0.55, pow( facing, 2.0 ) * 0.9 + pow( away, 2.0 ) * 0.55, lean ) * uRim ) + ( pow( clamp( 1.0 - normal.z, 0.0, 1.0 ), 6.0 ) * mix( right, facing, lean ) * 0.02 ) );

  glass = glass + vec3( 1.0, 0.92, 0.86 ) * vec3( smoothstep( 0.72, 0.98, depth ) * down * uCaustic );
  glass = mix( glass, vec3( 1.0 ), uLight.w * max( 1.0 - length( ( p - uCenter ) - uLight.xy ) / max( uLight.z, 0.001 ), 0.0 ) );

  float aa = max( fwidth( dist ), 0.0001 );
  float mask = smoothstep( aa, -aa, dist ) * uLensOn;

  vec4 fgTexel = texture( uFront, st );
  vec4 fg = fgTexel * vec4( 1.0 - mask * ( 1.0 - uFrost ) * uFgHide );

  vec2 qNear = ( abs( local - vec2( 0.0, uShOff ) ) - uHalf ) + vec2( uRadius );
  vec2 qFar = ( abs( local - vec2( 0.0, uShOff * 1.6 ) ) - uHalf ) + vec2( uRadius );
  float keep = pow( clamp( 1.0 - ( clamp( ( ( ( 1.0 - smoothstep( -6.0, uShSoft, ( length( max( qNear, 0.0 ) ) + min( max( qNear.x, qNear.y ), 0.0 ) ) - uRadius ) ) * uShOp ) + ( ( 1.0 - smoothstep( -10.0, uShSoft * 1.5, ( length( max( qFar, 0.0 ) ) + min( max( qFar.x, qFar.y ), 0.0 ) ) - uRadius ) ) * uShOp ) ) * ( smoothstep( -0.1, 0.9, local.y / uHalf.y ) * 0.92 + 0.08 ) * smoothstep( -4.0, 14.0, dist ), 0.0, 0.85 ) * smoothstep( 0.0, 14.0, min( min( px.x, px.y ), min( uSize.x - px.x, uSize.y - px.y ) ) ) ) * uLensOn, 0.0, 1.0 ), 0.45454545454545453 );

  vec4 col = fg + mix( vec4( base.xyz * vec3( keep ), base.w + ( 1.0 - base.w ) * ( 1.0 - keep ) ), vec4( clamp( glass, vec3( 0.0 ), vec3( 1.0 ) ), 1.0 ), mask ) * vec4( 1.0 - fg.w );
  outColor = max( vec4( col.xyz, col.w ), 0.0 );
}
`;

const UNIFORMS = [
  "uSize",
  "uUnit",
  "uCenter",
  "uStretch",
  "uHalf",
  "uRadius",
  "uBevel",
  "uRefract",
  "uShift",
  "uMag",
  "uDisp",
  "uBlurC",
  "uBlurE",
  "uBlurShift",
  "uSurface",
  "uTopRefl",
  "uFrostCenter",
  "uFrostEdge",
  "uFrost",
  "uInner",
  "uLightDir",
  "uLightMix",
  "uDevicePx",
  "uRim",
  "uCaustic",
  "uLight",
  "uLensOn",
  "uFgHide",
  "uShSoft",
  "uShOff",
  "uShOp",
] as const;

export interface SharedGlassViewSpec {
  readonly width: number;
  readonly height: number;
  readonly unit: number;
  step(dt: number, reducedMotion: boolean): boolean;
  draw(bg: CanvasRenderingContext2D, fg: CanvasRenderingContext2D): LensDrawResult;
}

export interface SharedGlassViewHandle {
  invalidate(): void;
  dispose(): void;
}

interface InternalView {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly getSpec: () => SharedGlassViewSpec;
  readonly bgCanvas: HTMLCanvasElement;
  readonly fgCanvas: HTMLCanvasElement;
  bgTex: WebGLTexture | null;
  fgTex: WebGLTexture | null;
  devW: number;
  devH: number;
  dpr: number;
  dirty: boolean;
  lensX: number;
  lensY: number;
  aim: number;
  lightDir: [number, number];
}

interface SharedGlassRuntime {
  readonly supported: boolean;
  mount(canvas: HTMLCanvasElement, getSpec: () => SharedGlassViewSpec): SharedGlassViewHandle;
}

let cachedRuntime: SharedGlassRuntime | null = null;

function createSharedGlassRuntime(): SharedGlassRuntime {
  if (typeof document === "undefined") {
    return {
      supported: false,
      mount: () => ({ invalidate() {}, dispose() {} }),
    };
  }

  const glCanvas = document.createElement("canvas");
  const rawGl = glCanvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
  });

  if (rawGl === null) {
    return {
      supported: false,
      mount: () => ({ invalidate() {}, dispose() {} }),
    };
  }
  const gl: WebGL2RenderingContext = rawGl;

  const compile = (type: number, src: string): WebGLShader | null => {
    const sh = gl.createShader(type);
    if (sh === null) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };

  const vs = compile(gl.VERTEX_SHADER, VERTEX);
  const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (vs === null || fs === null || program === null) {
    return {
      supported: false,
      mount: () => ({ invalidate() {}, dispose() {} }),
    };
  }

  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, "aPos");
  gl.bindAttribLocation(program, 1, "aUv");
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return {
      supported: false,
      mount: () => ({ invalidate() {}, dispose() {} }),
    };
  }

  gl.useProgram(program);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, QUAD, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

  const blockIndex = gl.getUniformBlockIndex(program, "Lens");
  gl.uniformBlockBinding(program, blockIndex, 0);
  const indices = gl.getUniformIndices(program, [...UNIFORMS]);
  if (indices === null) {
    gl.deleteProgram(program);
    return {
      supported: false,
      mount: () => ({ invalidate() {}, dispose() {} }),
    };
  }
  const offsets = gl.getActiveUniforms(program, indices, gl.UNIFORM_OFFSET) as number[];
  const at = Object.fromEntries(UNIFORMS.map((name, i) => [name, (offsets[i] ?? 0) / 4])) as Record<
    (typeof UNIFORMS)[number],
    number
  >;
  const blockFloats = (gl.getActiveUniformBlockParameter(program, blockIndex, gl.UNIFORM_BLOCK_DATA_SIZE) as number) / 4;
  const block = new Float32Array(blockFloats);
  const ubo = gl.createBuffer();
  gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);
  gl.bufferData(gl.UNIFORM_BUFFER, block.byteLength, gl.DYNAMIC_DRAW);
  gl.uniform1i(gl.getUniformLocation(program, "uBack"), 0);
  gl.uniform1i(gl.getUniformLocation(program, "uFront"), 1);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);

  let glW = 0;
  let glH = 0;
  let raf = 0;
  let lastNow = 0;
  const views = new Set<InternalView>();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const pointer = { x: 0, y: 0, active: false, moved: false, mix: 0 };

  const wake = () => {
    if (raf === 0 && views.size > 0) {
      lastNow = 0;
      raf = window.requestAnimationFrame(tick);
    }
  };

  window.addEventListener(
    "pointermove",
    (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
      pointer.moved = true;
      wake();
    },
    { passive: true },
  );
  document.documentElement.addEventListener("pointerleave", () => {
    pointer.active = false;
    pointer.moved = true;
    wake();
  });

  function upload(tex: WebGLTexture | null, unit: number, layer: HTMLCanvasElement, mipmapped: boolean): WebGLTexture {
    gl.activeTexture(gl.TEXTURE0 + unit);
    let handle = tex;
    if (handle === null) {
      handle = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, handle);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmapped ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, handle);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, layer);
    if (mipmapped) gl.generateMipmap(gl.TEXTURE_2D);
    return handle;
  }

  function resizeView(v: InternalView, spec: SharedGlassViewSpec): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const devW = Math.max(2, Math.round(spec.width * dpr));
    const devH = Math.max(2, Math.round(spec.height * dpr));
    if (devW === v.devW && devH === v.devH && dpr === v.dpr) return;
    v.devW = devW;
    v.devH = devH;
    v.dpr = dpr;
    v.canvas.width = devW;
    v.canvas.height = devH;
    v.bgCanvas.width = devW;
    v.bgCanvas.height = devH;
    v.fgCanvas.width = devW;
    v.fgCanvas.height = devH;
  }

  function renderView(v: InternalView, spec: SharedGlassViewSpec): void {
    resizeView(v, spec);
    const bg = v.bgCanvas.getContext("2d");
    const fg = v.fgCanvas.getContext("2d");
    if (bg === null || fg === null) return;

    for (const ctx of [bg, fg]) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, v.devW, v.devH);
      ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    }

    const lens = spec.draw(bg, fg);
    v.bgTex = upload(v.bgTex, 0, v.bgCanvas, true);
    v.fgTex = upload(v.fgTex, 1, v.fgCanvas, false);

    v.lensX = lens.x;
    v.lensY = lens.y;

    const rect = v.canvas.getBoundingClientRect();
    const dx = pointer.x - (rect.left + v.lensX * spec.unit);
    const dy = pointer.y - (rect.top + v.lensY * spec.unit);
    const d = Math.hypot(dx, dy);
    if (d > 0.5) {
      const aim = Math.round(Math.atan2(dy, dx) * (360 / Math.PI));
      if (aim !== v.aim) {
        v.aim = aim;
        v.lightDir[0] = Math.cos((aim * Math.PI) / 360);
        v.lightDir[1] = Math.sin((aim * Math.PI) / 360);
      }
    }

    if (glW < v.devW || glH < v.devH) {
      glW = glCanvas.width = Math.max(glW, v.devW);
      glH = glCanvas.height = Math.max(glH, v.devH);
    }

    gl.viewport(0, glH - v.devH, v.devW, v.devH);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, v.bgTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, v.fgTex);

    const unitPx = spec.unit * v.dpr;
    block[at.uSize] = v.devW;
    block[at.uSize + 1] = v.devH;
    block[at.uUnit] = unitPx;
    block[at.uDevicePx] = 1 / Math.max(unitPx, 1e-4);
    block[at.uBlurShift] = Math.log2(Math.max(unitPx / SHADER_DPR_REF, 1e-3));
    block[at.uCenter] = lens.x;
    block[at.uCenter + 1] = lens.y;
    block[at.uHalf] = Math.max(lens.hx, 0.5);
    block[at.uHalf + 1] = Math.max(lens.hy, 0.5);
    block[at.uRadius] = Math.max(0, Math.min(lens.radius, Math.min(lens.hx, lens.hy) - 0.5));
    block[at.uBevel] = Math.max(lens.bevel, 1);
    block[at.uRefract] = lens.refract;
    block[at.uMag] = lens.mag;
    block[at.uDisp] = lens.disp;
    block[at.uBlurC] = lens.blurCenter;
    block[at.uBlurE] = lens.blurEdge;
    block[at.uFrost] = lens.frost;
    block[at.uRim] = lens.rim;
    block[at.uCaustic] = lens.caustic;
    block[at.uInner] = lens.inner;
    block[at.uTopRefl] = lens.topRefl;
    block[at.uShOp] = lens.shadowOpacity;
    block[at.uShSoft] = lens.shadowSoftness;
    block[at.uShOff] = lens.shadowOffset;
    block[at.uStretch] = lens.stretchX;
    block[at.uStretch + 1] = lens.stretchY;
    block[at.uShift] = lens.shiftX;
    block[at.uShift + 1] = 0;

    const surf = hexToRgb01(lens.surfaceHex);
    const fc = hexToRgb01(lens.frostCenterHex);
    const fe = hexToRgb01(lens.frostEdgeHex);
    block.set(surf, at.uSurface);
    block.set(fc, at.uFrostCenter);
    block.set(fe, at.uFrostEdge);
    block[at.uLensOn] = 1;
    block[at.uLightDir] = v.lightDir[0];
    block[at.uLightDir + 1] = v.lightDir[1];
    block[at.uLightMix] = pointer.mix;
    block[at.uLight] = 0;
    block[at.uLight + 1] = 0;
    block[at.uLight + 2] = 1;
    block[at.uLight + 3] = 0;
    block[at.uFgHide] = lens.fgHide ?? 0;

    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, block);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    v.ctx.clearRect(0, 0, v.devW, v.devH);
    v.ctx.drawImage(glCanvas, 0, 0, v.devW, v.devH, 0, 0, v.devW, v.devH);
  }

  function tick(now: number): void {
    raf = 0;
    const dt = lastNow === 0 ? 1 / 60 : Math.min((now - lastNow) / 1000, 1 / 30);
    lastNow = now;

    const mixTarget = pointer.active ? 1 : 0;
    const mixBefore = pointer.mix;
    pointer.mix = reducedMotion.matches
      ? mixTarget
      : pointer.mix + (mixTarget - pointer.mix) * Math.min(1, dt * 6);
    if (Math.abs(pointer.mix - mixTarget) < 0.002) pointer.mix = mixTarget;
    const relight = pointer.moved || pointer.mix !== mixBefore;
    pointer.moved = false;

    let running = pointer.mix !== mixTarget;
    for (const v of views) {
      const spec = v.getSpec();
      const moving = spec.step(dt, reducedMotion.matches);
      if (moving) running = true;
      if (v.dirty || moving || relight) {
        v.dirty = false;
        renderView(v, spec);
      }
    }

    if (running && views.size > 0) {
      raf = window.requestAnimationFrame(tick);
    }
  }

  return {
    supported: true,
    mount(canvas: HTMLCanvasElement, getSpec: () => SharedGlassViewSpec): SharedGlassViewHandle {
      const ctx = canvas.getContext("2d");
      if (ctx === null) {
        return { invalidate() {}, dispose() {} };
      }
      const bgCanvas = document.createElement("canvas");
      const fgCanvas = document.createElement("canvas");
      bgCanvas.width = 2;
      bgCanvas.height = 2;
      fgCanvas.width = 2;
      fgCanvas.height = 2;

      const view: InternalView = {
        canvas,
        ctx,
        getSpec,
        bgCanvas,
        fgCanvas,
        bgTex: null,
        fgTex: null,
        devW: 0,
        devH: 0,
        dpr: 1,
        dirty: true,
        lensX: 0,
        lensY: 0,
        aim: 9999,
        lightDir: [0, -1],
      };

      views.add(view);
      wake();

      return {
        invalidate(): void {
          view.dirty = true;
          wake();
        },
        dispose(): void {
          views.delete(view);
          if (view.bgTex !== null) gl.deleteTexture(view.bgTex);
          if (view.fgTex !== null) gl.deleteTexture(view.fgTex);
        },
      };
    },
  };
}

export function getSharedGlassRuntime(): SharedGlassRuntime {
  if (cachedRuntime === null) {
    cachedRuntime = createSharedGlassRuntime();
  }
  return cachedRuntime;
}
