<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import type { AudioEngine, NodeDefinition, SoundGraph } from "../../../packages/contracts/src/index.ts";

const props = defineProps<{ graph: SoundGraph; engine: Pick<AudioEngine, "listModules" | "describeModule"> }>();
const catalogue = shallowRef<readonly NodeDefinition[]>([]);
const definition = shallowRef<NodeDefinition>();
const selectedId = ref("osc");
const names: Readonly<Record<string, string>> = {
  "anae.sine": "正弦波振荡器",
  "lab.triangle": "三角波振荡器",
  "anae.gain": "增益",
};

const signalPath = computed(() => {
  const nodes = new Map(props.graph.nodes.map((node) => [node.id, node]));
  const chain = [];
  let id = props.graph.output?.nodeId;
  while (id !== undefined) {
    const node = nodes.get(id);
    if (node === undefined) break;
    nodes.delete(id);
    chain.unshift(node);
    id = props.graph.connections.find((connection) => connection.to.nodeId === id)?.from.nodeId;
  }
  return chain;
});
const selectedNode = computed(() => signalPath.value.find((node) => node.id === selectedId.value) ?? signalPath.value[0]);

watch(() => props.engine, async (engine, _, onCleanup) => {
  let active = true;
  onCleanup(() => { active = false; });
  const result = await engine.listModules();
  if (active && result.ok) catalogue.value = result.value;
}, { immediate: true });

watch(() => [props.engine, selectedNode.value?.moduleId, selectedNode.value?.moduleVersion] as const,
  async ([engine, id, version], _, onCleanup) => {
    definition.value = undefined;
    if (id === undefined || version === undefined) return;
    let active = true;
    onCleanup(() => { active = false; });
    const result = await engine.describeModule(id, version);
    if (active && result.ok) definition.value = result.value;
  }, { immediate: true },
);
</script>

<template>
  <section aria-labelledby="graph-heading">
    <h2 id="graph-heading">声音图</h2>
    <div class="signal-path" aria-label="声音流向">
      <template v-for="(node, index) in signalPath" :key="node.id">
        <span v-if="index > 0" aria-label="连到">→</span>
        <button type="button" :aria-pressed="node.id === selectedNode?.id" @click="selectedId = node.id">
          {{ names[node.moduleId] ?? node.moduleId }}
        </button>
      </template>
      <template v-if="signalPath.length">
        <span aria-label="连到">→</span>
        <span class="output">输出</span>
      </template>
    </div>

    <div v-if="definition" class="node-info" aria-label="节点详情">
      <p><strong>{{ names[definition.id] ?? definition.id }}</strong> · {{ definition.id }} · {{ definition.version }}</p>
      <p>{{ definition.description }}</p>
      <p>输入端口 {{ definition.inputs.map((port) => port.id).join("、") || "无" }} · 输出端口 {{ definition.outputs.map((port) => port.id).join("、") || "无" }}</p>
      <ul v-if="definition.parameters.length">
        <li v-for="parameter in definition.parameters" :key="parameter.id">
          {{ parameter.id }} {{ selectedNode?.parameters[parameter.id] ?? parameter.default }} {{ parameter.unit }}（范围 {{ parameter.minimum }}–{{ parameter.maximum }}）
        </li>
      </ul>
    </div>
    <details>
      <summary>已注册模块（{{ catalogue.length }}）</summary>
      <ul>
        <li v-for="module in catalogue" :key="`${module.id}@${module.version}`">
          {{ names[module.id] ?? module.id }} · {{ module.version }}
        </li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
.signal-path { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
.signal-path button, .output { padding: 0.55rem 0.7rem; border: 1px solid #687380; border-radius: 0.25rem; }
.signal-path button { background: #fff; }
.signal-path button[aria-pressed="true"] { border-color: #1a5a9e; background: #e9f3ff; }
.output { background: #f1f1f1; }
.node-info { margin-top: 0.75rem; }
.node-info p { margin: 0.35rem 0; }
</style>
