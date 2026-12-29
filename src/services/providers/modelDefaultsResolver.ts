import { PROVIDER_CATALOG, type PresetModel } from '@/services/providers/providerCatalog';
import type {
  ModelConfig,
  NewPriceInput,
  PriceCurrency,
  PriceEntry,
  ReasoningOption,
} from '@/types/provider';

export const FALLBACK_CONTEXT_WINDOW_TOKENS = 65536; // 64K
export const FALLBACK_MAX_OUTPUT_TOKENS = 8192; // 8K

export type ModelDefaultsSource = 'preset' | 'fallback';
export type ModelParameterStatus = 'preset' | 'custom' | 'fallback';

export interface ResolvedModelPrice {
  currency: PriceCurrency;
  inputPerMtok: number | null;
  outputPerMtok: number | null;
  cacheHitPerMtok: number | null;
}

export interface ResolvedModelDefaults {
  matched: boolean;
  source: ModelDefaultsSource;
  matchedPresetId: string | null;
  displayName: string;
  contextWindowTokens: number;
  maxOutputTokens: number;
  supportsImages: boolean;
  supportsTools: boolean;
  reasoning: boolean;
  reasoningOptions: readonly ReasoningOption[] | null;
  price: ResolvedModelPrice | null;
}

interface PresetSpec {
  modelId: string;
  displayName: string;
  contextWindowTokens: number;
  maxOutputTokens: number;
  supportsImages: boolean;
  supportsTools: boolean;
  reasoning: boolean;
  price: ResolvedModelPrice | null;
}

const VENDOR_PREFIXES: readonly string[] = [
  'openrouter/',
  'openai/',
  'anthropic/',
  'google/',
  'deepseek/',
  'zhipu/',
  'zhipuai/',
  'glm/',
  'moonshot/',
  'moonshotai/',
  'kimi/',
  'qwen/',
  'alibaba/',
  'dashscope/',
  'minimax/',
  'xiaomi/',
  'volcengine/',
  'bytedance/',
  'meta-llama/',
  'x-ai/',
  'mistralai/',
  'models/',
];

const SUPPLEMENTAL_PRESETS: readonly PresetSpec[] = [
  {
    modelId: 'gpt-4.1',
    displayName: 'GPT-4.1',
    contextWindowTokens: 1048576,
    maxOutputTokens: 32768,
    supportsImages: true,
    supportsTools: true,
    reasoning: false,
    price: { currency: 'USD', inputPerMtok: 2, outputPerMtok: 8, cacheHitPerMtok: 0.5 },
  },
  {
    modelId: 'gpt-4.1-mini',
    displayName: 'GPT-4.1 mini',
    contextWindowTokens: 1048576,
    maxOutputTokens: 32768,
    supportsImages: true,
    supportsTools: true,
    reasoning: false,
    price: { currency: 'USD', inputPerMtok: 0.4, outputPerMtok: 1.6, cacheHitPerMtok: 0.1 },
  },
  {
    modelId: 'o3',
    displayName: 'o3',
    contextWindowTokens: 200000,
    maxOutputTokens: 100000,
    supportsImages: true,
    supportsTools: true,
    reasoning: true,
    price: { currency: 'USD', inputPerMtok: 2, outputPerMtok: 8, cacheHitPerMtok: 0.5 },
  },
  {
    modelId: 'o4-mini',
    displayName: 'o4-mini',
    contextWindowTokens: 200000,
    maxOutputTokens: 100000,
    supportsImages: true,
    supportsTools: true,
    reasoning: true,
    price: { currency: 'USD', inputPerMtok: 1.1, outputPerMtok: 4.4, cacheHitPerMtok: 0.275 },
  },
  {
    modelId: 'claude-3-5-sonnet',
    displayName: 'Claude 3.5 Sonnet',
    contextWindowTokens: 200000,
    maxOutputTokens: 8192,
    supportsImages: true,
    supportsTools: true,
    reasoning: false,
    price: { currency: 'USD', inputPerMtok: 3, outputPerMtok: 15, cacheHitPerMtok: 0.3 },
  },
  {
    modelId: 'claude-3-7-sonnet',
    displayName: 'Claude 3.7 Sonnet',
    contextWindowTokens: 200000,
    maxOutputTokens: 64000,
    supportsImages: true,
    supportsTools: true,
    reasoning: true,
    price: { currency: 'USD', inputPerMtok: 3, outputPerMtok: 15, cacheHitPerMtok: 0.3 },
  },
  {
    modelId: 'claude-sonnet-4',
    displayName: 'Claude Sonnet 4',
    contextWindowTokens: 200000,
    maxOutputTokens: 64000,
    supportsImages: true,
    supportsTools: true,
    reasoning: true,
    price: { currency: 'USD', inputPerMtok: 3, outputPerMtok: 15, cacheHitPerMtok: 0.3 },
  },
  {
    modelId: 'claude-opus-4',
    displayName: 'Claude Opus 4',
    contextWindowTokens: 200000,
    maxOutputTokens: 32000,
    supportsImages: true,
    supportsTools: true,
    reasoning: true,
    price: { currency: 'USD', inputPerMtok: 15, outputPerMtok: 75, cacheHitPerMtok: 1.5 },
  },
  {
    modelId: 'gemini-2.0-flash',
    displayName: 'Gemini 2.0 Flash',
    contextWindowTokens: 1048576,
    maxOutputTokens: 8192,
    supportsImages: true,
    supportsTools: true,
    reasoning: false,
    price: { currency: 'USD', inputPerMtok: 0.1, outputPerMtok: 0.4, cacheHitPerMtok: 0.025 },
  },
  {
    modelId: 'deepseek-v3',
    displayName: 'DeepSeek V3',
    contextWindowTokens: 131072,
    maxOutputTokens: 8192,
    supportsImages: false,
    supportsTools: true,
    reasoning: false,
    price: { currency: 'CNY', inputPerMtok: 2, outputPerMtok: 8, cacheHitPerMtok: 0.5 },
  },
  {
    modelId: 'deepseek-r1',
    displayName: 'DeepSeek R1',
    contextWindowTokens: 131072,
    maxOutputTokens: 32768,
    supportsImages: false,
    supportsTools: true,
    reasoning: true,
    price: { currency: 'CNY', inputPerMtok: 4, outputPerMtok: 16, cacheHitPerMtok: 1 },
  },
];

