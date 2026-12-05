export const localModelSettingsPath = "/__anae/model-settings";
export const localAgentPath = "/__anae/local-agent";
export const qwenBeijingBaseUrl = "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1";
export const qwenDefaultModel = "qwen3.8-omni-flash";
export const deepseekBaseUrl = "https://api.deepseek.com/v1";
export const deepseekDefaultModel = "deepseek-flash";

export type ModelProviderKey = "qwen" | "deepseek";

export interface ProviderProfileStatus {
  readonly configured: boolean;
  readonly model: string;
}

export interface LocalModelSettings {
  /** The provider new tasks will use. */
  readonly provider: ModelProviderKey;
  readonly baseUrl: string;
  readonly model: string;
  readonly configured: boolean;
  readonly remembered: boolean;
  readonly canRemember: boolean;
  readonly loadFailed: boolean;
  /** M4-20b: thinking preference; only the plan step uses it. */
  readonly thinking: boolean;
  /** Both stored profiles, with no key material. */
  readonly profiles: Record<ModelProviderKey, ProviderProfileStatus>;
}
