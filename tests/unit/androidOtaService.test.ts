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

import { ANDROID_GITHUB_RELEASES_URL } from '@/constants/appUpdate';
import type {
  AndroidFileSystemAdapter,
  DismissedVersionStore,
} from '@/services/updates/androidAppUpdateService';
import {
  checkUnifiedAndroidUpdate,
  downloadAndApplyAndroidOta,
  evaluateAndroidOtaUpdate,
  parseAndroidOtaManifest,
  type AndroidOtaManifest,
  type NativeOtaBridge,
} from '@/services/updates/androidOtaService';

const VALID_SHA256 =
  'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

function makeOtaManifest(
  overrides: Partial<AndroidOtaManifest> = {},
): AndroidOtaManifest {
  return {
    platform: 'android',
    runtimeVersion: '3.1.0',
    otaId: 'ota-3.1.0-202612280100',
    version: '3.1.0+202612280100',
    changelog: ['优化对话流式渲染', '修复设置页样式'],
    bundleUrl:
      'https://dl.trumpcard.cn/releases/android/ota/bundles/ota-3.1.0-202612280100.bundle',
    sha256: VALID_SHA256,
    sizeBytes: 3 * 1024 * 1024,
    publishedAt: '2026-12-28T01:00:00.000Z',
    ...overrides,
  };
}

function createMemoryDismissedStore(
  initial: number | null = null,
): DismissedVersionStore {
  let val = initial;
  return {
    async getDismissedVersionCode() {
      return val;
    },
    async setDismissedVersionCode(code: number) {
      val = code;
    },
  };
}

function createRoutedFetch(routes: Record<string, { ok: boolean; status?: number; body: unknown }>) {
  return jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const match = routes[url];
    if (!match) {
      return { ok: false, status: 404, json: async () => ({}) };
    }
    return {
      ok: match.ok,
      status: match.status ?? (match.ok ? 200 : 500),
      json: async () => match.body,
    };
  }) as unknown as typeof fetch;
}

