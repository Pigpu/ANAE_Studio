import type { NodeDefinition } from "../../../packages/contracts/src/index.ts";

export type ModuleCategory = "声源" | "信号处理" | "路由与混音" | "其他";

export interface ModuleDisplay {
  name: string;
  hint: string;
  category: ModuleCategory;
  idPrefix: string;
}

export const moduleCategoryOrder: readonly ModuleCategory[] = ["声源", "信号处理", "路由与混音", "其他"];

const display: Record<string, ModuleDisplay> = {
  "anae.sine": { name: "正弦波振荡器", hint: "产生声音", category: "声源", idPrefix: "osc" },
  "anae.triangle": { name: "三角波振荡器", hint: "柔和，谐波较少", category: "声源", idPrefix: "tri" },
  "anae.square": { name: "方波振荡器", hint: "明亮，奇次谐波丰富", category: "声源", idPrefix: "sq" },
  "anae.sawtooth": { name: "锯齿波振荡器", hint: "明亮，谐波连续", category: "声源", idPrefix: "saw" },
  "anae.white-noise": { name: "白噪声", hint: "均匀覆盖全频段", category: "声源", idPrefix: "white" },
  "anae.pink-noise": { name: "粉红噪声", hint: "低频更多，频谱平缓", category: "声源", idPrefix: "pink" },
  "anae.lowpass": { name: "低通滤波", hint: "削弱截止频率以上", category: "信号处理", idPrefix: "lp" },
  "anae.highpass": { name: "高通滤波", hint: "削弱截止频率以下", category: "信号处理", idPrefix: "hp" },
  "anae.bandpass": { name: "带通滤波", hint: "保留中心频率附近", category: "信号处理", idPrefix: "bp" },
  "anae.notch": { name: "陷波滤波", hint: "削弱中心频率附近", category: "信号处理", idPrefix: "notch" },
  "anae.gain": { name: "增益", hint: "调整声音大小", category: "信号处理", idPrefix: "gain" },
  "anae.mixer": { name: "混音器", hint: "合并多路声音", category: "路由与混音", idPrefix: "mix" },
};

export function moduleDisplayFor(id: string): ModuleDisplay {
  return display[id] ?? { name: id, hint: "未分类模块", category: "其他", idPrefix: "node" };
}

export function moduleName(id: string): string {
  return moduleDisplayFor(id).name;
}

export function moduleHint(id: string): string {
  return moduleDisplayFor(id).hint;
}

export function moduleIdPrefix(id: string): string {
  return moduleDisplayFor(id).idPrefix;
}

export interface ModuleGroup {
  title: ModuleCategory;
  modules: NodeDefinition[];
}

export function groupModules(modules: readonly NodeDefinition[]): ModuleGroup[] {
  const groups = new Map<ModuleCategory, NodeDefinition[]>();
  for (const definition of modules) {
    const category = moduleDisplayFor(definition.id).category;
    const group = groups.get(category);
    if (group) group.push(definition);
    else groups.set(category, [definition]);
  }
  return moduleCategoryOrder
    .filter(category => groups.has(category))
    .map(title => ({ title, modules: groups.get(title)! }));
}