import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

jest.mock('expo-router', () => {
  const router = {
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: () => false,
  };
  return {
    Stack: { Screen: () => null },
    router,
    useLocalSearchParams: () => ({}),
  };
});

jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-clipboard', () => ({
  setStringAsync: async () => true,
}));

import { router as mockedRouter } from 'expo-router';
import { migrate } from '@/services/database/migrate';
import { SqliteProviderRepository } from '@/services/repositories/sqliteProviderRepository';
import { SqliteChatRepository } from '@/services/repositories/sqliteChatRepository';
import { setProviderRepository } from '@/services/repositories/providerRepositoryProvider';
import { setChatRepository } from '@/services/repositories/chatRepositoryProvider';
import { SecureKeyStore, setSecureKeyStore } from '@/services/security/apiKeyStore';
import { setChatEngine } from '@/services/ai/chatEngineProvider';
import { useProviderStore } from '@/stores/providerStore';
import { useChatStore } from '@/stores/chatStore';
import { NodeSqlDb } from '../db/nodeSqlDb';
import { createFakeChatEngine } from './helpers/fakeChatEngine';
import { ChatScreen } from '@/features/chat/ChatScreen';

const routerMock = mockedRouter as unknown as { push: jest.Mock };

const SAFE_AREA_METRICS = {
  frame: { height: 852, width: 393, x: 0, y: 0 },
  insets: { bottom: 34, left: 0, right: 0, top: 59 },
};

let db: NodeSqlDb;
let providerRepository: SqliteProviderRepository;

beforeEach(async () => {
  db = new NodeSqlDb(':memory:');
  await migrate(db);
  providerRepository = new SqliteProviderRepository(db);
  setProviderRepository(providerRepository);
  setChatRepository(new SqliteChatRepository(db));
  setSecureKeyStore(
    new SecureKeyStore({
      async getItemAsync() {
        return null;
      },
      async setItemAsync() {
        return undefined;
      },
      async deleteItemAsync() {
        return undefined;
      },
    }),
  );
  setChatEngine(createFakeChatEngine({ chunkDelayMs: 1 }));

  const provider = await providerRepository.createProvider({
    name: 'DeepSeek 官方',
    vendorPreset: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    chatCompletionsPath: '/chat/completions',
    modelsPath: '/models',
    enabled: true,
    allowInsecureHttp: false,
    serviceType: 'pay_as_you_go',
    presetKey: 'deepseek',
  });
  const model = await providerRepository.createModel({
    providerId: provider.id,
    apiModelId: 'deepseek-chat',
    displayName: '对话模型',
    roleTag: null,
    enabled: true,
    contextWindowTokens: 65536,
    maxOutputTokens: 4096,
    maxTokensField: 'max_tokens',
    thinkingMode: 'omit',
    supportsTemperature: true,
    firstReplyDelayMs: 60000,
    idleTimeoutMs: 45000,
  });
  await providerRepository.appendPrice({
    modelId: model.id,
    currency: 'CNY',
    inputPerMtok: 2,
    outputPerMtok: 8,
    cacheHitPerMtok: null,
    effectiveFrom: Date.now(),
    sourceType: 'manual',
    sourceNote: null,
  });

  useProviderStore.getState().resetStoreForTest();
  await useProviderStore.getState().hydrate();
  useChatStore.getState().reset();
  useChatStore.setState({ isHydrated: true });
  routerMock.push.mockClear();
});

afterEach(async () => {
  cleanup();
  setChatEngine(null);
  setProviderRepository(null);
  setChatRepository(null);
  setSecureKeyStore(null);
  useProviderStore.getState().resetStoreForTest();
  useChatStore.getState().reset();
  await db.closeAsync();
});

function renderChat() {
  return render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <ChatScreen />
    </SafeAreaProvider>,
  );
}

