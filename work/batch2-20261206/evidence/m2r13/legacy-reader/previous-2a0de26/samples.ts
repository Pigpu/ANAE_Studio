import type { DecodedSample } from "../../../packages/renderer-webaudio/src/index.ts";

/**
 * In-session sample assets. A node references an asset by the numeric handle in
 * its `sampleId` parameter, so the public graph contract needs no new fields.
 * The raw file bytes are kept byte for byte next to the decoded audio.
 */
export interface SampleAsset {
  readonly handle: number;
  /** SHA-256 of the original bytes; the identity used by project bindings. */
  readonly assetId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: ArrayBuffer;
  readonly sampleRate: number;
  readonly durationSeconds: number;
  readonly channels: readonly Float32Array[];
}

/** Persisted binding metadata: one node references one sample identity. */
export interface SampleBinding {
  readonly assetId: string;
  readonly name: string;
  readonly sampleRate: number;
  readonly durationSeconds: number;
  readonly channels: number;
}

export function bindingFor(asset: SampleAsset): SampleBinding {
  return {
    assetId: asset.assetId,
    name: asset.name,
    sampleRate: asset.sampleRate,
    durationSeconds: asset.durationSeconds,
    channels: asset.channels.length,
  };
}

const assets = new Map<number, SampleAsset>();
let nextHandle = 1;

export function listSamples(): readonly SampleAsset[] {
  return [...assets.values()];
}

export function findSample(handle: number): SampleAsset | undefined {
  return assets.get(handle);
}

export function findSampleByAssetId(assetId: string): SampleAsset | undefined {
  for (const asset of assets.values()) if (asset.assetId === assetId) return asset;
  return undefined;
}

/** The lookup the renderer uses; a missing handle reports as a missing sample. */
export function resolveSample(handle: number): DecodedSample | undefined {
  const asset = assets.get(handle);
  if (asset === undefined) return undefined;
  return { sampleRate: asset.sampleRate, channels: asset.channels, durationSeconds: asset.durationSeconds };
}

async function assetIdOf(bytes: ArrayBuffer): Promise<string> {
  try {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes.slice(0));
    return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
  } catch {
    // Some embedded browsers expose no SubtleCrypto. Keep a deterministic
    // content fingerprint so deduplication and bindings still work locally.
    let first = 2166136261;
    let second = 2246822519;
    const view = new Uint8Array(bytes);
    for (const value of view) {
      first = Math.imul(first ^ value, 16777619) >>> 0;
      second = Math.imul(second ^ value, 3266489917) >>> 0;
    }
    return `local-${first.toString(16).padStart(8, "0")}${second.toString(16).padStart(8, "0")}${view.length.toString(16)}`;
  }
}

export type ImportResult =
  | { ok: true; asset: SampleAsset }
  | { ok: false; error: string };

/** Read the sample rate from a RIFF/WAVE header so WAV imports keep their rate. */
export function wavSampleRate(bytes: ArrayBuffer): number | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes);
  const tag = (offset: number) => String.fromCharCode(
    view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3),
  );
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  const rate = view.getUint32(24, true);
  return Number.isFinite(rate) && rate >= 8000 && rate <= 192000 ? rate : null;
}

export interface ProjectAssetInput {
  readonly assetId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: ArrayBuffer;
}

interface DecodedData {
  sampleRate: number;
  durationSeconds: number;
  channels: Float32Array[];
}

async function decodeSampleBytes(bytes: ArrayBuffer, name: string): Promise<{ ok: true; data: DecodedData } | { ok: false; error: string }> {
  if (bytes.byteLength === 0) return { ok: false, error: "文件是空的，没有可导入的声音。" };
  // decodeAudioData hands the buffer to the decoder, so decode a copy and keep
  // the original bytes for the project. Decoding at the WAV's own rate avoids a
  // resample on import; other formats use the default rate.
  const copy = bytes.slice(0);
  const decodeRate = wavSampleRate(bytes) ?? 48000;
  const context = new OfflineAudioContext(2, 1, decodeRate);
  let buffer: AudioBuffer;
  try {
    buffer = await context.decodeAudioData(copy);
  } catch {
    return { ok: false, error: `${name} 不是可解码的 WAV 或 MP3。` };
  }
  if (buffer.length === 0 || buffer.duration <= 0) {
    return { ok: false, error: `${name} 解码后没有任何音频。` };
  }
  return {
    ok: true,
    data: {
      sampleRate: buffer.sampleRate,
      durationSeconds: buffer.duration,
      channels: Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index).slice()),
    },
  };
}

/**
 * Decode one file into an asset. Anything that fails leaves the registry
 * untouched, so a bad file cannot half-import.
 */
