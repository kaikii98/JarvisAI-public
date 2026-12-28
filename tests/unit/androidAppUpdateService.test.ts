import { beforeEach, describe, expect, jest, test } from '@jest/globals';

jest.mock('expo-updates', () => ({
  __esModule: true,
  isEnabled: false,
  channel: null,
  runtimeVersion: null,
  updateId: null,
  checkForUpdateAsync: jest.fn(),
  fetchUpdateAsync: jest.fn(),
  reloadAsync: jest.fn(),
}));

jest.mock('expo-file-system/legacy', () => ({
  __esModule: true,
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: jest.fn(),
  deleteAsync: jest.fn(),
  createDownloadResumable: jest.fn(),
}));

import {
  checkAndroidAppUpdate,
  downloadAndInstallAndroidUpdate,
  evaluateAndroidUpdate,
  parseAndroidUpdateManifest,
  type AndroidFileSystemAdapter,
  type AndroidUpdateManifest,
  type DismissedVersionStore,
  type NativeApkInstallerBridge,
} from '@/services/updates/androidAppUpdateService';

const VALID_SHA256 =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function makeManifest(
  overrides: Partial<AndroidUpdateManifest> = {},
): AndroidUpdateManifest {
  return {
    platform: 'android',
    version: '3.2.0',
    versionCode: 2,
    forceUpdate: false,
    changelog: ['修复已知问题', '优化性能'],
    url: 'https://dl.trumpcard.cn/releases/android/JarvisAI-3.2.0-android-release.apk',
    sha256: VALID_SHA256,
    sizeBytes: 1024 * 1024 * 25,
    publishedAt: '2026-12-28T00:00:00.000Z',
    ...overrides,
  };
}

function createMemoryDismissedStore(initial: number | null = null): DismissedVersionStore {
  let value = initial;
  return {
    async getDismissedVersionCode() {
      return value;
    },
    async setDismissedVersionCode(code: number) {
      value = code;
    },
  };
}

function createFetchMock(ok: boolean, body: unknown, status = 200) {
  return jest.fn(async () => ({
    ok,
    status,
    json: async () => body,
  })) as unknown as typeof fetch;
}

