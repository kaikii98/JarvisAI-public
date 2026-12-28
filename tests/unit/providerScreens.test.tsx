import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, render, waitFor, type RenderResult } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

/**
 * Provider UI 轻渲染测试（无网络请求）。数据库用内存 Node SQLite 注入。
 * 断言全部走本用例 render 返回实例，避免跨套件的共享 screen 残留。
 */

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: {
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    navigate: jest.fn(),
    canGoBack: () => false,
  },
  useLocalSearchParams: () => ({ id: 'new' }),
}));

import { migrate } from '@/services/database/migrate';
import { SqliteProviderRepository } from '@/services/repositories/sqliteProviderRepository';
import { setProviderRepository } from '@/services/repositories/providerRepositoryProvider';
import { SecureKeyStore, setSecureKeyStore } from '@/services/security/apiKeyStore';
import { useProviderStore } from '@/stores/providerStore';
import { NodeSqlDb } from '../db/nodeSqlDb';
import { ProviderListScreen } from '@/features/providers/ProviderListScreen';

const SAFE_AREA_METRICS = {
  frame: { height: 852, width: 393, x: 0, y: 0 },
  insets: { bottom: 34, left: 0, right: 0, top: 59 },
};

describe('Provider 列表页', () => {
  beforeEach(async () => {
    const db = new NodeSqlDb(':memory:');
    await migrate(db);
    setProviderRepository(new SqliteProviderRepository(db));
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
    useProviderStore.getState().resetStoreForTest();
  });

  afterEach(() => {
    cleanup();
    setProviderRepository(null);
    setSecureKeyStore(null);
    useProviderStore.getState().resetStoreForTest();
  });

  it('空态提示 + 添加入口展示', async () => {
    const view: RenderResult = await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <ProviderListScreen />
      </SafeAreaProvider>,
    );
    await waitFor(() =>
      expect(useProviderStore.getState().isLoaded).toBe(true),
    );
    expect(view.getByText('还没有配置自定义服务商')).toBeTruthy();
    expect(view.getAllByText('添加服务商').length).toBeGreaterThan(0);
    expect(view.getByText('口令导入')).toBeTruthy();
  });

  it('创建并通过 Store 展示两个不同厂商的名称与厂商标签', async () => {
    const store = useProviderStore.getState();
    const idA = await store.createProvider(
      {
        name: 'DeepSeek 官方',
        vendorPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        chatCompletionsPath: '/chat/completions',
        modelsPath: '/models',
        enabled: true,
        allowInsecureHttp: false,
      },
      null,
    );
    const idB = await store.createProvider(
      {
        name: '智谱 GLM 官方',
        vendorPreset: 'zhipu',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
        chatCompletionsPath: '/chat/completions',
        modelsPath: '/models',
        enabled: true,
        allowInsecureHttp: false,
      },
      null,
    );
    expect(idA).not.toBeNull();
    expect(idB).not.toBeNull();
    expect(useProviderStore.getState().providers).toHaveLength(2);

    const view: RenderResult = await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <ProviderListScreen />
      </SafeAreaProvider>,
    );
    await waitFor(() => {
      expect(view.getAllByText(/DeepSeek 官方/).length).toBeGreaterThan(0);
      expect(view.getAllByText(/智谱 GLM 官方/).length).toBeGreaterThan(0);
    });
    // 分组展示：按量付费 / 自定义（2）
    expect(view.getByText('按量付费 / 自定义（2）')).toBeTruthy();
    expect(view.getAllByText('未填写 API Key · 点击补全配置').length).toBeGreaterThanOrEqual(2);
  });
});
