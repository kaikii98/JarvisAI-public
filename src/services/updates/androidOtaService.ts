import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import {
  ANDROID_GITHUB_RELEASES_URL,
  ANDROID_OTA_MANIFEST_URL,
  ANDROID_UPDATE_CHECK_TIMEOUT_MS,
  ANDROID_UPDATE_MANIFEST_URL,
} from '@/constants/appUpdate';
import {
  checkAndroidAppUpdate,
  formatUpdateCheckErrorMessage,
  getNativeApkInstaller,
  isValidHttpsUrl,
  normalizeSha256,
  resolveLocalAndroidVersionInfo,
  type AndroidFileSystemAdapter,
  type AndroidUpdateManifest,
  type DismissedVersionStore,
  type LocalAndroidVersionInfo,
  type NativeApkInstallerBridge,
} from '@/services/updates/androidAppUpdateService';
import { compareSemver } from '@/services/updates/otaUpdateService';

export interface AndroidOtaManifest {
  platform: 'android';
  runtimeVersion: string;
  otaId: string;
  version: string;
  changelog: string[];
  bundleUrl: string;
  sha256: string;
  sizeBytes?: number;
  publishedAt?: string;
}

export interface NativeOtaStatus {
  activeOtaId: string | null;
  activeRuntimeVersion: string | null;
  pendingOtaId: string | null;
  rolledBackOtaId: string | null;
  runtimeVersion: string;
}

export interface NativeOtaBridge extends NativeApkInstallerBridge {
  getOtaStatus(): Promise<NativeOtaStatus>;
  activateOtaBundle(
    filePath: string,
    otaId: string,
    runtimeVersion: string,
  ): Promise<boolean>;
  confirmOtaBootSuccess(): Promise<boolean>;
  reloadApp(): Promise<boolean>;
}

export type UnifiedAndroidUpdateResult =
  | {
      kind: 'major-release';
      silent: boolean;
      shouldPrompt: boolean;
      isForced: boolean;
      version: string;
      changelog: string[];
      downloadPageUrl: string;
      versionCode?: number;
      sizeBytes?: number;
      message: string;
    }
  | {
      kind: 'ota-available';
      silent: boolean;
      shouldPrompt: boolean;
      otaManifest: AndroidOtaManifest;
      message: string;
    }
  | {
      kind: 'up-to-date';
      silent: boolean;
      activeOtaId: string | null;
      message: string;
    }
  | {
      kind: 'error';
      silent: boolean;
      message: string;
      error?: string;
    };

export interface AndroidOtaApplyResult {
  status: 'ready' | 'checksum-mismatch' | 'runtime-mismatch' | 'unsupported' | 'error';
  otaId?: string;
  message: string;
}

export function getNativeOtaBridge(): NativeOtaBridge | null {
  const base = getNativeApkInstaller();
  if (!base) {
    return null;
  }
  const candidate = base as Partial<NativeOtaBridge>;
  if (
    typeof candidate.getOtaStatus !== 'function' ||
    typeof candidate.activateOtaBundle !== 'function' ||
    typeof candidate.confirmOtaBootSuccess !== 'function' ||
    typeof candidate.reloadApp !== 'function'
  ) {
    return null;
  }
  return candidate as NativeOtaBridge;
}

function normalizeChangelog(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }
  return [];
}

/**
 * 严格解析 JS OTA manifest.json：
 * - 必须 platform === 'android'
 * - 必须包含非空 runtimeVersion、otaId、version
 * - bundleUrl 必须为 https://
 * - sha256 必须为 64 位十六进制
 */
export function parseAndroidOtaManifest(raw: unknown): AndroidOtaManifest | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (obj.platform !== 'android') {
    return null;
  }
  if (
    typeof obj.runtimeVersion !== 'string' ||
    obj.runtimeVersion.trim().length === 0
  ) {
    return null;
  }
  if (typeof obj.otaId !== 'string' || obj.otaId.trim().length === 0) {
    return null;
  }
  if (typeof obj.version !== 'string' || obj.version.trim().length === 0) {
    return null;
  }
  if (!isValidHttpsUrl(obj.bundleUrl)) {
    return null;
  }
  const sha256 = normalizeSha256(obj.sha256);
  if (!sha256) {
    return null;
  }

  let sizeBytes: number | undefined;
  if (
    typeof obj.sizeBytes === 'number' &&
    Number.isFinite(obj.sizeBytes) &&
    obj.sizeBytes >= 0
  ) {
    sizeBytes = Math.round(obj.sizeBytes);
  }

  return {
    platform: 'android',
    runtimeVersion: obj.runtimeVersion.trim().replace(/^v/i, ''),
    otaId: obj.otaId.trim(),
    version: obj.version.trim().replace(/^v/i, ''),
    changelog: normalizeChangelog(obj.changelog),
    bundleUrl: obj.bundleUrl.trim(),
    sha256,
    sizeBytes,
    publishedAt:
      typeof obj.publishedAt === 'string' && obj.publishedAt.trim().length > 0
        ? obj.publishedAt.trim()
        : undefined,
  };
}

