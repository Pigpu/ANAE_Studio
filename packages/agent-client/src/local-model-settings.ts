export const localModelSettingsPath = "/__anae/model-settings";
export const localAgentPath = "/__anae/local-agent";
export const qwenBeijingBaseUrl = "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1";
export const qwenDefaultModel = "qwen3.8-omni-flash";

export interface LocalModelSettings {
  readonly provider: "openai-compatible";
  readonly baseUrl: string;
  readonly model: string;
  readonly configured: boolean;
  readonly remembered: boolean;
  readonly canRemember: boolean;
  readonly loadFailed: boolean;
}
