<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from "vue";
import {
  localAgentPath, localModelSettingsPath, type LocalModelSettings, type ModelProviderKey,
} from "../../../packages/agent-client/src/local-model-settings.ts";

defineProps<{ disabled: boolean }>();
const emit = defineEmits<{ connect: [endpoint: string, explicit: boolean] }>();
const settings = shallowRef<LocalModelSettings>();
const dialog = ref<HTMLDialogElement>();
const provider = ref<ModelProviderKey>("qwen");
const model = ref("");
const apiKey = ref("");
const remember = ref(true);
const busy = ref(false);
const notice = ref("");
const error = ref("");

const providerName = computed(() => (provider.value === "qwen" ? "阿里云百炼 · 北京" : "DeepSeek · 官方端点"));
const activeProfile = computed(() => settings.value?.profiles[provider.value]);
const switchingOnly = computed(() => settings.value !== undefined
  && provider.value !== settings.value.provider && activeProfile.value?.configured === true
  && apiKey.value.trim() === "" && model.value === activeProfile.value.model);

function loadForm(value: LocalModelSettings) {
  settings.value = value;
  provider.value = value.provider;
  model.value = value.model;
  remember.value = value.canRemember && (!value.configured || value.remembered);
  apiKey.value = "";
}

onMounted(async () => {
  try {
    const response = await fetch(localModelSettingsPath, { cache: "no-store" });
    if (!response.ok || !response.headers.get("content-type")?.startsWith("application/json")) return;
    const value = await response.json() as LocalModelSettings;
    if (value.provider !== "qwen" && value.provider !== "deepseek") return;
    loadForm(value);
    if (value.configured) emit("connect", `${location.origin}${localAgentPath}`, false);
  } catch {
    // The standalone editor also runs without the optional local settings service.
  }
});

function open() {
  if (!settings.value) return;
  loadForm(settings.value);
  notice.value = "";
  error.value = "";
  dialog.value?.showModal();
}

function chooseProvider(next: ModelProviderKey) {
  provider.value = next;
  apiKey.value = "";
  const profile = settings.value?.profiles[next];
  if (profile !== undefined) model.value = profile.model;
  notice.value = "";
  error.value = "";
}