function presetToSpec(preset: PresetModel): PresetSpec {
  const rawPrice = preset.price;
  const hasPositivePrice =
    rawPrice !== null &&
    rawPrice.status !== 'subscription' &&
    rawPrice.status !== 'unknown' &&
    (rawPrice.inputPerMtok > 0 || rawPrice.outputPerMtok > 0);
  return {
    modelId: preset.modelId,
    displayName: preset.displayName,
    contextWindowTokens: preset.contextWindowTokens,
    maxOutputTokens: Math.min(preset.maxOutputTokens, 393216),
    supportsImages: preset.supportsImages,
    supportsTools: preset.supportsTools,
    reasoning: preset.reasoning,
    price: hasPositivePrice && rawPrice !== null
      ? {
          currency: rawPrice.currency,
          inputPerMtok: rawPrice.inputPerMtok,
          outputPerMtok: rawPrice.outputPerMtok,
          cacheHitPerMtok: rawPrice.cacheHitPerMtok,
        }
      : null,
  };
}

const PRESET_INDEX: ReadonlyMap<string, PresetSpec> = (() => {
  const map = new Map<string, PresetSpec>();
  for (const entry of PROVIDER_CATALOG) {
    for (const model of entry.models) {
      const key = model.modelId.trim().toLowerCase();
      if (!map.has(key)) {
        map.set(key, presetToSpec(model));
      }
    }
  }
  for (const spec of SUPPLEMENTAL_PRESETS) {
    const key = spec.modelId.trim().toLowerCase();
    if (!map.has(key)) {
      map.set(key, spec);
    }
  }
  return map;
})();

function stripVendorPrefixes(normalizedId: string): string {
  let current = normalizedId;
  let changed = true;
  while (changed) {
    changed = false;
    for (const prefix of VENDOR_PREFIXES) {
      if (current.startsWith(prefix)) {
        current = current.slice(prefix.length);
        changed = true;
        break;
      }
    }
  }
  return current;
}

/**
 * 统一解析模型默认参数：
 * 1. 精确匹配（忽略大小写）；
 * 2. 剥离常见厂商前缀（openai/、anthropic/、google/、deepseek/ 等）后匹配；
 * 3. 未命中返回安全兜底默认值（64K 上下文、单价 null），绝不抛错或阻塞保存。
 */