/**
 * 严格判定 OTA 兼容性和是否需要应用：
 * 1. runtimeVersion 必须与当前原生安装包完全一致；
 * 2. 若该 otaId 曾发生启动崩溃回滚，拒绝再次拉取；
 * 3. 若已激活该 otaId，视为最新。
 */
export function evaluateAndroidOtaUpdate(params: {
  localRuntimeVersion: string | null;
  currentOtaId: string | null;
  rolledBackOtaId: string | null;
  manifest: AndroidOtaManifest;
}): {
  compatible: boolean;
  shouldUpdate: boolean;
  isNewerRuntime: boolean;
  reason: 'runtime-mismatch' | 'rolled-back' | 'already-active' | 'update-available';
} {
  const { localRuntimeVersion, currentOtaId, rolledBackOtaId, manifest } = params;
  const normalizedLocal = (localRuntimeVersion ?? '').trim().replace(/^v/i, '');

  if (!normalizedLocal || normalizedLocal !== manifest.runtimeVersion) {
    const isNewerRuntime =
      normalizedLocal.length > 0 &&
      compareSemver(normalizedLocal, manifest.runtimeVersion) > 0;
    return {
      compatible: false,
      shouldUpdate: false,
      isNewerRuntime,
      reason: 'runtime-mismatch',
    };
  }

  if (rolledBackOtaId && rolledBackOtaId === manifest.otaId) {
    return {
      compatible: true,
      shouldUpdate: false,
      isNewerRuntime: false,
      reason: 'rolled-back',
    };
  }

  if (currentOtaId && currentOtaId === manifest.otaId) {
    return {
      compatible: true,
      shouldUpdate: false,
      isNewerRuntime: false,
      reason: 'already-active',
    };
  }

  return {
    compatible: true,
    shouldUpdate: true,
    isNewerRuntime: false,
    reason: 'update-available',
  };
}

function resolveMajorDownloadUrl(manifest?: AndroidUpdateManifest): string {
  if (manifest && isValidHttpsUrl(manifest.url)) {
    return manifest.url;
  }
  return ANDROID_GITHUB_RELEASES_URL;
}

/**
 * 统一检查入口：
 * 1. 先检查 latest.json（大版本 / 原生变更 / forceUpdate），命中则返回 major-release（引导前往 GitHub 下载）；
 * 2. 若无大版本升级，再检查 ota/manifest.json（严格锁定 runtimeVersion）；
 * 3. 若 OTA 清单的 runtimeVersion 高于当前原生版本，同样回退提示前往 GitHub 下载大版本。
 */