export async function importSample(file: File): Promise<ImportResult> {
  if (file.size === 0) return { ok: false, error: "文件是空的，没有可导入的声音。" };
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return { ok: false, error: "无法读取所选文件。" };
  }
  if (bytes.byteLength === 0) return { ok: false, error: "文件是空的，没有可导入的声音。" };
  const assetId = await assetIdOf(bytes);
  const existing = findSampleByAssetId(assetId);
  if (existing !== undefined) return { ok: true, asset: existing };
  const decoded = await decodeSampleBytes(bytes, file.name);
  if (!decoded.ok) return decoded;
  const asset: SampleAsset = {
    handle: nextHandle++,
    assetId,
    name: file.name,
    mimeType: file.type || (file.name.toLowerCase().endsWith(".mp3") ? "audio/mpeg" : "audio/wav"),
    bytes,
    sampleRate: decoded.data.sampleRate,
    durationSeconds: decoded.data.durationSeconds,
    channels: decoded.data.channels,
  };
  assets.set(asset.handle, asset);
  return { ok: true, asset };
}

export interface LoadedProjectAssets {
  /** Assets created by this call. */
  readonly assets: readonly SampleAsset[];
  /** Declared `assetId` → the session asset that actually holds those bytes. */
  readonly resolved: ReadonlyMap<string, SampleAsset>;
  /** Declared ids replaced by the content id (candidate v4 placeholder compatibility). */
  readonly remapped: readonly { readonly from: string; readonly name: string; readonly to: string }[];
}

export type LoadAssetsResult =
  | ({ ok: true } & LoadedProjectAssets)
  | { ok: false; error: string };

function sameBytes(left: ArrayBuffer, right: ArrayBuffer): boolean {
  if (left.byteLength !== right.byteLength) return false;
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}

/**
 * Prepare every embedded project asset before touching the registry. Cache
 * reuse is decided by the asset bytes, never by the declared id alone: a hit
 * only reuses the cached entry when its bytes are identical. v1/v2 require the
 * declared id to equal the content hash; the candidate v4 entry accepts a
 * placeholder id by registering the asset under its content hash and reporting
 * the remapping, so the caller can update that file's in-memory bindings.
 *
 * A hash mismatch, decode failure, empty payload or conflicting bytes leave the
 * current session assets and the open project untouched.
 */
export async function loadProjectAssets(
  inputs: readonly ProjectAssetInput[],
  options: { readonly verifyAssetId?: boolean } = {},
): Promise<LoadAssetsResult> {
  const verifyAssetId = options.verifyAssetId !== false;
  // One decode per distinct content; every declared id keeps its own resolution.
  const pending = new Map<string, { input: ProjectAssetInput; data: DecodedData }>();
  const wanted: Array<{
    declaredId: string;
    name: string;
    contentId: string;
    cached?: SampleAsset;
  }> = [];
  for (const input of inputs) {
    const contentId = await assetIdOf(input.bytes);
    if (verifyAssetId && contentId !== input.assetId) {
      return { ok: false, error: `素材 ${input.name} 的内容校验失败。` };
    }
    const cached = findSampleByAssetId(input.assetId);
    if (cached !== undefined) {
      if (sameBytes(cached.bytes, input.bytes)) {
        wanted.push({ declaredId: input.assetId, name: input.name, contentId, cached });
        continue;
      }
      if (verifyAssetId) {
        return { ok: false, error: `素材 ${input.name} 与当前会话中的同名素材内容不同。` };
      }
      // Candidate v4 placeholder id: fall through and register the bytes under
      // their own content id instead of reusing the wrong cached asset.
    }
    const byContent = findSampleByAssetId(contentId);
    if (byContent !== undefined) {
      wanted.push({ declaredId: input.assetId, name: input.name, contentId, cached: byContent });
      continue;
    }
    if (!pending.has(contentId)) {
      const decoded = await decodeSampleBytes(input.bytes, input.name);
      if (!decoded.ok) return decoded;
      pending.set(contentId, { input, data: decoded.data });
    }
    wanted.push({ declaredId: input.assetId, name: input.name, contentId });
  }
  const created: SampleAsset[] = [];
  const byContent = new Map<string, SampleAsset>();
  const resolved = new Map<string, SampleAsset>();
  const remapped: Array<{ from: string; name: string; to: string }> = [];
  const ensureAsset = (contentId: string): SampleAsset => {
    const existing = byContent.get(contentId);
    if (existing !== undefined) return existing;
    const source = pending.get(contentId)!;
    const asset: SampleAsset = {
      handle: nextHandle++,
      assetId: verifyAssetId ? source.input.assetId : contentId,
      name: source.input.name,
      mimeType: source.input.mimeType,
      bytes: source.input.bytes,
      sampleRate: source.data.sampleRate,
      durationSeconds: source.data.durationSeconds,
      channels: source.data.channels,
    };
    assets.set(asset.handle, asset);
    created.push(asset);
    byContent.set(contentId, asset);
    return asset;
  };
  for (const entry of wanted) {
    const asset = entry.cached ?? ensureAsset(entry.contentId);
    // M2-R-05f: every declared id resolves, even when several ids share bytes.
    resolved.set(entry.declaredId, asset);
    if (asset.assetId !== entry.declaredId) {
      remapped.push({ from: entry.declaredId, name: entry.name, to: asset.assetId });
    }
  }
  return { ok: true, assets: created, resolved, remapped };
}

/** Drop every asset, used when a test or a fresh session needs a clean slate. */
export function clearSamples(): void {
  assets.clear();
  nextHandle = 1;
}

/** How many assets this session holds; used by the asset-identity regression. */
export function sampleCount(): number {
  return assets.size;
}