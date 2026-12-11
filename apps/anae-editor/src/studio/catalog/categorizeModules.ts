import type { ModuleDefinition } from "../../../../../packages/anae-api-client/src/index.ts";

export type ModuleCategoryId =
  | "sources"
  | "filters"
  | "effects"
  | "dynamics"
  | "modulation"
  | "subgraphs"
  | "other";

export const CATEGORY_ORDER: readonly ModuleCategoryId[] = [
  "sources",
  "filters",
  "effects",
  "dynamics",
  "modulation",
  "subgraphs",
  "other",
];

export interface CategorizedModuleGroup {
  readonly id: ModuleCategoryId;
  readonly modules: readonly ModuleDefinition[];
}

/**
 * Dynamically infers a module's category from its port topology, ID semantics,
 * and description — never hardcoding module counts or fixed allow-lists.
 */
export function inferModuleCategory(def: ModuleDefinition): ModuleCategoryId {
  if (def.id.startsWith("anae.subgraph.")) return "subgraphs";

  const hasAudioIn = def.inputs.some((p) => p.kind === "audio");
  const hasAudioOut = def.outputs.some((p) => p.kind === "audio");
  const hasControlOut = def.outputs.some((p) => p.kind === "control");
  const hasEventOut = def.outputs.some((p) => p.kind === "event");
  const hasEventIn = def.inputs.some((p) => p.kind === "event");

  // Pure control or event generators (e.g. LFO, event-source)
  if ((hasControlOut || hasEventOut) && !hasAudioOut) return "modulation";

  // Audio generators without audio inputs (oscillators, noise, sample players)
  if (!hasAudioIn && hasAudioOut) return "sources";

  // Audio processors gated/triggered by events (e.g. gate)
  if (hasAudioIn && hasEventIn) return "modulation";

  if (hasAudioIn && hasAudioOut) {
    const text = `${def.id} ${def.description}`.toLowerCase();
    if (/(lowpass|highpass|bandpass|notch|filter|\beq\b|parametric|resonator|formant)/.test(text)) {
      return "filters";
    }
    if (/(delay|reverb|distort|saturat|chorus|flanger|phaser|pan|stereo|widener|echo|bitcrush)/.test(text)) {
      return "effects";
    }
    if (/(gain|compress|limit|mix|route|bus|level|amp|attenuat|normalize)/.test(text)) {
      return "dynamics";
    }
  }

  return "other";
}

export function primarySignalKindForModule(def: ModuleDefinition): "audio" | "control" | "event" {
  const outputKinds = def.outputs.map((p) => p.kind);
  if (outputKinds.includes("control")) return "control";
  if (outputKinds.includes("event")) return "event";
  const inputKinds = def.inputs.map((p) => p.kind);
  if (inputKinds.includes("event") && !outputKinds.includes("audio")) return "event";
  return "audio";
}

/** Deduplicates versioned module entries (keeping latest entry per ID) and groups them dynamically. */
export function categorizeModules(modules: readonly ModuleDefinition[]): readonly CategorizedModuleGroup[] {
  const latestById = new Map<string, ModuleDefinition>();
  for (const mod of modules) {
    latestById.set(mod.id, mod);
  }

  const buckets = new Map<ModuleCategoryId, ModuleDefinition[]>();
  for (const cat of CATEGORY_ORDER) {
    buckets.set(cat, []);
  }

  for (const mod of latestById.values()) {
    const cat = inferModuleCategory(mod);
    buckets.get(cat)?.push(mod);
  }

  const groups: CategorizedModuleGroup[] = [];
  for (const cat of CATEGORY_ORDER) {
    const list = buckets.get(cat);
    if (list !== undefined && list.length > 0) {
      groups.push({ id: cat, modules: list });
    }
  }
  return groups;
}
