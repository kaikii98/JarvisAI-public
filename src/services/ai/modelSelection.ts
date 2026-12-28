import type { Id } from '@/types/jarvis-contracts';
import type { ReasoningEffort } from '@/types/chat';
import type { FxRate, ModelConfig, PriceEntry, ProviderConfig } from '@/types/provider';
import type { ProviderRepository } from '@/services/repositories/contracts';

export const JARVISHUB_CLOUD_PROVIDER_ID = 'jarvishub-cloud';
export const JARVISHUB_CLOUD_PROVIDER_NAME = 'JarvisHub 云端中枢';
export const JARVISHUB_CLOUD_MODEL_PREFIX = 'cloud:';

/** 新对话默认模型模式：沿用上次 / 固定默认。 */
export type NewChatDefaultMode = 'last_used' | 'fixed';

export interface NewChatDefaultConfig {
  mode: NewChatDefaultMode;
  modelId: Id | null;
  reasoningEffort: ReasoningEffort;
}

export const DEFAULT_NEW_CHAT_CONFIG: NewChatDefaultConfig = {
  mode: 'last_used',
  modelId: null,
  reasoningEffort: 'default',
};

export interface SelectableModelItem {
  provider: ProviderConfig;
  model: ModelConfig;
  isCloud: boolean;
}

export interface BuildSelectableModelsInput {
  providers: readonly ProviderConfig[];
  modelsByProvider: Record<Id, readonly ModelConfig[]>;
  cloudLoggedIn?: boolean;
  cloudModels?: readonly ModelConfig[];
  cloudProvider?: ProviderConfig | null;
}

/** 构造 JarvisHub 云端中枢的虚拟只读 Provider 配置（不依赖本地 apiKeyStore）。 */
export function createJarvisHubCloudProvider(
  baseUrl = 'https://api.trumpcard.cn',
): ProviderConfig {
  return {
    id: JARVISHUB_CLOUD_PROVIDER_ID,
    name: JARVISHUB_CLOUD_PROVIDER_NAME,
    vendorPreset: 'custom',
    protocol: 'openai_chat',
    baseUrl,
    chatCompletionsPath: '/v1/chat/completions',
    modelsPath: '/v1/models',
    enabled: true,
    serviceType: 'pay_as_you_go',
    presetKey: 'jarvishub',
    allowInsecureHttp: false,
    supportsStream: true,
    supportsUsage: true,
    supportsStreamUsage: true,
    supportsModelsEndpoint: true,
    health: {
      status: 'ok',
      checkedAt: null,
      latencyMs: null,
      errorCode: null,
    },
    sortOrder: -1,
    createdAt: 0,
    updatedAt: 0,
  };
}

/**
 * 聚合所有当前可选模型（本地已启用 Provider 模型 + 已登录且启用的 JarvisHub 云端模型）。
 *
 * - 未登录时（cloudLoggedIn !== true）绝不暴露云端模型；
 * - 已登录时，云端渠道不依赖本地 apiKeyStore，只要模型处于 enabled 即视为可用。
 */
export function buildSelectableModels(
  input: BuildSelectableModelsInput,
): SelectableModelItem[] {
  const items: SelectableModelItem[] = [];

  if (input.cloudLoggedIn === true && input.cloudModels && input.cloudModels.length > 0) {
    const cloudProvider = input.cloudProvider ?? createJarvisHubCloudProvider();
    if (cloudProvider.enabled) {
      for (const model of input.cloudModels) {
        if (!model.enabled) {
          continue;
        }
        items.push({
          provider: cloudProvider,
          model,
          isCloud: true,
        });
      }
    }
  }

  for (const provider of input.providers) {
    if (!provider.enabled) {
      continue;
    }
    const list = input.modelsByProvider[provider.id] ?? [];
    for (const model of list) {
      if (!model.enabled) {
        continue;
      }
      items.push({
        provider,
        model,
        isCloud: false,
      });
    }
  }

  return items;
}

/** 从已登录的云端模型中挑选默认或首个已启用模型。 */
export function pickDefaultCloudModel(
  cloudModels: readonly ModelConfig[],
  preferredApiModelId?: string | null,
): ModelConfig | null {
  const enabledModels = cloudModels.filter((model) => model.enabled);
  if (enabledModels.length === 0) {
    return null;
  }
  if (preferredApiModelId) {
    const cloudId = preferredApiModelId.startsWith(JARVISHUB_CLOUD_MODEL_PREFIX)
      ? preferredApiModelId
      : `${JARVISHUB_CLOUD_MODEL_PREFIX}${preferredApiModelId}`;
    const matched = enabledModels.find(
      (model) => model.id === cloudId || model.apiModelId === preferredApiModelId,
    );
    if (matched !== undefined) {
      return matched;
    }
  }
  return enabledModels[0] ?? null;
}

export interface ResolveSelectionCloudOptions {
  cloudLoggedIn?: boolean;
  cloudModels?: readonly ModelConfig[];
  cloudSelectedModelId?: string | null;
}

/**
 * 会话模型选择（T1.6.1）。
 *
 * 优先级：会话指定模型 → 默认模型设置 → 第一个启用 Provider 的第一个启用模型（含已登录云端模型）。
 * 只选 enabled 的 Provider 与模型；价格单独读取，允许为 null 交给上层报错。
 */

