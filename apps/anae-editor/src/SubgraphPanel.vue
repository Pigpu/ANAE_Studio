<script setup lang="ts">
import { computed, ref } from "vue";
import type { NodeInstance } from "../../../packages/contracts/src/index.ts";
import type { SubgraphDefinition } from "../../../packages/soundgraph/src/index.ts";
import type { SubgraphDefinitionFacts, SubgraphInstanceView } from "../../../packages/sdk/src/index.ts";

type PanelTab = "definitions" | "instances" | "edit";
interface EditingState {
  readonly id: string;
  readonly version: string;
  readonly draft: SubgraphDefinition;
}
interface NodeOption {
  readonly id: string;
  readonly label: string;
}
interface EndpointOption {
  readonly value: string;
  readonly label: string;
  readonly kind: "audio" | "control" | "event";
}
interface ParameterTargetOption {
  readonly value: string;
  readonly label: string;
  readonly parameter: {
    readonly id: string;
    readonly minimum: number;
    readonly maximum: number;
    readonly default: number;
    readonly unit: string;
  };
}
interface SampleRow {
  readonly localNodeId: string;
  readonly nodeLabel: string;
  readonly boundName?: string | undefined;
}

const props = defineProps<{
  tab: PanelTab;
  definitions: readonly SubgraphDefinition[];
  facts: readonly SubgraphDefinitionFacts[];
  instances: readonly SubgraphInstanceView[];
  editing?: EditingState | undefined;
  internalNodes?: readonly NodeOption[] | undefined;
  inputTargets?: readonly EndpointOption[] | undefined;
  outputTargets?: readonly EndpointOption[] | undefined;
  parameterTargets?: readonly ParameterTargetOption[] | undefined;
  sampleRows?: readonly SampleRow[] | undefined;
  message?: string | undefined;
}>();

const emit = defineEmits<{
  (event: "close"): void;
  (event: "update:tab", tab: PanelTab): void;
  (event: "enter", id: string, version: string): void;
  (event: "export-definition", definition: SubgraphDefinition): void;
  (event: "delete-definition", id: string, version: string): void;
  (event: "select-instance", nodeId: string): void;
  (event: "save-definition"): void;
  (event: "discard-definition"): void;
  (event: "add-port", payload: { kind: "audio" | "control" | "event"; direction: "input" | "output"; target: string; name: string }): void;
  (event: "remove-port", direction: "input" | "output", portId: string): void;
  (event: "add-parameter", payload: { target: string; id: string }): void;
  (event: "remove-parameter", parameterId: string): void;
  (event: "bind-sample", localNodeId: string): void;
  (event: "clear-sample", localNodeId: string): void;
}>();

const portKind = ref<"audio" | "control" | "event">("audio");
const portDirection = ref<"input" | "output">("input");
const portTarget = ref("");
const portName = ref("");
const parameterTarget = ref("");
const parameterId = ref("");

const factsByKey = computed(() => new Map(props.facts.map(fact => [`${fact.id}@${fact.version}`, fact])));
const targetOptions = computed(() => (portDirection.value === "input" ? props.inputTargets ?? [] : props.outputTargets ?? []));
const filteredTargets = computed(() => targetOptions.value.filter(option => option.kind === portKind.value));
const editingDraft = computed(() => props.editing?.draft);
const definitionRows = computed(() => props.definitions.map(definition => ({
  definition,
  facts: factsByKey.value.get(`${definition.id}@${definition.version}`),
  instances: props.instances.filter(instance => instance.definitionId === definition.id && instance.definitionVersion === definition.version).length,
})));
const nestedDependencies = computed(() => (editingDraft.value?.nodes ?? [])
  .filter((node: NodeInstance) => node.moduleId.startsWith("anae.subgraph."))
  .map((node: NodeInstance) => `${node.moduleId}@${node.moduleVersion}`));

function submitPort() {
  emit("add-port", { kind: portKind.value, direction: portDirection.value, target: portTarget.value, name: portName.value });
  portTarget.value = "";
  portName.value = "";
}
function submitParameter() {
  emit("add-parameter", { target: parameterTarget.value, id: parameterId.value });
  parameterTarget.value = "";
  parameterId.value = "";
}
/** 0.1.0 definitions use plain PortDefinition[]; show the frozen shape as text. */
function portTargets(port: unknown): readonly { readonly nodeId: string; readonly portId: string }[] {
  const targets = (port as { readonly targets?: unknown }).targets;
  return Array.isArray(targets) ? targets as { nodeId: string; portId: string }[] : [];
}
function portSource(port: unknown): { readonly nodeId: string; readonly portId: string } | undefined {
  return (port as { readonly source?: { nodeId: string; portId: string } }).source;
}
</script>

