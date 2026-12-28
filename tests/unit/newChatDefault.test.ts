import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { migrate } from '@/services/database/migrate';
import { SqliteProviderRepository } from '@/services/repositories/sqliteProviderRepository';
import { setProviderRepository } from '@/services/repositories/providerRepositoryProvider';
import { resolveChatSelection } from '@/services/ai/modelSelection';
import { useProviderStore } from '@/stores/providerStore';
import { NodeSqlDb } from '../db/nodeSqlDb';

let db: NodeSqlDb;
let repository: SqliteProviderRepository;

describe('新对话默认模型与思考深度配置', () => {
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

  it('persists newChatDefault config to app_settings and resolves fixed vs last_used', async () => {
    const provider = await repository.createProvider({
      name: 'Test Provider',
      vendorPreset: 'openai',
      baseUrl: 'https://api.example.com/v1',
      chatCompletionsPath: '/chat/completions',
      modelsPath: '/models',
      enabled: true,
      allowInsecureHttp: false,
    });
    const modelA = await repository.createModel({
      providerId: provider.id,
      apiModelId: 'model-a',
      displayName: 'Model A',
      roleTag: null,
      enabled: true,
      contextWindowTokens: 131072,
      maxOutputTokens: 16384,
      maxTokensField: 'max_tokens',
      thinkingMode: 'omit',
      supportsTemperature: true,
      firstReplyDelayMs: 60000,
      idleTimeoutMs: 45000,
    });
    const modelB = await repository.createModel({
      providerId: provider.id,
      apiModelId: 'model-b',
      displayName: 'Model B',
      roleTag: null,
      enabled: true,
      contextWindowTokens: 131072,
      maxOutputTokens: 16384,
      maxTokensField: 'max_tokens',
      thinkingMode: 'omit',
      supportsTemperature: true,
      firstReplyDelayMs: 60000,
      idleTimeoutMs: 45000,
    });

    await useProviderStore.getState().hydrate(true);
    await useProviderStore.getState().setNewChatDefault({
      mode: 'fixed',
      modelId: modelB.id,
      reasoningEffort: 'high',
    });

    const persisted = await repository.getNewChatDefaultConfig();
    expect(persisted).toEqual({
      mode: 'fixed',
      modelId: modelB.id,
      reasoningEffort: 'high',
    });

    // 记录最近使用为 modelA
    await repository.addRecentModelId(modelA.id);

    // 新对话（preferredModelId=null）在 fixed 模式下应选 modelB
    const fixedRes = await resolveChatSelection(repository, null);
    expect('model' in fixedRes && fixedRes.model.id).toBe(modelB.id);

    // 已有对话（preferredModelId=modelA.id）不受设置页固定默认影响
    const existingConvRes = await resolveChatSelection(repository, modelA.id);
    expect('model' in existingConvRes && existingConvRes.model.id).toBe(modelA.id);

    // 切换为 last_used 后，新对话应沿用最近使用的 modelA
    await useProviderStore.getState().setNewChatDefault({ mode: 'last_used' });
    const lastUsedRes = await resolveChatSelection(repository, null);
    expect('model' in lastUsedRes && lastUsedRes.model.id).toBe(modelA.id);
  });
});