export function resolveModelDefaults(modelId: string): ResolvedModelDefaults {
  const trimmed = modelId.trim();
  const normalized = trimmed.toLowerCase();

  if (normalized.length > 0) {
    const exactMatch = PRESET_INDEX.get(normalized);
    const stripped = stripVendorPrefixes(normalized);
    const matchedSpec = exactMatch ?? (stripped !== normalized ? PRESET_INDEX.get(stripped) : undefined);

    if (matchedSpec !== undefined) {
      return {
        matched: true,
        source: 'preset',
        matchedPresetId: matchedSpec.modelId,
        displayName: matchedSpec.displayName,
        contextWindowTokens: matchedSpec.contextWindowTokens,
        maxOutputTokens: matchedSpec.maxOutputTokens,
        supportsImages: matchedSpec.supportsImages,
        supportsTools: matchedSpec.supportsTools,
        reasoning: matchedSpec.reasoning,
        reasoningOptions: matchedSpec.reasoning
          ? [{ type: 'toggle' as const }]
          : null,
        price: matchedSpec.price ? { ...matchedSpec.price } : null,
      };
    }
  }

  return {
    matched: false,
    source: 'fallback',
    matchedPresetId: null,
    displayName: trimmed,
    contextWindowTokens: FALLBACK_CONTEXT_WINDOW_TOKENS,
    maxOutputTokens: FALLBACK_MAX_OUTPUT_TOKENS,
    supportsImages: false,
    supportsTools: true,
    reasoning: false,
    reasoningOptions: null,
    price: null,
  };
}

export function resolvedPriceToNewPrice(
  modelId: string,
  defaults: ResolvedModelDefaults,
): NewPriceInput | null {
  const p = defaults.price;
  if (p === null) {
    return null;
  }
  const input = p.inputPerMtok ?? 0;
  const output = p.outputPerMtok ?? 0;
  if (!Number.isFinite(input) || !Number.isFinite(output) || (input <= 0 && output <= 0)) {
    return null;
  }
  return {
    modelId,
    currency: p.currency,
    inputPerMtok: input,
    outputPerMtok: output,
    cacheHitPerMtok: p.cacheHitPerMtok,
    cacheWritePerMtok: null,
    effectiveFrom: Date.now(),
    sourceType: 'imported',
    sourceNote: `默认预设（${defaults.matchedPresetId ?? 'preset'}）`,
    priceSource: 'preset_default',
    priceStatus: 'third_party',
  };
}

export function getModelParameterStatus(
  model: Pick<ModelConfig, 'apiModelId' | 'isUserModified'>,
): ModelParameterStatus {
  if (model.isUserModified) {
    return 'custom';
  }
  return resolveModelDefaults(model.apiModelId).matched ? 'preset' : 'fallback';
}

export function modelParameterStatusLabel(status: ModelParameterStatus): string {
  switch (status) {
    case 'preset':
      return '默认';
    case 'custom':
      return '已自定义';
    case 'fallback':
      return '兜底';
  }
}

/**
 * 兼容老数据：仅在字段缺失/非法（<= 0 或 NaN 或空名称）时补齐安全默认值，
 * 绝不覆盖用户已手工修改过的有效参数。
 */
export function hydrateModelWithSafeDefaults(model: ModelConfig): ModelConfig {
  const hasValidContext =
    Number.isFinite(model.contextWindowTokens) && model.contextWindowTokens > 0;
  const hasValidMaxOut =
    Number.isFinite(model.maxOutputTokens) && model.maxOutputTokens > 0;
  const hasValidDisplayName = model.displayName.trim().length > 0;

  if (hasValidContext && hasValidMaxOut && hasValidDisplayName) {
    return model;
  }

  const defaults = resolveModelDefaults(model.apiModelId);
  return {
    ...model,
    displayName: hasValidDisplayName
      ? model.displayName
      : defaults.displayName || model.apiModelId,
    contextWindowTokens: hasValidContext
      ? model.contextWindowTokens
      : defaults.contextWindowTokens,
    maxOutputTokens: hasValidMaxOut
      ? model.maxOutputTokens
      : defaults.maxOutputTokens,
  };
}

export function formatModelPriceSummary(
  price: PriceEntry | ResolvedModelPrice | null | undefined,
): string | null {
  if (price === null || price === undefined) {
    return null;
  }
  const input = price.inputPerMtok;
  const output = price.outputPerMtok;
  if (
    input === null ||
    output === null ||
    !Number.isFinite(input) ||
    !Number.isFinite(output) ||
    (input <= 0 && output <= 0)
  ) {
    return null;
  }
  const symbol = price.currency === 'USD' ? '$' : '¥';
  return `${symbol}${input} / ${symbol}${output} / 1M`;
}