export async function checkUnifiedAndroidUpdate(options: {
  silent?: boolean;
  majorManifestUrl?: string;
  otaManifestUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  localInfo?: LocalAndroidVersionInfo;
  otaStatus?: NativeOtaStatus | null;
  dismissedStore?: DismissedVersionStore;
} = {}): Promise<UnifiedAndroidUpdateResult> {
  const silent = options.silent ?? false;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? ANDROID_UPDATE_CHECK_TIMEOUT_MS;
  const majorUrl = options.majorManifestUrl ?? ANDROID_UPDATE_MANIFEST_URL;
  const otaUrl = options.otaManifestUrl ?? ANDROID_OTA_MANIFEST_URL;

  const localInfo = options.localInfo ?? (await resolveLocalAndroidVersionInfo());
  const nativeOta = getNativeOtaBridge();
  const otaStatus =
    options.otaStatus !== undefined
      ? options.otaStatus
      : nativeOta
        ? await nativeOta.getOtaStatus().catch(() => null)
        : null;

  const localRuntimeVersion =
    (otaStatus?.runtimeVersion && otaStatus.runtimeVersion.trim().length > 0
      ? otaStatus.runtimeVersion
      : localInfo.version) ?? null;

  // 1. 先判大版本 / 强制更新（latest.json）
  const majorResult = await checkAndroidAppUpdate({
    silent,
    manifestUrl: majorUrl,
    timeoutMs,
    fetchImpl,
    localInfo,
    dismissedStore: options.dismissedStore,
  });

  if (majorResult.status === 'update-available' && majorResult.manifest) {
    const m = majorResult.manifest;
    return {
      kind: 'major-release',
      silent,
      shouldPrompt: majorResult.shouldPrompt,
      isForced: majorResult.isForced,
      version: m.version,
      changelog: m.changelog,
      downloadPageUrl: resolveMajorDownloadUrl(m),
      versionCode: m.versionCode,
      sizeBytes: m.sizeBytes,
      message: `发现新版本 v${m.version}（需前往下载整包安装）`,
    };
  }

  // 2. 再判兼容当前 runtimeVersion 的 JS OTA
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timeoutId = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : undefined;

  try {
    const response = await fetchImpl(otaUrl, {
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
      },
      signal: controller?.signal,
    });

    if (!response.ok) {
      if (majorResult.status === 'up-to-date') {
        return {
          kind: 'up-to-date',
          silent,
          activeOtaId: otaStatus?.activeOtaId ?? null,
          message: majorResult.message,
        };
      }
      return {
        kind: 'error',
        silent,
        message: silent ? '' : formatUpdateCheckErrorMessage({ httpStatus: response.status }),
        error: `OTA HTTP ${response.status}`,
      };
    }

    const rawOta: unknown = await response.json();
    const otaManifest = parseAndroidOtaManifest(rawOta);
    if (!otaManifest) {
      if (majorResult.status === 'up-to-date') {
        return {
          kind: 'up-to-date',
          silent,
          activeOtaId: otaStatus?.activeOtaId ?? null,
          message: majorResult.message,
        };
      }
      return {
        kind: 'error',
        silent,
        message: silent ? '' : formatUpdateCheckErrorMessage({ invalidManifest: true }),
        error: 'invalid ota manifest',
      };
    }

    const evalOta = evaluateAndroidOtaUpdate({
      localRuntimeVersion,
      currentOtaId: otaStatus?.activeOtaId ?? null,
      rolledBackOtaId: otaStatus?.rolledBackOtaId ?? null,
      manifest: otaManifest,
    });

    if (!evalOta.compatible) {
      if (evalOta.isNewerRuntime) {
        return {
          kind: 'major-release',
          silent,
          shouldPrompt: true,
          isForced: false,
          version: otaManifest.runtimeVersion,
          changelog: otaManifest.changelog,
          downloadPageUrl: ANDROID_GITHUB_RELEASES_URL,
          message: `发现新版本 v${otaManifest.runtimeVersion}（需前往 GitHub 下载安装包）`,
        };
      }
      return {
        kind: 'up-to-date',
        silent,
        activeOtaId: otaStatus?.activeOtaId ?? null,
        message: `已是最新版本（v${localRuntimeVersion ?? otaManifest.runtimeVersion}）`,
      };
    }

    if (evalOta.shouldUpdate) {
      return {
        kind: 'ota-available',
        silent,
        shouldPrompt: true,
        otaManifest,
        message: `发现热更新补丁 ${otaManifest.version}`,
      };
    }

    return {
      kind: 'up-to-date',
      silent,
      activeOtaId: otaStatus?.activeOtaId ?? null,
      message: `已是最新版本（v${localRuntimeVersion ?? otaManifest.runtimeVersion}）`,
    };
  } catch (err) {
    if (majorResult.status === 'up-to-date') {
      return {
        kind: 'up-to-date',
        silent,
        activeOtaId: otaStatus?.activeOtaId ?? null,
        message: majorResult.message,
      };
    }
    return {
      kind: 'error',
      silent,
      message: silent ? '' : formatUpdateCheckErrorMessage({ error: err }),
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

/**
 * 下载并校验 JS OTA Bundle（仅 HTTPS + SHA-256 校验 + runtimeVersion 锁定）。
 */
export async function downloadAndApplyAndroidOta(options: {
  manifest: AndroidOtaManifest;
  localRuntimeVersion: string | null;
  onProgress?: (percent: number) => void;
  platformOS?: string;
  fileSystemImpl?: AndroidFileSystemAdapter;
  otaBridgeImpl?: NativeOtaBridge | null;
}): Promise<AndroidOtaApplyResult> {
  const platformOS = options.platformOS ?? Platform.OS;
  if (platformOS !== 'android') {
    return {
      status: 'unsupported',
      message: '仅 Android 支持自建 JS OTA 热更新。',
    };
  }

  const { manifest, localRuntimeVersion, onProgress } = options;
  const normalizedLocal = (localRuntimeVersion ?? '').trim().replace(/^v/i, '');
  if (!normalizedLocal || normalizedLocal !== manifest.runtimeVersion) {
    return {
      status: 'runtime-mismatch',
      message: `原生版本不匹配（本地 ${normalizedLocal || '未知'} / 补丁要求 ${manifest.runtimeVersion}），请前往 GitHub 下载最新整包。`,
    };
  }

  if (!isValidHttpsUrl(manifest.bundleUrl)) {
    return {
      status: 'error',
      message: '热更新地址无效（仅支持 HTTPS）。',
    };
  }

  const expectedSha256 = normalizeSha256(manifest.sha256);
  if (!expectedSha256) {
    return {
      status: 'error',
      message: '热更新清单缺少有效的 SHA-256 校验值。',
    };
  }

  const otaBridge =
    options.otaBridgeImpl !== undefined
      ? options.otaBridgeImpl
      : getNativeOtaBridge();
  if (!otaBridge) {
    return {
      status: 'unsupported',
      message: '当前构建未包含原生 OTA 热更新模块。',
    };
  }

  const fsImpl: AndroidFileSystemAdapter =
    options.fileSystemImpl ?? (FileSystem as unknown as AndroidFileSystemAdapter);
  const baseCache = fsImpl.cacheDirectory;
  if (!baseCache) {
    return {
      status: 'error',
      message: '无法访问应用缓存目录。',
    };
  }

  const safeId = manifest.otaId.replace(/[^A-Za-z0-9._-]/g, '_');
  const stagingDir = `${baseCache.replace(/\/$/, '')}/ota-staging`;
  const destPath = `${stagingDir}/${safeId}.bundle`;

  try {
    await fsImpl.makeDirectoryAsync(stagingDir, { intermediates: true });
    await fsImpl.deleteAsync(destPath, { idempotent: true });

    const resumable = fsImpl.createDownloadResumable(
      manifest.bundleUrl,
      destPath,
      {},
      (progressData) => {
        const expected =
          progressData.totalBytesExpectedToWrite > 0
            ? progressData.totalBytesExpectedToWrite
            : (manifest.sizeBytes ?? 0);
        if (expected > 0 && onProgress) {
          const pct = Math.min(
            100,
            Math.max(0, Math.round((progressData.totalBytesWritten / expected) * 100)),
          );
          onProgress(pct);
        }
      },
    );

    const downloadRes = await resumable.downloadAsync();
    if (!downloadRes || downloadRes.status < 200 || downloadRes.status >= 300) {
      await fsImpl.deleteAsync(destPath, { idempotent: true });
      return {
        status: 'error',
        message: `热更新下载失败（HTTP ${downloadRes?.status ?? '未知'}）。`,
      };
    }

    onProgress?.(100);

    const actualSha256 = (await otaBridge.computeFileSha256(downloadRes.uri))
      .trim()
      .toLowerCase();
    if (actualSha256 !== expectedSha256) {
      await fsImpl.deleteAsync(downloadRes.uri, { idempotent: true });
      return {
        status: 'checksum-mismatch',
        message: '热更新包 SHA-256 校验失败，已丢弃并保留当前版本。',
      };
    }

    await otaBridge.activateOtaBundle(
      downloadRes.uri,
      manifest.otaId,
      manifest.runtimeVersion,
    );
    await fsImpl.deleteAsync(downloadRes.uri, { idempotent: true }).catch(() => {});

    return {
      status: 'ready',
      otaId: manifest.otaId,
      message: '热更新补丁已下载校验完成，重启应用即可生效。',
    };
  } catch (err) {
    await fsImpl.deleteAsync(destPath, { idempotent: true }).catch(() => {});
    return {
      status: 'error',
      message:
        err instanceof Error && err.message.trim().length > 0
          ? `热更新失败：${err.message}`
          : '热更新下载或应用失败，已保留当前版本。',
    };
  }
}

export async function confirmAndroidOtaBootSuccess(): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  const bridge = getNativeOtaBridge();
  if (bridge) {
    await bridge.confirmOtaBootSuccess().catch(() => {});
  }
}

export async function reloadAndroidAppForOta(): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  const bridge = getNativeOtaBridge();
  if (bridge) {
    await bridge.reloadApp();
  }
}