<template>
  <aside class="subgraph-panel" aria-label="子图面板">
    <header class="subgraph-panel-head">
      <div><div class="section-label">SUBGRAPH</div><h2>子图定义与实例</h2></div>
      <button type="button" class="subgraph-panel-close" aria-label="关闭子图面板" @click="emit('close')">关闭</button>
    </header>
    <div class="subgraph-tabs" role="tablist">
      <button type="button" role="tab" class="subgraph-tab" :class="{ active: tab === 'definitions' }" :aria-selected="tab === 'definitions'" @click="emit('update:tab', 'definitions')">定义（{{ definitions.length }}）</button>
      <button type="button" role="tab" class="subgraph-tab" :class="{ active: tab === 'instances' }" :aria-selected="tab === 'instances'" @click="emit('update:tab', 'instances')">实例（{{ instances.length }}）</button>
      <button type="button" role="tab" class="subgraph-tab" :class="{ active: tab === 'edit' }" :aria-selected="tab === 'edit'" :disabled="!editing" @click="emit('update:tab', 'edit')">编辑</button>
    </div>
    <p v-if="message" class="subgraph-panel-message" role="status">{{ message }}</p>

    <section v-if="tab === 'definitions'" class="subgraph-section">
      <p v-if="definitionRows.length === 0" class="subgraph-empty">还没有子图定义。框选节点后点「封装子图」，或点「导入子图」。</p>
      <div v-for="row in definitionRows" :key="`${row.definition.id}@${row.definition.version}`" class="subgraph-definition-row" :data-definition-key="`${row.definition.id}@${row.definition.version}`">
        <div class="subgraph-definition-main"><strong>{{ row.definition.id }}@{{ row.definition.version }}</strong><small>schema {{ row.facts?.schemaVersion }} · 输入 {{ row.facts?.inputPorts.length ?? 0 }} · 输出 {{ row.facts?.outputPorts.length ?? 0 }} · 参数 {{ row.facts?.parameters.length ?? 0 }} · 采样槽 {{ row.facts?.sampleAssetIds.length ?? 0 }} · 实例 {{ row.instances }}</small><small v-if="row.facts && row.facts.dependencies.length > 0">依赖 {{ row.facts.dependencies.map(dependency => `${dependency.id}@${dependency.version}`).join('、') }}</small></div>
        <div class="subgraph-definition-actions">
          <button type="button" class="enter-subgraph" @click="emit('enter', row.definition.id, row.definition.version)">进入内部编辑</button>
          <button type="button" class="export-definition" @click="emit('export-definition', row.definition)">导出定义</button>
          <button type="button" class="delete-definition" @click="emit('delete-definition', row.definition.id, row.definition.version)">删除定义</button>
        </div>
      </div>
    </section>

    <section v-if="tab === 'instances'" class="subgraph-section">
      <p v-if="instances.length === 0" class="subgraph-empty">当前主图没有子图实例。</p>
      <div v-for="instance in instances" :key="instance.callNodeId" class="subgraph-instance-row" :data-instance-id="instance.callNodeId">
        <div class="subgraph-instance-main"><strong>{{ instance.callNodeId }}</strong><small>{{ instance.definitionId }}@{{ instance.definitionVersion }} · 声层 {{ instance.layerId ?? '—' }}</small><small>公开参数 {{ Object.entries(instance.publicParameters).map(([key, value]) => `${key}=${value}`).join('、') || '无' }}</small><small>连线 入 {{ instance.incomingConnectionIds.length }} / 出 {{ instance.outgoingConnectionIds.length }}</small></div>
        <button type="button" class="select-instance" @click="emit('select-instance', instance.callNodeId)">选中节点</button>
      </div>
    </section>

    <section v-if="tab === 'edit'" class="subgraph-section">
      <template v-if="editing && editingDraft">
        <div class="subgraph-editing-head"><strong>{{ editing.id }}@{{ editing.version }} → 草稿</strong><small>退出保存会生成新版本，并显式升级主图实例。</small></div>

        <div class="subgraph-block">
          <h3>输入端口（{{ editingDraft.inputs.length }}）</h3>
          <div v-for="port in editingDraft.inputs" :key="`in-${port.id}`" class="subgraph-port-row" :data-port-id="port.id" data-direction="input">
            <span>{{ port.id }} · {{ port.kind }} · → {{ portTargets(port).map(target => `${target.nodeId}.${target.portId}`).join('、') || '（0.1.0 固定边界）' }}</span>
            <button type="button" class="remove-port" @click="emit('remove-port', 'input', port.id)">删除端口</button>
          </div>
          <div class="subgraph-port-form">
            <select v-model="portKind" aria-label="新端口类型"><option value="audio">audio</option><option value="control">control</option><option value="event">event</option></select>
            <select v-model="portDirection" aria-label="新端口方向" @change="portTarget = ''"><option value="input">输入</option><option value="output">输出</option></select>
            <select v-model="portTarget" aria-label="新端口内部目标"><option value="">选择内部{{ portDirection === 'input' ? '输入' : '输出' }}端点…</option><option v-for="option in filteredTargets" :key="option.value" :value="option.value">{{ option.label }}</option></select>
            <input v-model="portName" type="text" maxlength="40" placeholder="显示名（可选）" aria-label="新端口显示名">
            <button type="button" class="add-port" @click="submitPort">{{ portDirection === 'input' ? '新增输入端口' : '新增输出端口' }}</button>
          </div>
        </div>

        <div class="subgraph-block">
          <h3>输出端口（{{ editingDraft.outputs.length }}）</h3>
          <div v-for="port in editingDraft.outputs" :key="`out-${port.id}`" class="subgraph-port-row" :data-port-id="port.id" data-direction="output">
            <span>{{ port.id }} · {{ port.kind }} · ← {{ portSource(port)?.nodeId ?? '（0.1.0 固定边界）' }}.{{ portSource(port)?.portId ?? '' }}</span>
            <button type="button" class="remove-port" @click="emit('remove-port', 'output', port.id)">删除端口</button>
          </div>
          <small v-if="nestedDependencies.length > 0" class="subgraph-note">嵌套依赖：{{ nestedDependencies.join('、') }}</small>
        </div>

        <div class="subgraph-block">
          <h3>公开参数（{{ editingDraft.parameters.length }}）</h3>
          <div v-for="parameter in editingDraft.parameters" :key="`param-${parameter.id}`" class="subgraph-parameter-row" :data-parameter-id="parameter.id">
            <span>{{ parameter.id }} · {{ parameter.minimum }}–{{ parameter.maximum }} · 默认 {{ parameter.default }} · → {{ parameter.targets.map(target => `${target.nodeId}.${target.parameterId}`).join('、') }}</span>
            <button type="button" class="remove-parameter" @click="emit('remove-parameter', parameter.id)">删除参数</button>
          </div>
          <div class="subgraph-parameter-form">
            <select v-model="parameterTarget" aria-label="公开参数目标"><option value="">选择内部节点参数…</option><option v-for="option in parameterTargets ?? []" :key="option.value" :value="option.value">{{ option.label }}（{{ option.parameter.minimum }}–{{ option.parameter.maximum }}）</option></select>
            <input v-model="parameterId" type="text" maxlength="40" placeholder="公开参数 ID（可选）" aria-label="公开参数 ID">
            <button type="button" class="add-parameter" @click="submitParameter">新增公开参数</button>
          </div>
        </div>

        <div class="subgraph-block">
          <h3>内部采样（{{ sampleRows?.length ?? 0 }}）</h3>
          <div v-for="row in sampleRows ?? []" :key="`sample-${row.localNodeId}`" class="subgraph-sample-row" :data-local-node-id="row.localNodeId">
            <span>{{ row.nodeLabel }} · {{ row.boundName ?? '未绑定素材' }}</span>
            <button type="button" class="bind-sample" @click="emit('bind-sample', row.localNodeId)">绑定素材</button>
            <button type="button" class="clear-sample" @click="emit('clear-sample', row.localNodeId)">移除槽位</button>
          </div>
          <small v-if="(sampleRows?.length ?? 0) === 0" class="subgraph-note">在内部画布添加「采样播放器」后，这里可以绑定素材；退出保存会写 0.3.0 samples 槽位。</small>
        </div>

        <div class="subgraph-editing-actions">
          <button type="button" class="save-definition" @click="emit('save-definition')">退出并保存（新版本）</button>
          <button type="button" class="discard-definition" @click="emit('discard-definition')">放弃修改</button>
        </div>
      </template>
      <p v-else class="subgraph-empty">选择一份定义并进入内部编辑后，可在这里编辑端口、公开参数与内部采样。</p>
    </section>
  </aside>
</template>