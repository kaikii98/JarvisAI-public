import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { migrate } from '@/services/database/migrate';
import { SqliteProviderRepository } from '@/services/repositories/sqliteProviderRepository';
import { setProviderRepository } from '@/services/repositories/providerRepositoryProvider';
import { useProviderStore } from '@/stores/providerStore';
import {
  FALLBACK_CONTEXT_WINDOW_TOKENS,
  FALLBACK_MAX_OUTPUT_TOKENS,
  formatModelPriceSummary,
  getModelParameterStatus,
  hydrateModelWithSafeDefaults,
  modelParameterStatusLabel,
  resolveModelDefaults,
} from '@/services/providers/modelDefaultsResolver';
import type { ModelConfig } from '@/types/provider';
import { NodeSqlDb } from '../db/nodeSqlDb';

let db: NodeSqlDb;
let repository: SqliteProviderRepository;

describe('resolveModelDefaults & 兼容性保障', () => {
  beforeEach(async () => {
    db = new NodeSqlDb(':memory:');
    await migrate(db);
    repository = new SqliteProviderRepository(db);
    setProviderRepository(repository);
    useProviderStore.getState().resetStoreForTest();
  });

  afterEach(async () => {
    setProviderRepository(null);
    useProviderStore.getState().resetStoreForTest();
    await db.closeAsync();
  });

  it('精确匹配预设模型并返回上下文、单价与能力标记', () => {
    const gpt4o = resolveModelDefaults('gpt-4o');
    expect(gpt4o.matched).toBe(true);
    expect(gpt4o.source).toBe('preset');
    expect(gpt4o.contextWindowTokens).toBe(128000);
    expect(gpt4o.supportsImages).toBe(true);
    expect(gpt4o.price).toEqual({
      currency: 'USD',
      inputPerMtok: 2.5,
      outputPerMtok: 10,
      cacheHitPerMtok: 1.25,
    });
    expect(formatModelPriceSummary(gpt4o.price)).toBe('$2.5 / $10 / 1M');

    const dsReasoner = resolveModelDefaults('deepseek-reasoner');
    expect(dsReasoner.matched).toBe(true);
    expect(dsReasoner.reasoning).toBe(true);
    expect(dsReasoner.contextWindowTokens).toBe(131072);
    expect(dsReasoner.price?.currency).toBe('CNY');
  });

  it('忽略大小写与常见厂商前缀（openai/、anthropic/、google/、deepseek/ 等）', () => {
    const openAiPrefixed = resolveModelDefaults('openai/gpt-4o');
    expect(openAiPrefixed.matched).toBe(true);
    expect(openAiPrefixed.matchedPresetId).toBe('gpt-4o');
    expect(openAiPrefixed.contextWindowTokens).toBe(128000);

    const claudePrefixed = resolveModelDefaults('anthropic/CLAUDE-SONNET-4-5');
    expect(claudePrefixed.matched).toBe(true);
    expect(claudePrefixed.matchedPresetId).toBe('claude-sonnet-4-5');
    expect(claudePrefixed.contextWindowTokens).toBe(200000);
    expect(claudePrefixed.reasoning).toBe(true);
    expect(claudePrefixed.supportsImages).toBe(true);

    const geminiPrefixed = resolveModelDefaults('openrouter/google/gemini-2.5-flash');
    expect(geminiPrefixed.matched).toBe(true);
    expect(geminiPrefixed.matchedPresetId).toBe('gemini-2.5-flash');
    expect(geminiPrefixed.contextWindowTokens).toBe(1048576);

    const dsPrefixed = resolveModelDefaults('deepseek/DEEPSEEK-CHAT');
    expect(dsPrefixed.matched).toBe(true);
    expect(dsPrefixed.matchedPresetId).toBe('deepseek-chat');
  });

  it('未知模型返回安全兜底默认值（64K 上下文、无单价不产生 NaN）', () => {
    const unknown = resolveModelDefaults('my-private-fine-tuned-model');
    expect(unknown.matched).toBe(false);
    expect(unknown.source).toBe('fallback');
    expect(unknown.contextWindowTokens).toBe(FALLBACK_CONTEXT_WINDOW_TOKENS);
    expect(unknown.maxOutputTokens).toBe(FALLBACK_MAX_OUTPUT_TOKENS);
    expect(unknown.supportsImages).toBe(false);
    expect(unknown.reasoning).toBe(false);
    expect(unknown.price).toBeNull();
    expect(formatModelPriceSummary(unknown.price)).toBeNull();
    expect(
      formatModelPriceSummary({
        currency: 'USD',
        inputPerMtok: Number.NaN,
        outputPerMtok: 0,
        cacheHitPerMtok: null,
      }),
    ).toBeNull();
  });

  it('恢复默认状态判定：预设 / 自定义 / 兜底徽标正确切换', () => {
    const baseModel: ModelConfig = {
      id: 'mdl_1',
      providerId: 'prv_1',
      apiModelId: 'gpt-4o',
      displayName: 'GPT-4o',
      roleTag: null,
      enabled: true,
      contextWindowTokens: 128000,
      maxOutputTokens: 16384,
      maxTokensField: 'max_tokens',
      thinkingMode: 'omit',
      supportsTemperature: true,
      supportsImages: true,
      supportsTools: true,
      reasoningOptions: null,
      defaultThinkingLevel: null,
      metadataSource: 'preset_default',
      metadataUpdatedAt: null,
      metadataVerifiedAt: null,
      contextStatus: null,
      reasoningStatus: null,
      isUserModified: false,
      metadataNote: null,
      firstReplyDelayMs: 60000,
      idleTimeoutMs: 45000,
      createdAt: 1,
      updatedAt: 1,
    };

    expect(modelParameterStatusLabel(getModelParameterStatus(baseModel))).toBe('默认');
    expect(
      modelParameterStatusLabel(
        getModelParameterStatus({ ...baseModel, isUserModified: true }),
      ),
    ).toBe('已自定义');
    expect(
      modelParameterStatusLabel(
        getModelParameterStatus({ ...baseModel, apiModelId: 'unknown-xyz', isUserModified: false }),
      ),
    ).toBe('兜底');
  });

  it('不覆盖用户手改参数，同时自动补齐老数据缺失字段', async () => {
    // 1) 用户手改过的模型：即使字段值不同于预设，也不得被覆盖
    const userModified: ModelConfig = {
      id: 'mdl_user',
      providerId: 'prv_1',
      apiModelId: 'gpt-4o',
      displayName: 'My Custom 4o',
      roleTag: null,
      enabled: true,
      contextWindowTokens: 32768,
      maxOutputTokens: 4096,
      maxTokensField: 'max_tokens',
      thinkingMode: 'omit',
      supportsTemperature: true,
      supportsImages: false,
      supportsTools: true,
      reasoningOptions: null,
      defaultThinkingLevel: null,
      metadataSource: 'user',
      metadataUpdatedAt: null,
      metadataVerifiedAt: null,
      contextStatus: null,
      reasoningStatus: null,
      isUserModified: true,
      metadataNote: null,
      firstReplyDelayMs: 60000,
      idleTimeoutMs: 45000,
      createdAt: 1,
      updatedAt: 1,
    };
    const untouched = hydrateModelWithSafeDefaults(userModified);
    expect(untouched.contextWindowTokens).toBe(32768);
    expect(untouched.maxOutputTokens).toBe(4096);
    expect(untouched.displayName).toBe('My Custom 4o');

    // 2) 老数据缺字段（0 / NaN / 空名称）：读取时自动补齐安全默认值
    const legacyBroken: ModelConfig = {
      ...userModified,
      id: 'mdl_legacy',
      apiModelId: 'anthropic/claude-sonnet-4-5',
      displayName: '   ',
      contextWindowTokens: 0,
      maxOutputTokens: Number.NaN,
      isUserModified: false,
    };
    const healed = hydrateModelWithSafeDefaults(legacyBroken);
    expect(healed.displayName).toBe('Claude Sonnet 4.5');
    expect(healed.contextWindowTokens).toBe(200000);
    expect(healed.maxOutputTokens).toBe(64000);

    // 3) importModelIds 不覆盖已存在的用户手改模型，仅对新拉取模型套用默认参数
    const provider = await repository.createProvider({
      name: 'Test GW',
      vendorPreset: 'custom',
      baseUrl: 'https://gw.example.com/v1',
      chatCompletionsPath: '/chat/completions',
      modelsPath: '/models',
      enabled: true,
      allowInsecureHttp: false,
    });
    await repository.createModel({
      providerId: provider.id,
      apiModelId: 'gpt-4o',
      displayName: 'Custom GPT-4o',
      roleTag: null,
      enabled: true,
      contextWindowTokens: 40960,
      maxOutputTokens: 2048,
      maxTokensField: 'max_tokens',
      thinkingMode: 'omit',
      supportsTemperature: true,
      isUserModified: true,
      firstReplyDelayMs: 60000,
      idleTimeoutMs: 45000,
    });
    await useProviderStore.getState().hydrate(true);
    const added = await useProviderStore
      .getState()
      .importModelIds(provider.id, ['gpt-4o', 'openai/gpt-4o-mini', 'custom-unknown-1']);

    expect(added).toBe(2);
    const models = useProviderStore.getState().modelsByProvider[provider.id] ?? [];
    const existingGpt4o = models.find((m) => m.apiModelId === 'gpt-4o');
    const newMini = models.find((m) => m.apiModelId === 'openai/gpt-4o-mini');
    const newUnknown = models.find((m) => m.apiModelId === 'custom-unknown-1');

    expect(existingGpt4o?.displayName).toBe('Custom GPT-4o');
    expect(existingGpt4o?.contextWindowTokens).toBe(40960);
    expect(newMini?.contextWindowTokens).toBe(128000);
    expect(newUnknown?.contextWindowTokens).toBe(65536);
  });

  it('未填单价的自定义模型可保存且 BudgetGuard 默认放行、统计 Token 无 NaN', async () => {
    const { BudgetGuard } = require('@/services/budget/budgetGuard') as typeof import('@/services/budget/budgetGuard');
    const { SqliteBudgetLedger } = require('@/services/budget/sqliteBudgetLedger') as typeof import('@/services/budget/sqliteBudgetLedger');
    const { formatMicroCny } = require('@/utils/format') as typeof import('@/utils/format');

    const provider = await repository.createProvider({
      name: 'No Price GW',
      vendorPreset: 'custom',
      baseUrl: 'https://noprice.example.com/v1',
      chatCompletionsPath: '/chat/completions',
      modelsPath: '/models',
      enabled: true,
      allowInsecureHttp: false,
    });
    const ok = await useProviderStore.getState().saveModel(
      {
        providerId: provider.id,
        apiModelId: 'my-free-model',
        displayName: 'my-free-model',
        roleTag: null,
        enabled: true,
        contextWindowTokens: 65536,
        maxOutputTokens: 8192,
        maxTokensField: 'max_tokens',
        thinkingMode: 'omit',
        supportsTemperature: true,
        firstReplyDelayMs: 60000,
        idleTimeoutMs: 45000,
      },
      null,
    );
    expect(ok).toBe(true);
    const saved = useProviderStore.getState().modelsByProvider[provider.id]?.[0];
    expect(saved).toBeDefined();
    expect(useProviderStore.getState().pricesByModel[saved!.id]).toBeNull();

    const ledger = new SqliteBudgetLedger(db);
    const guard = new BudgetGuard(ledger);

    // 默认 hardStopEnabled = false，即使无单价也直接放行
    const status = await guard.status();
    expect(status.hardStopEnabled).toBe(false);

    const handle = await guard.reserve({
      providerId: provider.id,
      providerName: provider.name,
      modelId: saved!.id,
      modelName: saved!.displayName,
      apiModelId: saved!.apiModelId,
      price: null,
      fxRate: null,
      estimatedInputTokens: 100,
      maxOutputTokens: 512,
    });
    expect(handle.reservedMicroCny).toBe(0);

    const settled = await guard.settle(handle, {
      requestStatus: 'success',
      usage: { inputTokens: 120, cachedInputTokens: 0, outputTokens: 80 },
      usageSource: 'provider',
      latencyMs: 250,
      providerRequestId: 'req_free_1',
      note: null,
    });
    expect(settled.costMicroCny).toBe(0);
    expect(Number.isFinite(settled.costMicroCny)).toBe(true);
    expect(formatMicroCny(Number.NaN)).toBe('—');

    // 即使手动开启硬停，未配置单价的模型仍不拦截
    await guard.saveConfig({
      limitMicroCny: 1,
      thresholds: [50, 80, 90],
      hardStopEnabled: true,
    });
    const handle2 = await guard.reserve({
      providerId: provider.id,
      providerName: provider.name,
      modelId: saved!.id,
      modelName: saved!.displayName,
      apiModelId: saved!.apiModelId,
      price: null,
      fxRate: null,
      estimatedInputTokens: 100,
      maxOutputTokens: 512,
    });
    expect(handle2.reservedMicroCny).toBe(0);
  });
});
