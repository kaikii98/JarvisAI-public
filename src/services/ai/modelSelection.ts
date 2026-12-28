import type { Id } from '@/types/jarvis-contracts';
import type { ReasoningEffort } from '@/types/chat';
import type { FxRate, ModelConfig, PriceEntry, ProviderConfig } from '@/types/provider';
import type { ProviderRepository } from '@/services/repositories/contracts';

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

/**
 * 会话模型选择（T1.6.1）。
 *
 * 优先级：会话指定模型 → 默认模型设置 → 第一个启用 Provider 的第一个启用模型。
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
): Promise<ResolvedSelection | SelectionFailure> {
  const providers = [...(await repository.listProviders())].filter(
    (provider) => provider.enabled,
  );
  if (providers.length === 0) {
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

  // 3) 默认 Provider 的首个启用模型，再退回任意 Provider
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

  return {
    reason: 'no_model',
    message:
      '没有可用的模型：请为已启用的 Provider 添加模型，或启用其中一个模型。',
  };
}

export function selectionLabel(selection: ResolvedSelection): string {
  return `${selection.provider.name} · ${selection.model.displayName}`;
}
