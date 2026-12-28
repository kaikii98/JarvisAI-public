import {
  buildSelectableModels,
  JARVISHUB_CLOUD_PROVIDER_ID,
  JARVISHUB_CLOUD_PROVIDER_NAME,
  resolveChatSelection,
} from '@/services/ai/modelSelection';
import { JarvisHubClient, toCloudModelId } from '@/services/auth/authClient';
import type { ProviderRepository } from '@/services/repositories/contracts';
import { useProviderStore } from '@/stores/providerStore';
import type { Id } from '@/types/jarvis-contracts';
import type { ModelConfig, ProviderConfig } from '@/types/provider';

function createMemorySecureStore() {
  const map = new Map<string, string>();
  return {
    async getItemAsync(key: string) {
      return map.get(key) ?? null;
    },
    async setItemAsync(key: string, value: string) {
      map.set(key, value);
    },
    async deleteItemAsync(key: string) {
      map.delete(key);
    },
  };
}

function createFakeRepo(options: {
  providers?: ProviderConfig[];
  modelsByProvider?: Record<Id, ModelConfig[]>;
  defaultModelId?: Id | null;
  fixedDefaultModelId?: Id | null;
} = {}): ProviderRepository {
  const providers = options.providers ?? [];
  const modelsByProvider = options.modelsByProvider ?? {};
  const allModels = Object.values(modelsByProvider).flat();
  return {
    listProviders: async () => providers,
    getProvider: async (id: Id) => providers.find((p) => p.id === id) ?? null,
    createProvider: async () => {
      throw new Error('not implemented');
    },
    updateProvider: async () => {
      throw new Error('not implemented');
    },
    deleteProvider: async () => {},
    setProviderEnabled: async () => {},
    getDefaultProviderId: async () => providers[0]?.id ?? null,
    setDefaultProviderId: async () => {},
    getDefaultModelId: async () => options.defaultModelId ?? null,
    setDefaultModelId: async () => {},
    getNewChatDefaultConfig: async () => ({
      mode: options.fixedDefaultModelId ? 'fixed' : 'last_used',
      modelId: options.fixedDefaultModelId ?? null,
      reasoningEffort: 'default',
    }),
    setNewChatDefaultConfig: async () => {},
    getRecentModelIds: async () => [],
    addRecentModelId: async () => [],
    getChatSystemPrompt: async () => '',
    getProviderSessionHeaders: async () => ({}),
    setProviderSessionHeader: async () => {},
    listModels: async (providerId: Id) => modelsByProvider[providerId] ?? [],
    getModel: async (id: Id) => allModels.find((m) => m.id === id) ?? null,
    createModel: async () => {
      throw new Error('not implemented');
    },
    updateModel: async () => {
      throw new Error('not implemented');
    },
    deleteModel: async () => {},
    getActivePrice: async () => null,
    getUsdCnyRate: async () => null,
  } as unknown as ProviderRepository;
}

function makeLocalProvider(id = 'local-1', name = 'Local OpenAI'): ProviderConfig {
  return {
    id,
    name,
    vendorPreset: 'openai',
    protocol: 'openai_chat',
    baseUrl: 'https://api.openai.com/v1',
    chatCompletionsPath: '/chat/completions',
    modelsPath: '/models',
    enabled: true,
    serviceType: 'pay_as_you_go',
    presetKey: 'openai',
    allowInsecureHttp: false,
    supportsStream: true,
    supportsUsage: true,
    supportsStreamUsage: true,
    supportsModelsEndpoint: true,
    health: { status: 'unknown', checkedAt: null, latencyMs: null, errorCode: null },
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  };
}