describe('聊天页快捷切换（T1.7）', () => {
  it('打开左侧抽屉可搜索并新建会话', async () => {
    const firstId = useChatStore.getState().createConversation();
    await waitFor(() => {
      expect(useChatStore.getState().conversations).toHaveLength(1);
    });
    useChatStore.setState({ currentConversationId: firstId });

    const view = await renderChat();
    await fireEvent.press(view.getByTestId('chat-header-menu'));
    await waitFor(() => {
      expect(view.getByTestId('app-drawer')).toBeTruthy();
    });

    await fireEvent.press(view.getByTestId('drawer-search-button'));
    await waitFor(() => expect(view.getByTestId('drawer-search-input')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('drawer-search-input'), '不存在的会话');
    await waitFor(() => {
      expect(view.getByText('没有匹配的会话')).toBeTruthy();
    });

    await fireEvent.press(view.getByTestId('drawer-new-chat'));
    await waitFor(() => {
      expect(view.queryByTestId('app-drawer')).toBeNull();
    });
    expect(useChatStore.getState().currentConversationId).not.toBeNull();
  });

  it('点击顶部模型胶囊可在悬浮菜单就地切换模型、联动回退思考档位且不跳转页面', async () => {
    const provider = useProviderStore.getState().providers[0]!;
    const secondModel = await providerRepository.createModel({
      providerId: provider.id,
      apiModelId: 'deepseek-lite',
      displayName: '轻量模型',
      roleTag: null,
      enabled: true,
      contextWindowTokens: 32768,
      maxOutputTokens: 4096,
      maxTokensField: 'max_tokens',
      thinkingMode: 'enabled',
      supportsTemperature: true,
      supportsImages: true,
      reasoningOptions: [{ type: 'effort', values: ['none', 'low'] }],
      firstReplyDelayMs: 60000,
      idleTimeoutMs: 45000,
    });
    await useProviderStore.getState().hydrate(true);
    const allModels = useProviderStore.getState().modelsByProvider[provider.id]!;
    const firstModel = allModels.find((m) => m.id !== secondModel.id)!;

    // 让测试引擎的 preflight 按 preferredModelId 返回真实模型信息
    const baseEngine = createFakeChatEngine({ chunkDelayMs: 1 });
    setChatEngine({
      ...baseEngine,
      async preflight(input) {
        const target =
          allModels.find((m) => m.id === input.preferredModelId) ?? firstModel;
        return {
          ok: true,
          selection: {
            providerId: provider.id,
            providerName: provider.name,
            serviceType: provider.serviceType,
            modelId: target.id,
            modelName: target.displayName,
            apiModelId: target.apiModelId,
            currency: 'CNY',
            inputPerMtok: 2,
            outputPerMtok: 8,
          },
        };
      },
    });
    await useChatStore.getState().refreshSelection();
    useChatStore.getState().createConversation();

    const view = await renderChat();
    await waitFor(() => {
      expect(useChatStore.getState().selection?.modelId).toBe(firstModel.id);
    });

    await fireEvent.press(view.getByTestId('chat-header-model-pill'));
    await waitFor(() => {
      expect(view.getByTestId('model-menu-sheet')).toBeTruthy();
    });

    // 先选中 high 档位
    await fireEvent.press(view.getByTestId('reasoning-option-high'));
    expect(useChatStore.getState().reasoningEffort).toBe('high');

    // 点击「当前模型 / 切换」就地弹出悬浮圆角菜单，不触发页面跳转
    await fireEvent.press(view.getByTestId('model-menu-open-picker'));
    await waitFor(() => {
      expect(view.getByTestId('model-switch-popover')).toBeTruthy();
    });
    expect(routerMock.push).not.toHaveBeenCalled();

    // 验证当前选中模型状态与两个已启用模型均展示
    expect(
      view.getByTestId(`popover-model-item-${firstModel.id}`).props.accessibilityState?.selected,
    ).toBe(true);
    expect(view.getByTestId(`popover-model-item-${secondModel.id}`)).toBeTruthy();

    // 切换到不支持 high 的新模型：悬浮菜单收起、仍不跳转、思考档位自动回退为 default
    await fireEvent.press(view.getByTestId(`popover-model-item-${secondModel.id}`));
    await waitFor(() => {
      expect(view.queryByTestId('model-switch-popover')).toBeNull();
      expect(useChatStore.getState().selection?.modelId).toBe(secondModel.id);
    });
    expect(routerMock.push).not.toHaveBeenCalled();
    expect(useChatStore.getState().reasoningEffort).toBe('default');
    expect(view.queryByTestId('reasoning-option-high')).toBeNull();
    expect(view.getByTestId('reasoning-option-low')).toBeTruthy();

    // 底部管理入口点击后关闭面板并跳转 /providers
    await fireEvent.press(view.getByTestId('model-menu-open-picker'));
    await waitFor(() => {
      expect(view.getByTestId('popover-manage-providers')).toBeTruthy();
    });
    await fireEvent.press(view.getByTestId('popover-manage-providers'));
    expect(routerMock.push).toHaveBeenCalledWith('/providers');
  });
});
