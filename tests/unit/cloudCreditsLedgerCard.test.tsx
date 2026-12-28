import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), back: jest.fn() },
}));

import { router as mockedRouter } from 'expo-router';
import {
  AuthError,
  jarvisHubClient,
  type CloudLedgerItem,
  type CloudQuota,
} from '@/services/auth/authClient';
import { CloudCreditsLedgerCard } from '@/components/cost/CloudCreditsLedgerCard';

const mockPush = mockedRouter.push as unknown as jest.Mock;

const SAFE_AREA_METRICS = {
  frame: { height: 852, width: 393, x: 0, y: 0 },
  insets: { bottom: 34, left: 0, right: 0, top: 59 },
};

const SAMPLE_QUOTA: CloudQuota = {
  user_id: 'usr_1',
  email: 'alice@example.com',
  nickname: 'Alice',
  membership_tier: 'beta',
  membership_tier_label: '内测用户',
  balance_credits: 156.95,
  total_used_credits: 43.05,
  total_requests: 12,
  created_at: '2026-12-28T00:00:00.000Z',
};

const SAMPLE_ITEMS: CloudLedgerItem[] = [
  {
    id: 'ldg_1',
    delta_credits: -1.25,
    balance_after: 156.95,
    kind: 'usage',
    kind_label: '模型对话消耗',
    model_id: 'GPT-6.2 Sol',
    note: '',
    created_at: '2026-12-28T10:30:00.000Z',
  },
  {
    id: 'ldg_2',
    delta_credits: 100,
    balance_after: 158.2,
    kind: 'redeem',
    kind_label: 'CDK 兑换充值',
    model_id: '',
    note: '内测礼券',
    created_at: '2026-12-27T08:00:00.000Z',
  },
];

function renderCard() {
  return render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <CloudCreditsLedgerCard />
    </SafeAreaProvider>,
  );
}

describe('成本页「积分消耗明细」可折叠区块', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockPush.mockClear();
  });

  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
  });

  it('默认折叠，点击展开拉取并显示明细，再次点击收起', async () => {
    jest.spyOn(jarvisHubClient, 'getSnapshot').mockReturnValue({
      hydrated: true,
      baseUrl: 'https://api.trumpcard.cn',
      loggedIn: true,
      quota: SAMPLE_QUOTA,
      models: [],
      selectedModelId: null,
      lastSyncAt: null,
    });
    const ledgerSpy = jest.spyOn(jarvisHubClient, 'getLedger').mockResolvedValue({
      items: SAMPLE_ITEMS,
      total: 2,
      limit: 15,
      offset: 0,
    });

    const view = await renderCard();

    // 1) 默认折叠，不展示正文，不触发额外网络请求
    expect(view.getByText('积分消耗明细')).toBeTruthy();
    expect(view.queryByTestId('credits-ledger-body')).toBeNull();
    expect(ledgerSpy).not.toHaveBeenCalled();

    // 2) 点击头部展开，展示明细列表
    await fireEvent.press(view.getByTestId('credits-ledger-header'));
    await waitFor(() => {
      expect(view.getByTestId('credits-ledger-body')).toBeTruthy();
      expect(view.getByText('模型对话消耗')).toBeTruthy();
      expect(view.getByText('-1.25')).toBeTruthy();
      expect(view.getByText('CDK 兑换充值')).toBeTruthy();
      expect(view.getByText('+100')).toBeTruthy();
    });
    expect(ledgerSpy).toHaveBeenCalledTimes(1);

    // 3) 再次点击头部收起
    await fireEvent.press(view.getByTestId('credits-ledger-header'));
    await waitFor(() => {
      expect(view.queryByTestId('credits-ledger-body')).toBeNull();
    });
  });

  it('未登录态展示登录引导并可跳转账号页', async () => {
    jest.spyOn(jarvisHubClient, 'getSnapshot').mockReturnValue({
      hydrated: true,
      baseUrl: 'https://api.trumpcard.cn',
      loggedIn: false,
      quota: null,
      models: [],
      selectedModelId: null,
      lastSyncAt: null,
    });

    const view = await renderCard();
    await fireEvent.press(view.getByTestId('credits-ledger-header'));

    await waitFor(() => {
      expect(view.getByTestId('credits-ledger-signed-out')).toBeTruthy();
      expect(view.getByText('登录 JarvisHub 账号后可查看积分消耗明细')).toBeTruthy();
    });

    await fireEvent.press(view.getByTestId('credits-ledger-login-btn'));
    expect(mockPush).toHaveBeenCalledWith('/account');
  });

  it('空列表态与请求失败重试态正常展示', async () => {
    jest.spyOn(jarvisHubClient, 'getSnapshot').mockReturnValue({
      hydrated: true,
      baseUrl: 'https://api.trumpcard.cn',
      loggedIn: true,
      quota: SAMPLE_QUOTA,
      models: [],
      selectedModelId: null,
      lastSyncAt: null,
    });
    const ledgerSpy = jest
      .spyOn(jarvisHubClient, 'getLedger')
      .mockRejectedValueOnce(new AuthError('NETWORK', '网络连接超时'))
      .mockResolvedValueOnce({
        items: [],
        total: 0,
        limit: 15,
        offset: 0,
      });

    const view = await renderCard();
    await fireEvent.press(view.getByTestId('credits-ledger-header'));

    // 首次失败展示错误与重试按钮
    await waitFor(() => {
      expect(view.getByTestId('credits-ledger-error')).toBeTruthy();
      expect(view.getByText('网络连接超时')).toBeTruthy();
    });

    // 点击重试后返回空列表
    await fireEvent.press(view.getByTestId('credits-ledger-retry-btn'));
    await waitFor(() => {
      expect(view.getByTestId('credits-ledger-empty')).toBeTruthy();
      expect(view.getByText('暂无积分消耗记录')).toBeTruthy();
    });
    expect(ledgerSpy).toHaveBeenCalledTimes(2);
  });
});