describe('androidOtaService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('parseAndroidOtaManifest rejects http:// URLs and invalid sha256', () => {
    expect(
      parseAndroidOtaManifest({
        ...makeOtaManifest(),
        bundleUrl: 'http://dl.trumpcard.cn/releases/android/ota/bundle.hbc',
      }),
    ).toBeNull();

    expect(
      parseAndroidOtaManifest({
        ...makeOtaManifest(),
        sha256: '1234',
      }),
    ).toBeNull();

    const valid = parseAndroidOtaManifest(makeOtaManifest());
    expect(valid).not.toBeNull();
    expect(valid?.runtimeVersion).toBe('3.1.0');
  });

  test('evaluateAndroidOtaUpdate enforces runtimeVersion lock and skips rolled-back otaId', () => {
    const manifest = makeOtaManifest({ runtimeVersion: '3.2.0' });
    const mismatch = evaluateAndroidOtaUpdate({
      localRuntimeVersion: '3.1.0',
      currentOtaId: null,
      rolledBackOtaId: null,
      manifest,
    });
    expect(mismatch.compatible).toBe(false);
    expect(mismatch.shouldUpdate).toBe(false);
    expect(mismatch.isNewerRuntime).toBe(true);
    expect(mismatch.reason).toBe('runtime-mismatch');

    const rolledBack = evaluateAndroidOtaUpdate({
      localRuntimeVersion: '3.1.0',
      currentOtaId: null,
      rolledBackOtaId: 'ota-3.1.0-202612280100',
      manifest: makeOtaManifest(),
    });
    expect(rolledBack.shouldUpdate).toBe(false);
    expect(rolledBack.reason).toBe('rolled-back');
  });

  test('checkUnifiedAndroidUpdate prioritizes major release over JS OTA', async () => {
    const fetchImpl = createRoutedFetch({
      'https://example.com/latest.json': {
        ok: true,
        body: {
          platform: 'android',
          version: '3.2.0',
          versionCode: 5,
          forceUpdate: true,
          changelog: ['原生依赖升级'],
          url: ANDROID_GITHUB_RELEASES_URL,
          sha256: VALID_SHA256,
        },
      },
      'https://example.com/ota/manifest.json': {
        ok: true,
        body: makeOtaManifest(),
      },
    });

    const result = await checkUnifiedAndroidUpdate({
      silent: true,
      majorManifestUrl: 'https://example.com/latest.json',
      otaManifestUrl: 'https://example.com/ota/manifest.json',
      fetchImpl,
      localInfo: { version: '3.1.0', versionCode: 4 },
      otaStatus: {
        activeOtaId: null,
        activeRuntimeVersion: null,
        pendingOtaId: null,
        rolledBackOtaId: null,
        runtimeVersion: '3.1.0',
      },
      dismissedStore: createMemoryDismissedStore(),
    });

    expect(result.kind).toBe('major-release');
    if (result.kind === 'major-release') {
      expect(result.isForced).toBe(true);
      expect(result.downloadPageUrl).toBe(ANDROID_GITHUB_RELEASES_URL);
    }
  });

  test('checkUnifiedAndroidUpdate selects JS OTA when major version is up-to-date and runtimeVersion matches', async () => {
    const fetchImpl = createRoutedFetch({
      'https://example.com/latest.json': {
        ok: true,
        body: {
          platform: 'android',
          version: '3.1.0',
          versionCode: 5,
          forceUpdate: false,
          changelog: [],
          url: ANDROID_GITHUB_RELEASES_URL,
          sha256: VALID_SHA256,
        },
      },
      'https://example.com/ota/manifest.json': {
        ok: true,
        body: makeOtaManifest(),
      },
    });

    const result = await checkUnifiedAndroidUpdate({
      silent: true,
      majorManifestUrl: 'https://example.com/latest.json',
      otaManifestUrl: 'https://example.com/ota/manifest.json',
      fetchImpl,
      localInfo: { version: '3.1.0', versionCode: 5 },
      otaStatus: {
        activeOtaId: null,
        activeRuntimeVersion: null,
        pendingOtaId: null,
        rolledBackOtaId: null,
        runtimeVersion: '3.1.0',
      },
      dismissedStore: createMemoryDismissedStore(),
    });

    expect(result.kind).toBe('ota-available');
    if (result.kind === 'ota-available') {
      expect(result.otaManifest.otaId).toBe('ota-3.1.0-202612280100');
    }
  });

  test('checkUnifiedAndroidUpdate falls back to GitHub download when OTA runtimeVersion is newer', async () => {
    const fetchImpl = createRoutedFetch({
      'https://example.com/latest.json': {
        ok: true,
        body: {
          platform: 'android',
          version: '3.1.0',
          versionCode: 5,
          forceUpdate: false,
          changelog: [],
          url: ANDROID_GITHUB_RELEASES_URL,
          sha256: VALID_SHA256,
        },
      },
      'https://example.com/ota/manifest.json': {
        ok: true,
        body: makeOtaManifest({ runtimeVersion: '3.2.0' }),
      },
    });

    const result = await checkUnifiedAndroidUpdate({
      silent: false,
      majorManifestUrl: 'https://example.com/latest.json',
      otaManifestUrl: 'https://example.com/ota/manifest.json',
      fetchImpl,
      localInfo: { version: '3.1.0', versionCode: 5 },
      otaStatus: {
        activeOtaId: null,
        activeRuntimeVersion: null,
        pendingOtaId: null,
        rolledBackOtaId: null,
        runtimeVersion: '3.1.0',
      },
      dismissedStore: createMemoryDismissedStore(),
    });

    expect(result.kind).toBe('major-release');
    if (result.kind === 'major-release') {
      expect(result.downloadPageUrl).toBe(ANDROID_GITHUB_RELEASES_URL);
    }
  });

  test('downloadAndApplyAndroidOta rejects SHA-256 mismatch and activates valid bundle', async () => {
    const deleteAsync = jest.fn<AndroidFileSystemAdapter['deleteAsync']>(async () => {});
    const fsImpl: AndroidFileSystemAdapter = {
      cacheDirectory: 'file:///cache/',
      makeDirectoryAsync: jest.fn<AndroidFileSystemAdapter['makeDirectoryAsync']>(async () => {}),
      deleteAsync,
      createDownloadResumable: (_uri, fileUri) => ({
        downloadAsync: async () => ({ uri: fileUri, status: 200 }),
      }),
    };

    const activateOtaBundle = jest.fn<NativeOtaBridge['activateOtaBundle']>(async () => true);
    const badBridge: NativeOtaBridge = {
      getAppVersionInfo: async () => ({ versionName: '3.1.0', versionCode: 5 }),
      canRequestPackageInstalls: async () => true,
      openInstallUnknownAppsSettings: async () => true,
      computeFileSha256: async () =>
        '0000000000000000000000000000000000000000000000000000000000000000',
      installApk: async () => true,
      getOtaStatus: async () => ({
        activeOtaId: null,
        activeRuntimeVersion: null,
        pendingOtaId: null,
        rolledBackOtaId: null,
        runtimeVersion: '3.1.0',
      }),
      activateOtaBundle,
      confirmOtaBootSuccess: async () => true,
      reloadApp: async () => true,
    };

    const mismatchRes = await downloadAndApplyAndroidOta({
      manifest: makeOtaManifest(),
      localRuntimeVersion: '3.1.0',
      platformOS: 'android',
      fileSystemImpl: fsImpl,
      otaBridgeImpl: badBridge,
    });
    expect(mismatchRes.status).toBe('checksum-mismatch');
    expect(activateOtaBundle).not.toHaveBeenCalled();
    expect(deleteAsync).toHaveBeenCalled();

    const goodBridge: NativeOtaBridge = {
      ...badBridge,
      computeFileSha256: async () => VALID_SHA256,
    };
    const okRes = await downloadAndApplyAndroidOta({
      manifest: makeOtaManifest(),
      localRuntimeVersion: '3.1.0',
      platformOS: 'android',
      fileSystemImpl: fsImpl,
      otaBridgeImpl: goodBridge,
    });
    expect(okRes.status).toBe('ready');
    expect(activateOtaBundle).toHaveBeenCalledWith(
      'file:///cache/ota-staging/ota-3.1.0-202612280100.bundle',
      'ota-3.1.0-202612280100',
      '3.1.0',
    );
  });
});
