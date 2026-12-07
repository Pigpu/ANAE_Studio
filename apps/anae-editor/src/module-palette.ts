import type { NodeDefinition } from "../../../packages/contracts/src/index.ts";

export type ModuleCategory = "声源" | "信号处理" | "调制" | "路由与混音" | "其他";

export interface ModuleDisplay {
  name: string;
  hint: string;
  category: ModuleCategory;
  idPrefix: string;
}

export const moduleCategoryOrder: readonly ModuleCategory[] = ["声源", "信号处理", "调制", "路由与混音", "其他"];

const display: Record<string, ModuleDisplay> = {
  "anae.sine": { name: "正弦波振荡器", hint: "产生声音", category: "声源", idPrefix: "osc" },
  "anae.subgraph.energy-pulse": { name: "能量脉冲（试用）", hint: "可调音高和强度的子图声源", category: "声源", idPrefix: "pulse" },
  "anae.fm": { name: "FM 合成器", hint: "用调制器改变音色", category: "声源", idPrefix: "fm" },
  "anae.triangle": { name: "三角波振荡器", hint: "柔和，谐波较少", category: "声源", idPrefix: "tri" },
  "anae.square": { name: "方波振荡器", hint: "明亮，奇次谐波丰富", category: "声源", idPrefix: "sq" },
  "anae.sawtooth": { name: "锯齿波振荡器", hint: "明亮，谐波连续", category: "声源", idPrefix: "saw" },
  "anae.white-noise": { name: "白噪声", hint: "均匀覆盖全频段", category: "声源", idPrefix: "white" },
  "anae.pink-noise": { name: "粉红噪声", hint: "低频更多，频谱平缓", category: "声源", idPrefix: "pink" },
  "anae.noise-burst": { name: "噪声脉冲", hint: "产生一次短促撞击，可接共振节点", category: "声源", idPrefix: "burst" },
  "anae.lowpass": { name: "低通滤波", hint: "削弱截止频率以上", category: "信号处理", idPrefix: "lp" },
  "anae.highpass": { name: "高通滤波", hint: "削弱截止频率以下", category: "信号处理", idPrefix: "hp" },
  "anae.bandpass": { name: "带通滤波", hint: "保留中心频率附近", category: "信号处理", idPrefix: "bp" },
  "anae.notch": { name: "陷波滤波", hint: "削弱中心频率附近", category: "信号处理", idPrefix: "notch" },
  "anae.parametric-eq": { name: "参数均衡", hint: "提升或压低所选频段", category: "信号处理", idPrefix: "eq" },
  "anae.distortion": { name: "失真", hint: "硬削波，谐波更丰富", category: "信号处理", idPrefix: "dist" },
  "anae.saturation": { name: "饱和", hint: "软限幅，谐波更柔和", category: "信号处理", idPrefix: "sat" },
  "anae.delay": { name: "延迟", hint: "可调时间的回声", category: "信号处理", idPrefix: "delay" },
  "anae.reverb": { name: "混响", hint: "可调尾音长度的空间效果", category: "信号处理", idPrefix: "verb" },
  "anae.modal-resonator": { name: "模态共振", hint: "短促激励变成金属余响", category: "信号处理", idPrefix: "modal" },
  "anae.compressor": { name: "压缩器", hint: "缩小强弱差距", category: "信号处理", idPrefix: "comp" },
  "anae.limiter": { name: "限幅器", hint: "限制样本峰值", category: "信号处理", idPrefix: "limit" },
  "anae.gain": { name: "增益", hint: "调整声音大小", category: "信号处理", idPrefix: "gain" },
  "anae.sample-player": { name: "采样播放器", hint: "播放导入的 WAV 或 MP3", category: "声源", idPrefix: "sample" },
  "anae.pan": { name: "声像", hint: "把声音放到左右位置", category: "信号处理", idPrefix: "pan" },
  "anae.gate": { name: "门控", hint: "按时间线开合声音", category: "调制", idPrefix: "gate" },
  "anae.lfo": { name: "LFO 低频振荡器", hint: "周期性改变可调参数", category: "调制", idPrefix: "lfo" },
  "anae.mixer": { name: "混音器", hint: "合并多路声音", category: "路由与混音", idPrefix: "mix" },
};

/**
 * M2-R-10: one module ID may have several registered versions with different
 * behaviour (anae.sample-player 0.1.0 is render-start material, 0.2.0 adds
 * start/stop events and looping). The palette keys displays by `id@version` for
 * those cases only; every unlisted version keeps the module-level display.
 */
const versionDisplay: Record<string, Partial<ModuleDisplay>> = {
  "anae.sample-player@0.2.0": {
    name: "采样播放器（事件起停）",
    hint: "用 start/stop 事件控制播放，可循环",
  },
};

const fallbackDisplay: ModuleDisplay = { name: "", hint: "未分类模块", category: "其他", idPrefix: "node" };

export function moduleDisplayFor(id: string, version?: string): ModuleDisplay {
  const base = display[id];
  if (base === undefined) return { ...fallbackDisplay, name: id };
  if (version === undefined) return base;
  const override = versionDisplay[`${id}@${version}`];
  return override === undefined ? base : { ...base, ...override };
}

export function moduleName(id: string): string {
  return moduleDisplayFor(id).name;
}

export function moduleHint(id: string, version?: string): string {
  return moduleDisplayFor(id, version).hint;
}

export function moduleIdPrefix(id: string): string {
  return moduleDisplayFor(id).idPrefix;
}

/**
 * Display name of one registered definition. Two versions of the same module
 * can carry different names, so list entries and node titles must pass the
 * definition's version rather than only its ID.
 */
export function moduleLabel(module: Pick<NodeDefinition, "id" | "version">): string {
  return moduleDisplayFor(module.id, module.version).name;
}

/** Version marker for tooltips and probe assertions. */
export function moduleVersionLabel(module: Pick<NodeDefinition, "id" | "version">): string {
  return `${module.id}@${module.version}`;
}

export interface ModuleGroup {
  title: ModuleCategory;
  modules: NodeDefinition[];
}

export function groupModules(modules: readonly NodeDefinition[]): ModuleGroup[] {
  const groups = new Map<ModuleCategory, NodeDefinition[]>();
  for (const definition of modules) {
    const category = moduleDisplayFor(definition.id, definition.version).category;
    const group = groups.get(category);
    if (group) group.push(definition);
    else groups.set(category, [definition]);
  }
  return moduleCategoryOrder
    .filter(category => groups.has(category))
    .map(title => ({ title, modules: groups.get(title)! }));
}