async function update(forget = false) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = forget ? "正在清除密钥…" : switchingOnly.value ? "正在切换模型服务…" : "正在测试连接…";
  try {
    const body = forget
      ? undefined
      : switchingOnly.value
        ? { provider: provider.value }
        : { provider: provider.value, model: model.value, apiKey: apiKey.value, remember: remember.value };
    const response = await fetch(localModelSettingsPath, forget ? { method: "DELETE" } : {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const value = await response.json() as LocalModelSettings & { message?: string };
    if (!response.ok) throw new Error(value.message ?? "模型设置未保存。");
    loadForm(value);
    notice.value = forget ? "已清除密钥。" : switchingOnly.value ? "已切换模型服务。" : "连接成功，模型设置已保存。";
    if (!forget && (value.configured || switchingOnly.value)) emit("connect", `${location.origin}${localAgentPath}`, true);
  } catch (failure) {
    notice.value = "";
    error.value = failure instanceof Error ? failure.message : "无法更新模型设置。";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <template v-if="settings">
    <button type="button" class="model-settings-button" :disabled="disabled" @click="open">模型设置</button>
    <dialog ref="dialog" class="model-settings" aria-labelledby="model-settings-title"
      @cancel="busy && $event.preventDefault()" @close="apiKey = ''">
      <form class="model-settings-form" @submit.prevent="update()">
        <div class="model-settings-heading">
          <h2 id="model-settings-title">模型服务</h2>
          <span class="model-settings-status">
            {{ settings.configured ? 'API Key 已配置' : '等待配置 API Key' }} · {{ settings.provider === 'qwen' ? 'Qwen' : 'DeepSeek' }}
          </span>
        </div>
        <fieldset class="model-settings-providers">
          <legend>服务</legend>
          <label class="model-settings-choice">
            <input type="radio" name="provider" :checked="provider === 'qwen'" :disabled="busy" @change="chooseProvider('qwen')">
            <span>Qwen（百炼 · 北京）</span>
            <small>{{ settings.profiles.qwen.configured ? '已保存密钥' : '未配置' }}</small>
          </label>
          <label class="model-settings-choice">
            <input type="radio" name="provider" :checked="provider === 'deepseek'" :disabled="busy" @change="chooseProvider('deepseek')">
            <span>DeepSeek（官方端点）</span>
            <small>{{ settings.profiles.deepseek.configured ? '已保存密钥' : '未配置' }}</small>
          </label>
        </fieldset>
        <dl class="model-settings-provider">
          <dt>Provider</dt><dd>{{ providerName }}</dd>
          <dt>Base URL</dt><dd>{{ provider === settings.provider ? settings.baseUrl : (provider === 'qwen' ? 'https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1' : 'https://api.deepseek.com/v1') }}</dd>
        </dl>
        <label>模型<input v-model.trim="model" autocomplete="off" required :disabled="busy"></label>
        <label>API Key<input v-model="apiKey" type="password" autocomplete="new-password"
          :placeholder="activeProfile?.configured ? '留空继续使用已配置的密钥' : (provider === 'qwen' ? '填写北京地域的 API Key' : '填写 DeepSeek API Key')"
          :required="!activeProfile?.configured" :disabled="busy"></label>
        <label class="model-settings-checkbox">
          <input v-model="remember" type="checkbox" :disabled="busy || !settings.canRemember">
          记住密钥，重启后继续使用
        </label>
        <p v-if="!settings.canRemember" class="model-settings-status">当前系统只支持在本次运行中使用密钥。</p>
        <p v-if="settings.loadFailed" class="model-settings-error" role="alert">无法读取上次保存的密钥，请重新配置。</p>
        <p v-if="provider !== settings.provider && activeProfile?.configured" class="model-settings-status">保存后新的任务使用 {{ provider === 'qwen' ? 'Qwen' : 'DeepSeek' }}；正在运行的任务不受影响。</p>
        <p v-if="error" class="model-settings-error" role="alert">{{ error }}</p>
        <p v-if="notice" role="status">{{ notice }}</p>
        <div class="model-settings-actions">
          <button v-if="provider === settings.provider && settings.configured" type="button" :disabled="busy" @click="update(true)">清除密钥</button>
          <button type="button" :disabled="busy" @click="dialog?.close()">关闭</button>
          <button type="submit" class="model-settings-save" :disabled="busy">{{ switchingOnly ? '切换' : '测试并保存' }}</button>
        </div>
      </form>
    </dialog>
  </template>
</template>

<style scoped>
.model-settings {
  width: min(520px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  padding: 0;
  color: #e8edf2;
  background: #1b2529;
  border: 1px solid #52615e;
  border-radius: 10px;
}
.model-settings::backdrop { background: #0b1117bd; }
.model-settings-form { display: grid; gap: 15px; padding: 24px; font-size: 13px; }
.model-settings-heading, .model-settings-actions { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
.model-settings-heading { justify-content: space-between; }
.model-settings-heading h2 { margin: 0; font-size: 19px; }
.model-settings-status, .model-settings-provider dt { color: #a7bab5; }
.model-settings-providers { display: grid; gap: 8px; margin: 0; padding: 10px 12px; border: 1px solid #52615e; border-radius: 6px; }
.model-settings-providers legend { padding: 0 4px; color: #a7bab5; }
.model-settings-choice { display: flex; gap: 8px; align-items: center; }
.model-settings-choice small { margin-left: auto; color: #a7bab5; }
.model-settings-provider { display: grid; gap: 6px 12px; grid-template-columns: auto minmax(0, 1fr); margin: 0; }
.model-settings-provider dd { margin: 0; overflow-wrap: anywhere; }
.model-settings-form label { display: grid; gap: 6px; }
.model-settings-form input:not([type="checkbox"]):not([type="radio"]) {
  width: 100%;
  padding: 9px 10px;
  border: 1px solid #526561;
  border-radius: 5px;
  background: #121b1e;
  color: inherit;
}
.model-settings-form .model-settings-checkbox { display: flex; flex-wrap: wrap; gap: 9px; align-items: center; }
.model-settings-checkbox input { accent-color: #a8e3c8; }
.model-settings-error { color: #ffc0ac; }
.model-settings-actions { justify-content: flex-end; }
.model-settings-actions .model-settings-save { background: #a8e3c8; color: #102b20; border-color: #a8e3c8; }
</style>