describe('androidAppUpdateService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('parseAndroidUpdateManifest rejects http:// URLs, non-android platform, and invalid sha256', () => {
    expect(
      parseAndroidUpdateManifest({
        ...makeManifest(),
        url: 'http://dl.trumpcard.cn/releases/android/app.apk',
      }),
    ).toBeNull();

    expect(
      parseAndroidUpdateManifest({
        ...makeManifest(),
        platform: 'ios',
      }),
    ).toBeNull();

    expect(
      parseAndroidUpdateManifest({
        ...makeManifest(),
        sha256: 'not-a-valid-sha256',
      }),
    ).toBeNull();

    const parsed = parseAndroidUpdateManifest({
      ...makeManifest(),
      sha256: VALID_SHA256.toUpperCase(),
      changelog: '第一条\n第二条',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.sha256).toBe(VALID_SHA256);
    expect(parsed?.changelog).toEqual(['第一条', '第二条']);
  });

  test('evaluateAndroidUpdate compares versionCode first and falls back to semver', () => {
    const manifest = makeManifest({ version: '3.2.0', versionCode: 2 });

    expect(
      evaluateAndroidUpdate({
        localVersion: '3.1.0',
        localVersionCode: 1,
        manifest,
        dismissedVersionCode: null,
      }).hasUpdate,
    ).toBe(true);

    expect(
      evaluateAndroidUpdate({
        localVersion: '3.2.0',
        localVersionCode: 2,
        manifest,
        dismissedVersionCode: null,
      }).hasUpdate,
    ).toBe(false);

    // versionCode 相同但 semver 更高时兜底触发更新
    expect(
      evaluateAndroidUpdate({
        localVersion: '3.1.0',
        localVersionCode: 2,
        manifest,
        dismissedVersionCode: null,
      }).hasUpdate,
    ).toBe(true);

    // 无本地 versionCode 时使用 semver 兜底
    expect(
      evaluateAndroidUpdate({
        localVersion: '3.1.0',
        localVersionCode: null,
        manifest,
        dismissedVersionCode: null,
      }).hasUpdate,
    ).toBe(true);
  });

  test('evaluateAndroidUpdate enforces forceUpdate and minSupportedVersionCode', () => {
    const forcedManifest = makeManifest({ versionCode: 3, forceUpdate: true });
    const forcedEval = evaluateAndroidUpdate({
      localVersion: '3.1.0',
      localVersionCode: 1,
      manifest: forcedManifest,
      dismissedVersionCode: 3,
    });
    expect(forcedEval.isForced).toBe(true);
    expect(forcedEval.isDismissed).toBe(false);
    expect(forcedEval.shouldPrompt).toBe(true);

    const minSupportedManifest = makeManifest({
      versionCode: 5,
      forceUpdate: false,
      minSupportedVersionCode: 3,
    });
    const minEval = evaluateAndroidUpdate({
      localVersion: '3.1.0',
      localVersionCode: 2,
      manifest: minSupportedManifest,
      dismissedVersionCode: 5,
    });
    expect(minEval.isForced).toBe(true);
    expect(minEval.shouldPrompt).toBe(true);
  });

  test('dismissed version suppresses silent prompt until a higher version is released', async () => {
    const manifestV2 = makeManifest({ version: '3.2.0', versionCode: 2 });
    const store = createMemoryDismissedStore(2);

    const silentSame = await checkAndroidAppUpdate({
      silent: true,
      fetchImpl: createFetchMock(true, manifestV2),
      localInfo: { version: '3.1.0', versionCode: 1 },
      dismissedStore: store,
    });
    expect(silentSame.status).toBe('update-available');
    expect(silentSame.shouldPrompt).toBe(false);

    // 手动检查时不受“稍后”忽略限制
    const manualSame = await checkAndroidAppUpdate({
      silent: false,
      fetchImpl: createFetchMock(true, manifestV2),
      localInfo: { version: '3.1.0', versionCode: 1 },
      dismissedStore: store,
    });
    expect(manualSame.shouldPrompt).toBe(true);

    // 出更高版本 v3 时重新提示
    const manifestV3 = makeManifest({ version: '3.3.0', versionCode: 3 });
    const silentHigher = await checkAndroidAppUpdate({
      silent: true,
      fetchImpl: createFetchMock(true, manifestV3),
      localInfo: { version: '3.1.0', versionCode: 1 },
      dismissedStore: store,
    });
    expect(silentHigher.shouldPrompt).toBe(true);
  });

  test('checkAndroidAppUpdate handles HTTP errors and network failures gracefully', async () => {
    const silentErr = await checkAndroidAppUpdate({
      silent: true,
      fetchImpl: createFetchMock(false, {}, 502),
      localInfo: { version: '3.1.0', versionCode: 1 },
      dismissedStore: createMemoryDismissedStore(),
    });
    expect(silentErr.status).toBe('error');
    expect(silentErr.message).toBe('');

    const manualErr = await checkAndroidAppUpdate({
      silent: false,
      fetchImpl: jest.fn(async () => {
        throw new Error('Network request failed');
      }) as unknown as typeof fetch,
      localInfo: { version: '3.1.0', versionCode: 1 },
      dismissedStore: createMemoryDismissedStore(),
    });
    expect(manualErr.status).toBe('error');
    expect(manualErr.message).toBe('检查更新失败（网络请求失败）');
  });

  test('downloadAndInstallAndroidUpdate rejects SHA-256 mismatch, deletes temp file, and never installs', async () => {
    const deleteAsync = jest.fn<AndroidFileSystemAdapter['deleteAsync']>(async () => {});
    const makeDirectoryAsync = jest.fn<AndroidFileSystemAdapter['makeDirectoryAsync']>(async () => {});
    const fsImpl: AndroidFileSystemAdapter = {
      cacheDirectory: 'file:///cache/',
      makeDirectoryAsync,
      deleteAsync,
      createDownloadResumable: (_uri, fileUri, _opts, cb) => ({
        downloadAsync: async () => {
          cb?.({ totalBytesWritten: 50, totalBytesExpectedToWrite: 100 });
          return { uri: fileUri, status: 200 };
        },
      }),
    };
    const installApk = jest.fn<NativeApkInstallerBridge['installApk']>(async () => true);
    const installerImpl: NativeApkInstallerBridge = {
      getAppVersionInfo: async () => ({ versionName: '3.1.0', versionCode: 1 }),
      canRequestPackageInstalls: async () => true,
      openInstallUnknownAppsSettings: async () => true,
      computeFileSha256: async () =>
        'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
      installApk,
    };

    const progressValues: number[] = [];
    const result = await downloadAndInstallAndroidUpdate({
      manifest: makeManifest(),
      onProgress: (p) => progressValues.push(p),
      platformOS: 'android',
      fileSystemImpl: fsImpl,
      installerImpl,
    });

    expect(result.status).toBe('checksum-mismatch');
    expect(installApk).not.toHaveBeenCalled();
    expect(deleteAsync).toHaveBeenCalledWith(
      'file:///cache/updates/JarvisAI-2.apk',
      { idempotent: true },
    );
    expect(progressValues).toContain(50);
    expect(progressValues).toContain(100);
  });

  test('downloadAndInstallAndroidUpdate rejects non-https URL and guides permission when missing', async () => {
    const badUrlRes = await downloadAndInstallAndroidUpdate({
      manifest: makeManifest({
        url: 'http://dl.trumpcard.cn/releases/android/app.apk',
      }),
      platformOS: 'android',
    });
    expect(badUrlRes.status).toBe('error');

    const fsImpl: AndroidFileSystemAdapter = {
      cacheDirectory: 'file:///cache/',
      makeDirectoryAsync: jest.fn(async () => {}),
      deleteAsync: jest.fn(async () => {}),
      createDownloadResumable: (_uri, fileUri) => ({
        downloadAsync: async () => ({ uri: fileUri, status: 200 }),
      }),
    };
    const installApk = jest.fn<NativeApkInstallerBridge['installApk']>(async () => true);
    const installerNoPerm: NativeApkInstallerBridge = {
      getAppVersionInfo: async () => ({ versionName: '3.1.0', versionCode: 1 }),
      canRequestPackageInstalls: async () => false,
      openInstallUnknownAppsSettings: async () => true,
      computeFileSha256: async () => VALID_SHA256,
      installApk,
    };

    const permRes = await downloadAndInstallAndroidUpdate({
      manifest: makeManifest(),
      platformOS: 'android',
      fileSystemImpl: fsImpl,
      installerImpl: installerNoPerm,
    });
    expect(permRes.status).toBe('permission-required');
    expect(installApk).not.toHaveBeenCalled();

    const installerWithPerm: NativeApkInstallerBridge = {
      ...installerNoPerm,
      canRequestPackageInstalls: async () => true,
    };
    const okRes = await downloadAndInstallAndroidUpdate({
      manifest: makeManifest(),
      platformOS: 'android',
      fileSystemImpl: fsImpl,
      installerImpl: installerWithPerm,
    });
    expect(okRes.status).toBe('installing');
    expect(installApk).toHaveBeenCalledWith(
      'file:///cache/updates/JarvisAI-2.apk',
    );
  });

  test('downloadAndInstallAndroidUpdate degrades gracefully on non-android platforms', async () => {
    const iosRes = await downloadAndInstallAndroidUpdate({
      manifest: makeManifest(),
      platformOS: 'ios',
    });
    expect(iosRes.status).toBe('unsupported');
  });
});