export interface ResolvedSelection {
  provider: ProviderConfig;
  model: ModelConfig;
  price: PriceEntry | null;
  fxRate: FxRate | null;
}

export type SelectionFailure = {
  reason: 'no_provider' | 'no_model';
  message: string;
};

export async function resolveChatSelection(
  repository: ProviderRepository,
  preferredModelId: Id | null,
  cloudOptions?: ResolveSelectionCloudOptions,
): Promise<ResolvedSelection | SelectionFailure> {
  const providers = [...(await repository.listProviders())].filter(
    (provider) => provider.enabled,
  );
  const enabledCloudModels =
    cloudOptions?.cloudLoggedIn === true && cloudOptions.cloudModels
      ? cloudOptions.cloudModels.filter((model) => model.enabled)
      : [];
  const cloudProvider =
    enabledCloudModels.length > 0 ? createJarvisHubCloudProvider() : null;

  if (providers.length === 0 && enabledCloudModels.length === 0) {
    return {
      reason: 'no_provider',
      message: '还没有可用的 Provider，请先在“Provider 管理”里配置并启用。',
    };
  }

  const providerById = new Map(providers.map((provider) => [provider.id, provider]));
  const modelCache = new Map<Id, readonly ModelConfig[]>();
  const modelsOf = async (providerId: Id): Promise<readonly ModelConfig[]> => {
    const cached = modelCache.get(providerId);
    if (cached !== undefined) {
      return cached;
    }
    const models = (await repository.listModels(providerId)).filter(
      (model) => model.enabled,
    );
    modelCache.set(providerId, models);
    return models;
  };

  const tryUseModel = async (
    modelId: Id | null,
  ): Promise<ResolvedSelection | null> => {
    if (modelId === null) {
      return null;
    }
    if (
      cloudProvider !== null &&
      modelId.startsWith(JARVISHUB_CLOUD_MODEL_PREFIX)
    ) {
      const cloudModel = enabledCloudModels.find((m) => m.id === modelId);
      if (cloudModel !== undefined) {
        return {
          provider: cloudProvider,
          model: cloudModel,
          price: null,
          fxRate: null,
        };
      }
      return null;
    }
    const model = await repository.getModel(modelId);
    if (model === null || !model.enabled) {
      return null;
    }
    const provider = providerById.get(model.providerId);
    if (provider === undefined) {
      return null;
    }
    return finalize(provider, model);
  };

  const finalize = async (
    provider: ProviderConfig,
    model: ModelConfig,
  ): Promise<ResolvedSelection> => ({
    provider,
    model,
    price: await repository.getActivePrice(model.id),
    fxRate: await repository.getUsdCnyRate(),
  });

  // 1) 会话指定模型（已有对话不受设置页修改影响）
  const preferred = await tryUseModel(preferredModelId);
  if (preferred !== null) {
    return preferred;
  }

  // 2) 新对话默认策略（沿用上次 / 固定默认）
  const newChatConfig =
    (await repository.getNewChatDefaultConfig?.()) ?? DEFAULT_NEW_CHAT_CONFIG;

  if (newChatConfig.mode === 'fixed') {
    const fixedSelection = await tryUseModel(newChatConfig.modelId);
    if (fixedSelection !== null) {
      return fixedSelection;
    }
  } else {
    const recentIds = await repository.getRecentModelIds();
    const lastUsedSelection = await tryUseModel(recentIds[0] ?? null);
    if (lastUsedSelection !== null) {
      return lastUsedSelection;
    }
    const configuredSelection = await tryUseModel(newChatConfig.modelId);
    if (configuredSelection !== null) {
      return configuredSelection;
    }
  }

  // 3) 兼容旧默认模型设置
  const defaultModelId = await repository.getDefaultModelId();
  const defaultSelection = await tryUseModel(defaultModelId);
  if (defaultSelection !== null) {
    return defaultSelection;
  }

  // 4) 默认 Provider 的首个启用模型，再退回任意本地 Provider，最后兜底云端模型
  const defaultProviderId = await repository.getDefaultProviderId();
  const orderedProviders = [
    ...providers.filter((provider) => provider.id === defaultProviderId),
    ...providers.filter((provider) => provider.id !== defaultProviderId),
  ];
  for (const provider of orderedProviders) {
    const models = await modelsOf(provider.id);
    const first = models[0];
    if (first !== undefined) {
      return finalize(provider, first);
    }
  }

  if (cloudProvider !== null) {
    const fallbackCloud = pickDefaultCloudModel(
      enabledCloudModels,
      cloudOptions?.cloudSelectedModelId,
    );
    if (fallbackCloud !== null) {
      return {
        provider: cloudProvider,
        model: fallbackCloud,
        price: null,
        fxRate: null,
      };
    }
  }

  return {
    reason: 'no_model',
    message:
      '没有可用的模型：请为已启用的 Provider 添加模型，或启用其中一个模型。',
  };
}

export function selectionLabel(selection: ResolvedSelection): string {
  return `${selection.provider.name} · ${selection.model.displayName}`;
}
