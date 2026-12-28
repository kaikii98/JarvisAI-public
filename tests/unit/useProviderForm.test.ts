import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
}));

import { migrate } from '@/services/database/migrate';
import { SqliteProviderRepository } from '@/services/repositories/sqliteProviderRepository';
import { setProviderRepository } from '@/services/repositories/providerRepositoryProvider';
import { SecureKeyStore, setSecureKeyStore } from '@/services/security/apiKeyStore';
import { useProviderStore } from '@/stores/providerStore';
import { NodeSqlDb } from '../db/nodeSqlDb';
import {
  detectProtocolFromUrl,
  inferProtocolFromProvider,
  parseBatchModelIds,
  useProviderForm,
} from '@/features/providers/useProviderForm';
import { getCatalogEntry } from '@/services/providers/providerCatalog';

let db: NodeSqlDb;
let repository: SqliteProviderRepository;
let keyBackend: Map<string, string>;

describe('useProviderForm', () => {
  beforeEach(async () => {
    db = new NodeSqlDb(':memory:');
    await migrate(db);
    repository = new SqliteProviderRepository(db);
    setProviderRepository(repository);
    keyBackend = new Map();
    setSecureKeyStore(
      new SecureKeyStore({
        async getItemAsync(key) {
          return keyBackend.get(key) ?? null;
        },
        async setItemAsync(key, value) {
          keyBackend.set(key, value);
        },
        async deleteItemAsync(key) {
          keyBackend.delete(key);
        },
      }),
    );
    useProviderStore.getState().resetStoreForTest();
  });

  afterEach(async () => {
    setProviderRepository(null);
    setSecureKeyStore(null);
    useProviderStore.getState().resetStoreForTest();
    await db.closeAsync();
  });

  it('auto-detects protocol from URL until manually locked by user', async () => {
    expect(detectProtocolFromUrl('https://api.anthropic.com/v1')).toBe('anthropic');
    expect(detectProtocolFromUrl('https://generativelanguage.googleapis.com/v1beta')).toBe('gemini');
    expect(
      inferProtocolFromProvider({
        baseUrl: 'https://api.anthropic.com/v1',
        chatCompletionsPath: '/v1/messages',
      }),
    ).toBe('anthropic');

    const { result } = await renderHook(() =>
      useProviderForm({
        routeId: 'new',
        presetParamKey: null,
        paramBaseUrl: null,
        importTokenFlag: false,
      }),
    );

    await act(() => {
      result.current.handleBaseUrlChange('https://api.anthropic.com/v1');
    });
    expect(result.current.apiProtocol).toBe('anthropic');
    expect(result.current.protocolLockedByUser).toBe(false);

    await act(() => {
      result.current.handleSelectProtocol('openai');
    });
    expect(result.current.apiProtocol).toBe('openai');
    expect(result.current.protocolLockedByUser).toBe(true);

    // 手动锁定后，URL 变更不再覆盖协议
    await act(() => {
      result.current.handleBaseUrlChange('https://generativelanguage.googleapis.com/v1beta');
    });
    expect(result.current.apiProtocol).toBe('openai');
  });

  it('prefills OpenCode Go with x-opencode-session and preserves # URL / empty name fallback', async () => {
    const { result } = await renderHook(() =>
      useProviderForm({
        routeId: 'new',
        presetParamKey: 'opencode_go',
        paramBaseUrl: null,
        importTokenFlag: false,
      }),
    );

    expect(result.current.sessionHeader).toBe('x-opencode-session');
    expect(result.current.serviceType).toBe('subscription');

    await act(() => {
      result.current.setName('');
      result.current.handleBaseUrlChange('https://custom-gw.example.com/v1/chat/completions');
      result.current.setApiKeyInput('sk-test-opencode');
    });
    expect(result.current.urlNorm.deduplicated).toBe(true);
    expect(result.current.urlNorm.normalized).toBe('https://custom-gw.example.com/v1');

    let savedId: string | null = null;
    await act(async () => {
      savedId = await result.current.persistProvider();
    });
    expect(savedId).not.toBeNull();
    const created = await repository.getProvider(savedId!);
    expect(created?.name).toBe('custom-gw.example.com');
    expect(useProviderStore.getState().sessionHeaders[savedId!]).toBe('x-opencode-session');
  });

  it('keeps existing API key when editing with empty API key input', async () => {
    const createdId = await useProviderStore.getState().createProvider(
      {
        name: '保留密钥渠道',
        vendorPreset: 'openai',
        baseUrl: 'https://api.example.com/v1',
        chatCompletionsPath: '/chat/completions',
        modelsPath: '/models',
        enabled: true,
        allowInsecureHttp: false,
      },
      'sk-test-keep-me',
    );
    expect(createdId).not.toBeNull();

    const { result } = await renderHook(() =>
      useProviderForm({
        routeId: createdId!,
        presetParamKey: null,
        paramBaseUrl: null,
        importTokenFlag: false,
      }),
    );

    await act(() => {
      result.current.setName('保留密钥渠道-改名');
      result.current.setApiKeyInput('');
    });

    await act(async () => {
      await result.current.persistProvider();
    });

    const key = keyBackend.get(`jarvisai.apikey.${createdId!}`);
    expect(key).toBe('sk-test-keep-me');
  });

  it('parses batch model IDs and edits/removes/adds cloned preset models without mutating catalog', async () => {
    expect(parseBatchModelIds('gpt-5, deepseek-chat\n  gpt-5 ，claude-sonnet-4\n\n')).toEqual([
      'gpt-5',
      'deepseek-chat',
      'claude-sonnet-4',
    ]);

    const originalCatalogIds = getCatalogEntry('deepseek')!.models.map((m) => m.modelId);

    const { result } = await renderHook(() =>
      useProviderForm({
        routeId: 'new',
        presetParamKey: 'deepseek',
        paramBaseUrl: null,
        importTokenFlag: false,
      }),
    );

    expect(result.current.draftPresetModels).toHaveLength(2);
    const firstModel = result.current.draftPresetModels[0]!;
    const secondModel = result.current.draftPresetModels[1]!;

    // 修改第一个预设模型 ID，移除第二个旧预设模型，再批量添加 2 个新模型（含重复）
    await act(() => {
      result.current.updateDraftPresetModel({
        ...firstModel,
        apiModelId: 'deepseek-v3-custom',
        displayName: 'DeepSeek V3 Custom',
      });
      result.current.removeDraftPresetModel(secondModel.id);
      const added = result.current.addDraftPresetModels('model-alpha,\nmodel-beta, model-alpha');
      expect(added).toBe(2);
      result.current.setApiKeyInput('sk-test-deepseek-custom');
    });

    // 确保静态目录常量未被污染
    expect(getCatalogEntry('deepseek')!.models.map((m) => m.modelId)).toEqual(originalCatalogIds);

    let savedId: string | null = null;
    await act(async () => {
      savedId = await result.current.persistProvider();
    });
    expect(savedId).not.toBeNull();

    const savedModels = await repository.listModels(savedId!);
    expect(savedModels.map((m) => m.apiModelId).sort()).toEqual([
      'deepseek-v3-custom',
      'model-alpha',
      'model-beta',
    ]);
  });
});
