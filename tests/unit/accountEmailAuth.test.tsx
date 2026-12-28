import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn() },
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));

import {
  AuthError,
  JarvisHubClient,
  jarvisHubClient,
  type CloudQuota,
} from '@/services/auth/authClient';
import { useChatStore } from '@/stores/chatStore';
import AccountScreen from '../../app/account';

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
  balance_credits: 120,
  total_used_credits: 5,
  total_requests: 3,
  created_at: '2026-12-28T00:00:00.000Z',
};

describe('JarvisHubClient 4 个账号认证接口', () => {
  it('supports sendEmailCode, loginWithEmailCode, resetPasswordWithEmailCode, changePassword and maps error codes', async () => {
    const kv = new Map<string, string>();
    const requests: Array<{ url: string; method: string; body?: string; auth?: string }> = [];

    const client = new JarvisHubClient({
      initialBaseUrl: 'https://api.trumpcard.cn',
      store: {
        async getItemAsync(k) {
          return kv.get(k) ?? null;
        },
        async setItemAsync(k, v) {
          kv.set(k, v);
        },
        async deleteItemAsync(k) {
          kv.delete(k);
        },
      },
      fetchImpl: async (url, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        requests.push({
          url,
          method: init?.method ?? 'GET',
          body: typeof init?.body === 'string' ? init.body : undefined,
          auth: headers.Authorization,
        });
        if (url.endsWith('/v1/auth/email-code/send')) {
          const parsed = JSON.parse(String(init?.body)) as { email: string; purpose: string };
          if (parsed.email === 'cooldown@example.com') {
            return new Response(
              JSON.stringify({ error: { code: 'otp_cooldown', message: '发送过于频繁，请 59 秒后再试' } }),
              { status: 429 },
            );
          }
          return new Response(
            JSON.stringify({
              sent: true,
              purpose: parsed.purpose,
              cooldown_seconds: 60,
              expires_in_seconds: 600,
              message: '如果该邮箱已注册，验证码已发送，请在 10 分钟内查收',
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/auth/login-code')) {
          return new Response(
            JSON.stringify({
              access_token: 'tok-access-1',
              refresh_token: 'tok-refresh-1',
              token_type: 'bearer',
              expires_in: 900,
              user: SAMPLE_QUOTA,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/account/quota')) {
          return new Response(JSON.stringify(SAMPLE_QUOTA), { status: 200 });
        }
        if (url.endsWith('/v1/models')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (url.endsWith('/v1/auth/password/reset')) {
          return new Response(
            JSON.stringify({
              reset: true,
              sessions_revoked: true,
              message: '密码已重置，请使用新密码重新登录',
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/auth/password/change')) {
          return new Response(
            JSON.stringify({
              changed: true,
              sessions_revoked: true,
              access_token: 'tok-access-2',
              refresh_token: 'tok-refresh-2',
              token_type: 'bearer',
              expires_in: 900,
              user: SAMPLE_QUOTA,
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      },
    });

    // 1) 发送验证码与错误码映射
    const sendRes = await client.sendEmailCode('alice@example.com', 'login');
    expect(sendRes.sent).toBe(true);
    expect(sendRes.cooldown_seconds).toBe(60);

    await expect(
      client.sendEmailCode('cooldown@example.com', 'login'),
    ).rejects.toMatchObject({ message: expect.stringContaining('发送过于频繁') });

    // 2) 验证码登录写入 token 与会话快照
    const quota = await client.loginWithEmailCode({
      email: 'alice@example.com',
      code: '123456',
      platform: 'android',
    });
    expect(quota.email).toBe('alice@example.com');
    expect(await client.getAccessToken()).toBe('tok-access-1');
    expect(await client.getRefreshToken()).toBe('tok-refresh-1');
    expect(client.getSnapshot().loggedIn).toBe(true);

    // 3) 忘记密码重置
    const resetRes = await client.resetPasswordWithEmailCode({
      email: 'alice@example.com',
      code: '654321',
      newPassword: 'NewPassword123!',
    });
    expect(resetRes.reset).toBe(true);
    expect(resetRes.sessions_revoked).toBe(true);

    // 4) 已登录修改密码后自动替换本地 access/refresh token，无需退出
    const changeRes = await client.changePassword({
      currentPassword: 'OldPassword123!',
      newPassword: 'NewPassword456!',
      platform: 'android',
    });
    expect(changeRes.changed).toBe(true);
    expect(await client.getAccessToken()).toBe('tok-access-2');
    expect(await client.getRefreshToken()).toBe('tok-refresh-2');
    expect(client.getSnapshot().loggedIn).toBe(true);

    const changeReq = requests.find((r) => r.url.endsWith('/v1/auth/password/change'));
    expect(changeReq?.auth).toBe('Bearer tok-access-1');
  });
});

describe('AccountScreen 验证码登录、忘记密码与修改密码 UI', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    useChatStore.getState().reset();
  });

  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
  });

  it('supports email code login with 60s cooldown and forgot-password reset flow', async () => {
    jest.spyOn(jarvisHubClient, 'hydrate').mockResolvedValue();
    jest.spyOn(jarvisHubClient, 'getSnapshot').mockReturnValue({
      hydrated: true,
      baseUrl: 'https://api.trumpcard.cn',
      loggedIn: false,
      quota: null,
      models: [],
      selectedModelId: null,
      lastSyncAt: null,
    });
    const sendSpy = jest.spyOn(jarvisHubClient, 'sendEmailCode').mockResolvedValue({
      sent: true,
      purpose: 'login',
      cooldown_seconds: 60,
      expires_in_seconds: 600,
      message: '如果该邮箱已注册，验证码已发送，请在 10 分钟内查收',
    });
    const loginSpy = jest
      .spyOn(jarvisHubClient, 'loginWithEmailCode')
      .mockResolvedValue(SAMPLE_QUOTA);
    const resetSpy = jest
      .spyOn(jarvisHubClient, 'resetPasswordWithEmailCode')
      .mockResolvedValue({
        reset: true,
        sessions_revoked: true,
        message: '密码已重置，请使用新密码重新登录',
      });
    jest.spyOn(jarvisHubClient, 'listCloudModels').mockResolvedValue([]);

    const view = await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <AccountScreen />
      </SafeAreaProvider>,
    );

    // 1) 切换到验证码登录，发送验证码并进入 60s 倒计时
    await fireEvent.press(view.getByText('验证码登录'));
    await fireEvent.changeText(view.getByPlaceholderText('邮箱地址'), 'alice@example.com');
    await fireEvent.press(view.getByTestId('account-send-otp'));

    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledWith('alice@example.com', 'login');
      expect(view.getByText('60s')).toBeTruthy();
    });

    await fireEvent.changeText(view.getByPlaceholderText('6 位邮箱验证码'), '123456');
    await fireEvent.press(view.getByTestId('account-submit-auth'));
    await waitFor(() => {
      expect(loginSpy).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'alice@example.com', code: '123456' }),
      );
    });

    // 2) 切回密码登录并点击「忘记密码？」
    await fireEvent.press(view.getByText('密码登录'));
    await fireEvent.press(view.getByTestId('account-forgot-password-btn'));
    await waitFor(() => {
      expect(view.getByTestId('account-reset-password-modal')).toBeTruthy();
    });

    await fireEvent.press(view.getByTestId('reset-send-code-btn'));
    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledWith('alice@example.com', 'reset_password');
    });

    // 两次密码不一致先在本地拦截
    await fireEvent.changeText(view.getByTestId('reset-code-input'), '654321');
    await fireEvent.changeText(view.getByTestId('reset-new-password-input'), 'NewPass123!');
    await fireEvent.changeText(view.getByTestId('reset-confirm-password-input'), 'DiffPass123!');
    await fireEvent.press(view.getByTestId('reset-submit-btn'));
    expect(view.getByTestId('reset-error-text')).toBeTruthy();
    expect(resetSpy).not.toHaveBeenCalled();

    // 修正后提交成功并关闭弹窗
    await fireEvent.changeText(view.getByTestId('reset-confirm-password-input'), 'NewPass123!');
    await fireEvent.press(view.getByTestId('reset-submit-btn'));
    await waitFor(() => {
      expect(resetSpy).toHaveBeenCalledWith({
        email: 'alice@example.com',
        code: '654321',
        newPassword: 'NewPass123!',
      });
    });
  });

  it('allows signed-in user to change password with validation and success notice', async () => {
    jest.spyOn(jarvisHubClient, 'hydrate').mockResolvedValue();
    jest.spyOn(jarvisHubClient, 'getSnapshot').mockReturnValue({
      hydrated: true,
      baseUrl: 'https://api.trumpcard.cn',
      loggedIn: true,
      quota: SAMPLE_QUOTA,
      models: [],
      selectedModelId: null,
      lastSyncAt: null,
    });
    jest.spyOn(jarvisHubClient, 'getLedger').mockResolvedValue({
      items: [],
      total: 0,
      limit: 30,
      offset: 0,
    });
    const changeSpy = jest.spyOn(jarvisHubClient, 'changePassword').mockResolvedValue({
      changed: true,
      sessions_revoked: true,
      access_token: 'tok-new',
      refresh_token: 'ref-new',
      token_type: 'bearer',
      expires_in: 900,
      user: SAMPLE_QUOTA,
    });

    const view = await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <AccountScreen />
      </SafeAreaProvider>,
    );

    await fireEvent.press(view.getByText('修改密码'));
    await waitFor(() => {
      expect(view.getByTestId('account-change-password-modal')).toBeTruthy();
    });

    // 新旧密码相同被本地拦截
    await fireEvent.changeText(view.getByTestId('change-current-password-input'), 'SamePass123!');
    await fireEvent.changeText(view.getByTestId('change-new-password-input'), 'SamePass123!');
    await fireEvent.changeText(view.getByTestId('change-confirm-password-input'), 'SamePass123!');
    await fireEvent.press(view.getByTestId('change-submit-btn'));
    expect(view.getByTestId('change-error-text')).toBeTruthy();
    expect(changeSpy).not.toHaveBeenCalled();

    // 正常提交修改
    await fireEvent.changeText(view.getByTestId('change-new-password-input'), 'BetterPass456!');
    await fireEvent.changeText(view.getByTestId('change-confirm-password-input'), 'BetterPass456!');
    await fireEvent.press(view.getByTestId('change-submit-btn'));

    await waitFor(() => {
      expect(changeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          currentPassword: 'SamePass123!',
          newPassword: 'BetterPass456!',
        }),
      );
      expect(view.getByText('密码已修改，其他设备已下线。')).toBeTruthy();
    });
  });

  it('surfaces AuthError message cleanly', () => {
    const err = new AuthError('UNAUTHORIZED', '当前密码不正确。', 401);
    expect(err.message).toBe('当前密码不正确。');
  });
});