function makeLocalModel(providerId: Id, id = 'local-gpt-4o'): ModelConfig {
  return {
    id,
    providerId,
    apiModelId: 'gpt-4o',
    displayName: 'GPT-4o',
    roleTag: null,
    enabled: true,
    contextWindowTokens: 128000,
    maxOutputTokens: 4096,
    maxTokensField: 'max_tokens',
    thinkingMode: 'omit',
    supportsTemperature: true,
    supportsImages: true,
    supportsTools: true,
    reasoningOptions: null,
    defaultThinkingLevel: null,
    metadataSource: null,
    metadataUpdatedAt: null,
    metadataVerifiedAt: null,
    contextStatus: null,
    reasoningStatus: null,
    isUserModified: false,
    metadataNote: null,
    firstReplyDelayMs: 30000,
    idleTimeoutMs: 60000,
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('JarvisHub cloud model sync & selection', () => {
  beforeEach(() => {
    useProviderStore.getState().resetStoreForTest();
  });

  it('syncs cloud models into providerStore with enabled=true and exposes them in buildSelectableModels & resolveChatSelection without local API key', async () => {
    const storage = createMemorySecureStore();
    await storage.setItemAsync('jarvis.auth.accessToken', 'token-123');
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          models: [
            {
              id: 'deepseek-chat',
              display_name: 'DeepSeek V3',
              tier: 'beta',
              credits_per_1k_input: 1,
              credits_per_1k_output: 2,
              description: 'Cloud DeepSeek',
            },
            {
              id: 'claude-sonnet-4',
              display_name: 'Claude Sonnet 4',
              tier: 'beta',
              credits_per_1k_input: 3,
              credits_per_1k_output: 6,
              description: 'Cloud Claude',
            },
          ],
        }),
    })) as unknown as typeof fetch;

    const client = new JarvisHubClient({
      initialBaseUrl: 'https://api.trumpcard.cn',
      store: storage,
      fetchImpl: fetchMock,
    });

    const synced = await client.listCloudModels();
    expect(synced).toHaveLength(2);

    const store = useProviderStore.getState();
    expect(store.cloudLoggedIn).toBe(true);
    expect(store.cloudModels).toHaveLength(2);
    expect(store.cloudModels.every((m) => m.enabled)).toBe(true);

    const selectable = buildSelectableModels({
      providers: store.providers,
      modelsByProvider: store.modelsByProvider,
      cloudLoggedIn: store.cloudLoggedIn,
      cloudModels: store.cloudModels,
    });
    expect(selectable.map((item) => item.model.id)).toEqual([
      toCloudModelId('deepseek-chat'),
      toCloudModelId('claude-sonnet-4'),
    ]);
    expect(selectable[0]?.provider.id).toBe(JARVISHUB_CLOUD_PROVIDER_ID);
    expect(selectable[0]?.provider.name).toBe(JARVISHUB_CLOUD_PROVIDER_NAME);

    // 本地无任何自定义 Provider/Key，resolveChatSelection 自动兜底选中首个云端模型
    const repo = createFakeRepo();
    const resolved = await resolveChatSelection(repo, null, {
      cloudLoggedIn: store.cloudLoggedIn,
      cloudModels: store.cloudModels,
      cloudSelectedModelId: client.getSnapshot().selectedModelId,
    });
    expect('reason' in resolved).toBe(false);
    if (!('reason' in resolved)) {
      expect(resolved.provider.id).toBe(JARVISHUB_CLOUD_PROVIDER_ID);
      expect(resolved.model.id).toBe(toCloudModelId('deepseek-chat'));
    }
  });

  it('preserves manually disabled cloud models across re-sync while keeping newly added cloud models enabled', () => {
    const store = useProviderStore.getState();
    store.syncCloudModels([
      { id: 'deepseek-chat', display_name: 'DeepSeek V3' },
      { id: 'claude-sonnet-4', display_name: 'Claude Sonnet 4' },
    ]);

    store.setCloudModelEnabled(toCloudModelId('claude-sonnet-4'), false);
    expect(
      useProviderStore
        .getState()
        .cloudModels.find((m) => m.id === toCloudModelId('claude-sonnet-4'))?.enabled,
    ).toBe(false);

    // 再次同步：旧的手动关闭保持 false，新增模型默认 true
    useProviderStore.getState().syncCloudModels([
      { id: 'deepseek-chat', display_name: 'DeepSeek V3' },
      { id: 'claude-sonnet-4', display_name: 'Claude Sonnet 4' },
      { id: 'gpt-4.1', display_name: 'GPT-4.1' },
    ]);

    const after = useProviderStore.getState();
    expect(after.cloudModels.find((m) => m.apiModelId === 'deepseek-chat')?.enabled).toBe(true);
    expect(after.cloudModels.find((m) => m.apiModelId === 'claude-sonnet-4')?.enabled).toBe(false);
    expect(after.cloudModels.find((m) => m.apiModelId === 'gpt-4.1')?.enabled).toBe(true);
  });

  it('prioritizes fixed cloud default model even when local providers exist', async () => {
    const localProvider = makeLocalProvider();
    const localModel = makeLocalModel(localProvider.id);
    useProviderStore.getState().syncCloudModels([
      { id: 'deepseek-chat', display_name: 'DeepSeek V3' },
    ]);

    const repo = createFakeRepo({
      providers: [localProvider],
      modelsByProvider: { [localProvider.id]: [localModel] },
      fixedDefaultModelId: toCloudModelId('deepseek-chat'),
    });

    const store = useProviderStore.getState();
    const resolved = await resolveChatSelection(repo, null, {
      cloudLoggedIn: store.cloudLoggedIn,
      cloudModels: store.cloudModels,
    });
    expect('reason' in resolved).toBe(false);
    if (!('reason' in resolved)) {
      expect(resolved.provider.id).toBe(JARVISHUB_CLOUD_PROVIDER_ID);
      expect(resolved.model.id).toBe(toCloudModelId('deepseek-chat'));
    }
  });

  it('clears and hides cloud models after logout so stale options are not exposed', async () => {
    const storage = createMemorySecureStore();
    await storage.setItemAsync('jarvis.auth.accessToken', 'token-123');
    await storage.setItemAsync('jarvis.auth.refreshToken', 'refresh-123');
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true }),
    })) as unknown as typeof fetch;

    const client = new JarvisHubClient({
      initialBaseUrl: 'https://api.trumpcard.cn',
      store: storage,
      fetchImpl: fetchMock,
    });

    useProviderStore.getState().syncCloudModels([
      { id: 'deepseek-chat', display_name: 'DeepSeek V3' },
    ]);
    expect(useProviderStore.getState().cloudLoggedIn).toBe(true);
    expect(useProviderStore.getState().cloudModels).toHaveLength(1);

    await client.logoutCloud();

    const store = useProviderStore.getState();
    expect(store.cloudLoggedIn).toBe(false);
    expect(store.cloudModels).toHaveLength(0);

    const selectable = buildSelectableModels({
      providers: store.providers,
      modelsByProvider: store.modelsByProvider,
      cloudLoggedIn: store.cloudLoggedIn,
      cloudModels: store.cloudModels,
    });
    expect(selectable).toHaveLength(0);

    const resolved = await resolveChatSelection(createFakeRepo(), null, {
      cloudLoggedIn: store.cloudLoggedIn,
      cloudModels: store.cloudModels,
    });
    expect('reason' in resolved).toBe(true);
    if ('reason' in resolved) {
      expect(resolved.reason).toBe('no_provider');
    }
  });

  it('syncs cloud models immediately upon loginCloud and exposes them without restart', async () => {
    const storage = createMemorySecureStore();
    const fetchMock = jest.fn(async (url: string) => {
      if (url.endsWith('/v1/auth/login')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              access_token: 'access-abc',
              refresh_token: 'refresh-abc',
              user: {
                id: 'u-1',
                email: 'test@example.com',
                nickname: 'Tester',
                membership_tier: 'beta',
                balance_credits: 100,
                total_used_credits: 0,
              },
            }),
        };
      }
      if (url.endsWith('/v1/me/quota')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              id: 'u-1',
              email: 'test@example.com',
              nickname: 'Tester',
              membership_tier: 'beta',
              balance_credits: 100,
              total_used_credits: 0,
            }),
        };
      }
      if (url.endsWith('/v1/models')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              models: [
                {
                  id: 'gemini-2.5-pro',
                  display_name: 'Gemini 2.5 Pro',
                  tier: 'beta',
                  credits_per_1k_input: 2,
                  credits_per_1k_output: 4,
                  description: 'Cloud Gemini',
                },
              ],
            }),
        };
      }
      return { ok: false, status: 404, text: async () => '{}' };
    }) as unknown as typeof fetch;

    const client = new JarvisHubClient({
      initialBaseUrl: 'https://api.trumpcard.cn',
      store: storage,
      fetchImpl: fetchMock as unknown as (url: string, init?: RequestInit) => Promise<Response>,
    });

    await client.loginCloud({ email: 'test@example.com', password: 'secret' });

    const store = useProviderStore.getState();
    expect(store.cloudLoggedIn).toBe(true);
    expect(store.cloudModels.map((m) => m.id)).toEqual([toCloudModelId('gemini-2.5-pro')]);

    const selectable = buildSelectableModels({
      providers: store.providers,
      modelsByProvider: store.modelsByProvider,
      cloudLoggedIn: store.cloudLoggedIn,
      cloudModels: store.cloudModels,
    });
    expect(selectable).toHaveLength(1);
    expect(selectable[0]?.model.displayName).toBe('Gemini 2.5 Pro');
  });
});
