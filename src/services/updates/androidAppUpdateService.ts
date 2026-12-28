import * as FileSystem from 'expo-file-system/legacy';
import { NativeModules, Platform } from 'react-native';
import {
  ANDROID_UPDATE_CHECK_TIMEOUT_MS,
  ANDROID_UPDATE_MANIFEST_URL,
} from '@/constants/appUpdate';
import { getAppInfo } from '@/services/appInfo';
import { getDatabase } from '@/services/database/connection';
import { compareSemver } from '@/services/updates/otaUpdateService';

const DISMISSED_VERSION_SETTING_KEY = 'app.android_update_dismissed_version_code';

export interface AndroidUpdateManifest {
  platform: 'android';
  version: string;
  versionCode: number;
  minSupportedVersionCode?: number;
  forceUpdate: boolean;
  changelog: string[];
  url: string;
  sha256: string;
  sizeBytes?: number;
  publishedAt?: string;
}

export interface LocalAndroidVersionInfo {
  version: string | null;
  versionCode: number | null;
}

export interface UpdateEvaluation {
  hasUpdate: boolean;
  isForced: boolean;
  isDismissed: boolean;
  shouldPrompt: boolean;
}

export interface AndroidUpdateCheckResult {
  status: 'update-available' | 'up-to-date' | 'error';
  silent: boolean;
  hasUpdate: boolean;
  isForced: boolean;
  shouldPrompt: boolean;
  manifest?: AndroidUpdateManifest;
  localVersion: string | null;
  localVersionCode: number | null;
  message: string;
  error?: string;
}

export interface AndroidApkInstallResult {
  status:
    | 'installing'
    | 'permission-required'
    | 'checksum-mismatch'
    | 'unsupported'
    | 'error';
  message: string;
  apkPath?: string;
}

export interface DismissedVersionStore {
  getDismissedVersionCode(): Promise<number | null>;
  setDismissedVersionCode(versionCode: number): Promise<void>;
}

export interface NativeApkInstallerBridge {
  getAppVersionInfo(): Promise<{ versionName: string; versionCode: number }>;
  canRequestPackageInstalls(): Promise<boolean>;
  openInstallUnknownAppsSettings(): Promise<boolean>;
  computeFileSha256(filePath: StringLike): Promise<string>;
  installApk(filePath: StringLike): Promise<boolean>;
}

type StringLike = string;

export interface AndroidFileSystemAdapter {
  cacheDirectory: string | null;
  makeDirectoryAsync(
    fileUri: string,
    options?: { intermediates?: boolean },
  ): Promise<void>;
  deleteAsync(
    fileUri: string,
    options?: { idempotent?: boolean },
  ): Promise<void>;
  createDownloadResumable(
    uri: string,
    fileUri: string,
    options?: Record<string, unknown>,
    callback?: (data: {
      totalBytesWritten: number;
      totalBytesExpectedToWrite: number;
    }) => void,
  ): {
    downloadAsync(): Promise<{ uri: string; status: number } | undefined>;
  };
}

let inMemoryDismissedVersionCode: number | null = null;

export const defaultDismissedVersionStore: DismissedVersionStore = {
  async getDismissedVersionCode(): Promise<number | null> {
    try {
      const db = await getDatabase();
      const row = await db.getFirstAsync<{ setting_value: string }>(
        'SELECT setting_value FROM app_settings WHERE setting_key = ?',
        [DISMISSED_VERSION_SETTING_KEY],
      );
      if (!row?.setting_value) {
        return inMemoryDismissedVersionCode;
      }
      const parsed = Number.parseInt(row.setting_value, 10);
      return Number.isInteger(parsed) && parsed > 0
        ? parsed
        : inMemoryDismissedVersionCode;
    } catch {
      return inMemoryDismissedVersionCode;
    }
  },

  async setDismissedVersionCode(versionCode: number): Promise<void> {
    inMemoryDismissedVersionCode = versionCode;
    try {
      const db = await getDatabase();
      await db.runAsync(
        `INSERT INTO app_settings (setting_key, setting_value, value_type, updated_at)
         VALUES (?, ?, 'number', ?)
         ON CONFLICT(setting_key) DO UPDATE
           SET setting_value = excluded.setting_value,
               value_type = excluded.value_type,
               updated_at = excluded.updated_at`,
        [DISMISSED_VERSION_SETTING_KEY, String(versionCode), Date.now()],
      );
    } catch {
      // 数据库尚未就绪时已保存在内存兜底，不阻塞用户操作
    }
  },
};

export function getNativeApkInstaller(): NativeApkInstallerBridge | null {
  if (Platform.OS !== 'android') {
    return null;
  }
  const mod = NativeModules.JarvisApkInstaller as
    | NativeApkInstallerBridge
    | undefined;
  return mod ?? null;
}

export function formatUpdateCheckErrorMessage(detail: {
  httpStatus?: number;
  invalidManifest?: boolean;
  error?: unknown;
}): string {
  if (typeof detail.httpStatus === 'number') {
    return `检查更新失败（HTTP ${detail.httpStatus}）`;
  }
  if (detail.invalidManifest) {
    return '检查更新失败（清单格式无效）';
  }
  const errObj = detail.error;
  const errName = errObj instanceof Error ? errObj.name : '';
  const rawMsg =
    errObj instanceof Error
      ? errObj.message
      : typeof errObj === 'string'
        ? errObj
        : '';
  const lower = `${errName} ${rawMsg}`.toLowerCase();

  if (errName === 'AbortError' || lower.includes('abort') || lower.includes('timeout')) {
    return '检查更新失败（请求超时）';
  }
  if (lower.includes('ssl') || lower.includes('tls') || lower.includes('cert') || lower.includes('trust')) {
    return '检查更新失败（TLS/证书异常）';
  }
  if (lower.includes('network') || lower.includes('failed to fetch')) {
    return '检查更新失败（网络请求失败）';
  }
  if (lower.includes('json') || lower.includes('unexpected token')) {
    return '检查更新失败（响应解析失败）';
  }
  const tag = (errName && errName !== 'Error' ? errName : rawMsg).trim().slice(0, 32);
  return tag ? `检查更新失败（${tag}）` : '检查更新失败（未知错误）';
}

export function isValidHttpsUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') {
    return false;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('https://')) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function normalizeSha256(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(trimmed) ? trimmed : null;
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
 * 严格解析并校验 latest.json 清单。
 * 任何必填字段缺失、非 https:// 下载链接或非法 sha256 均返回 null。
 */
export function parseAndroidUpdateManifest(
  raw: unknown,
): AndroidUpdateManifest | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (obj.platform !== 'android') {
    return null;
  }
  if (typeof obj.version !== 'string' || obj.version.trim().length === 0) {
    return null;
  }
  if (
    typeof obj.versionCode !== 'number' ||
    !Number.isInteger(obj.versionCode) ||
    obj.versionCode <= 0
  ) {
    return null;
  }
  if (!isValidHttpsUrl(obj.url)) {
    return null;
  }
  const sha256 = normalizeSha256(obj.sha256);
  if (!sha256) {
    return null;
  }

  let minSupportedVersionCode: number | undefined;
  if (obj.minSupportedVersionCode !== undefined && obj.minSupportedVersionCode !== null) {
    if (
      typeof obj.minSupportedVersionCode !== 'number' ||
      !Number.isInteger(obj.minSupportedVersionCode) ||
      obj.minSupportedVersionCode <= 0
    ) {
      return null;
    }
    minSupportedVersionCode = obj.minSupportedVersionCode;
  }

  let sizeBytes: number | undefined;
  if (obj.sizeBytes !== undefined && obj.sizeBytes !== null) {
    if (
      typeof obj.sizeBytes === 'number' &&
      Number.isFinite(obj.sizeBytes) &&
      obj.sizeBytes >= 0
    ) {
      sizeBytes = Math.round(obj.sizeBytes);
    }
  }

  return {
    platform: 'android',
    version: obj.version.trim().replace(/^v/i, ''),
    versionCode: obj.versionCode,
    minSupportedVersionCode,
    forceUpdate: Boolean(obj.forceUpdate),
    changelog: normalizeChangelog(obj.changelog),
    url: obj.url.trim(),
    sha256,
    sizeBytes,
    publishedAt:
      typeof obj.publishedAt === 'string' && obj.publishedAt.trim().length > 0
        ? obj.publishedAt.trim()
        : undefined,
  };
}

/**
 * 评估本地版本与远端清单的升级关系。
 * 核心以 versionCode 比较，兼容 semver 兜底，并处理强制更新与“稍后”去重。
 */
export function evaluateAndroidUpdate(params: {
  localVersion: string | null;
  localVersionCode: number | null;
  manifest: AndroidUpdateManifest;
  dismissedVersionCode: number | null;
}): UpdateEvaluation {
  const { localVersion, localVersionCode, manifest, dismissedVersionCode } =
    params;

  let hasUpdate = false;
  if (localVersionCode !== null && localVersionCode > 0) {
    if (manifest.versionCode > localVersionCode) {
      hasUpdate = true;
    } else if (
      manifest.versionCode === localVersionCode &&
      localVersion !== null &&
      compareSemver(localVersion, manifest.version) > 0
    ) {
      hasUpdate = true;
    }
  } else if (localVersion !== null) {
    hasUpdate = compareSemver(localVersion, manifest.version) > 0;
  }

  const belowMinSupported =
    manifest.minSupportedVersionCode !== undefined &&
    localVersionCode !== null &&
    localVersionCode > 0 &&
    localVersionCode < manifest.minSupportedVersionCode;

  const isForced = Boolean(manifest.forceUpdate) || belowMinSupported;

  const isDismissed =
    !isForced &&
    dismissedVersionCode !== null &&
    manifest.versionCode <= dismissedVersionCode;

  return {
    hasUpdate,
    isForced,
    isDismissed,
    shouldPrompt: hasUpdate && !isDismissed,
  };
}

export async function resolveLocalAndroidVersionInfo(
  installer: NativeApkInstallerBridge | null = getNativeApkInstaller(),
): Promise<LocalAndroidVersionInfo> {
  const appInfo = getAppInfo();
  const fallbackVersion = appInfo.version ?? appInfo.packageVersion;
  const fallbackCode =
    appInfo.buildNumber !== null
      ? Number.parseInt(appInfo.buildNumber, 10)
      : null;
  const normalizedFallbackCode =
    fallbackCode !== null && Number.isInteger(fallbackCode) && fallbackCode > 0
      ? fallbackCode
      : null;

  if (installer) {
    try {
      const nativeInfo = await installer.getAppVersionInfo();
      const nativeCode = Number(nativeInfo.versionCode);
      return {
        version:
          nativeInfo.versionName && nativeInfo.versionName.trim().length > 0
            ? nativeInfo.versionName.trim()
            : fallbackVersion,
        versionCode:
          Number.isInteger(nativeCode) && nativeCode > 0
            ? nativeCode
            : normalizedFallbackCode,
      };
    } catch {
      // 回落到 Expo 配置元数据
    }
  }

  return {
    version: fallbackVersion,
    versionCode: normalizedFallbackCode,
  };
}

export async function checkAndroidAppUpdate(options: {
  silent?: boolean;
  manifestUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  localInfo?: LocalAndroidVersionInfo;
  dismissedStore?: DismissedVersionStore;
} = {}): Promise<AndroidUpdateCheckResult> {
  const silent = options.silent ?? false;
  const manifestUrl = options.manifestUrl ?? ANDROID_UPDATE_MANIFEST_URL;
  const timeoutMs = options.timeoutMs ?? ANDROID_UPDATE_CHECK_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const dismissedStore = options.dismissedStore ?? defaultDismissedVersionStore;

  const localInfo = options.localInfo ?? (await resolveLocalAndroidVersionInfo());
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timeoutId = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : undefined;

  try {
    const response = await fetchImpl(manifestUrl, {
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
      },
      signal: controller?.signal,
    });

    if (!response.ok) {
      return {
        status: 'error',
        silent,
        hasUpdate: false,
        isForced: false,
        shouldPrompt: false,
        localVersion: localInfo.version,
        localVersionCode: localInfo.versionCode,
        message: silent ? '' : formatUpdateCheckErrorMessage({ httpStatus: response.status }),
        error: `HTTP ${response.status}`,
      };
    }

    const rawJson: unknown = await response.json();
    const manifest = parseAndroidUpdateManifest(rawJson);
    if (!manifest) {
      return {
        status: 'error',
        silent,
        hasUpdate: false,
        isForced: false,
        shouldPrompt: false,
        localVersion: localInfo.version,
        localVersionCode: localInfo.versionCode,
        message: silent ? '' : formatUpdateCheckErrorMessage({ invalidManifest: true }),
        error: 'invalid manifest',
      };
    }

    const dismissedVersionCode = await dismissedStore.getDismissedVersionCode();
    const evaluation = evaluateAndroidUpdate({
      localVersion: localInfo.version,
      localVersionCode: localInfo.versionCode,
      manifest,
      dismissedVersionCode,
    });

    if (!evaluation.hasUpdate) {
      return {
        status: 'up-to-date',
        silent,
        hasUpdate: false,
        isForced: false,
        shouldPrompt: false,
        manifest,
        localVersion: localInfo.version,
        localVersionCode: localInfo.versionCode,
        message: `已是最新版本（v${localInfo.version ?? manifest.version}）`,
      };
    }

    return {
      status: 'update-available',
      silent,
      hasUpdate: true,
      isForced: evaluation.isForced,
      shouldPrompt: silent ? evaluation.shouldPrompt : true,
      manifest,
      localVersion: localInfo.version,
      localVersionCode: localInfo.versionCode,
      message: `发现新版本 v${manifest.version}`,
    };
  } catch (err) {
    return {
      status: 'error',
      silent,
      hasUpdate: false,
      isForced: false,
      shouldPrompt: false,
      localVersion: localInfo.version,
      localVersionCode: localInfo.versionCode,
      message: silent ? '' : formatUpdateCheckErrorMessage({ error: err }),
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

export async function downloadAndInstallAndroidUpdate(options: {
  manifest: AndroidUpdateManifest;
  onProgress?: (percent: number) => void;
  platformOS?: string;
  fileSystemImpl?: AndroidFileSystemAdapter;
  installerImpl?: NativeApkInstallerBridge | null;
}): Promise<AndroidApkInstallResult> {
  const platformOS = options.platformOS ?? Platform.OS;
  if (platformOS !== 'android') {
    return {
      status: 'unsupported',
      message: '当前平台不支持应用内安装 APK，请前往下载页获取安装包。',
    };
  }

  const { manifest, onProgress } = options;
  if (!isValidHttpsUrl(manifest.url)) {
    return {
      status: 'error',
      message: '更新包下载地址无效（仅支持 HTTPS 链接）。',
    };
  }
  const expectedSha256 = normalizeSha256(manifest.sha256);
  if (!expectedSha256) {
    return {
      status: 'error',
      message: '更新清单缺少有效的 SHA-256 校验值。',
    };
  }

  const installer =
    options.installerImpl !== undefined
      ? options.installerImpl
      : getNativeApkInstaller();
  if (!installer) {
    return {
      status: 'unsupported',
      message: '当前构建未包含原生 APK 安装模块，请通过浏览器下载安装包。',
    };
  }

  const fsImpl: AndroidFileSystemAdapter =
    options.fileSystemImpl ?? (FileSystem as unknown as AndroidFileSystemAdapter);
  const baseCache = fsImpl.cacheDirectory;
  if (!baseCache) {
    return {
      status: 'error',
      message: '无法访问应用缓存目录，请检查存储空间后重试。',
    };
  }

  const updatesDir = `${baseCache.replace(/\/$/, '')}/updates`;
  const destPath = `${updatesDir}/JarvisAI-${manifest.versionCode}.apk`;

  try {
    await fsImpl.makeDirectoryAsync(updatesDir, { intermediates: true });
    await fsImpl.deleteAsync(destPath, { idempotent: true });

    const resumable = fsImpl.createDownloadResumable(
      manifest.url,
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
        message: `安装包下载失败（HTTP ${downloadRes?.status ?? '未知'}），请稍后重试。`,
      };
    }

    onProgress?.(100);

    const actualSha256 = (await installer.computeFileSha256(downloadRes.uri))
      .trim()
      .toLowerCase();
    if (actualSha256 !== expectedSha256) {
      await fsImpl.deleteAsync(downloadRes.uri, { idempotent: true });
      return {
        status: 'checksum-mismatch',
        message: '安装包校验失败（SHA-256 不一致），已删除临时文件，请稍后重试。',
      };
    }

    const canInstall = await installer.canRequestPackageInstalls();
    if (!canInstall) {
      return {
        status: 'permission-required',
        apkPath: downloadRes.uri,
        message:
          '请先开启「允许安装未知应用」权限，授权后返回点击继续安装。',
      };
    }

    await installer.installApk(downloadRes.uri);
    return {
      status: 'installing',
      apkPath: downloadRes.uri,
      message: '已调起系统安装器，请按系统提示完成更新。',
    };
  } catch (err) {
    await fsImpl.deleteAsync(destPath, { idempotent: true }).catch(() => {});
    return {
      status: 'error',
      message:
        err instanceof Error && err.message.trim().length > 0
          ? `更新失败：${err.message}`
          : '下载或安装失败，请稍后重试。',
    };
  }
}

export async function retryInstallDownloadedApk(options: {
  apkPath: string;
  expectedSha256: string;
  installerImpl?: NativeApkInstallerBridge | null;
}): Promise<AndroidApkInstallResult> {
  const installer =
    options.installerImpl !== undefined
      ? options.installerImpl
      : getNativeApkInstaller();
  if (!installer) {
    return {
      status: 'unsupported',
      message: '当前环境不支持原生安装，请使用浏览器下载安装包。',
    };
  }
  const expected = normalizeSha256(options.expectedSha256);
  if (!expected) {
    return {
      status: 'error',
      message: '缺少有效的 SHA-256 校验值。',
    };
  }

  try {
    const actual = (await installer.computeFileSha256(options.apkPath))
      .trim()
      .toLowerCase();
    if (actual !== expected) {
      return {
        status: 'checksum-mismatch',
        message: '安装包校验失败，请重新下载。',
      };
    }
    const canInstall = await installer.canRequestPackageInstalls();
    if (!canInstall) {
      return {
        status: 'permission-required',
        apkPath: options.apkPath,
        message: '尚未授予「允许安装未知应用」权限，请在系统设置中开启。',
      };
    }
    await installer.installApk(options.apkPath);
    return {
      status: 'installing',
      apkPath: options.apkPath,
      message: '已调起系统安装器。',
    };
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : '调起安装器失败。',
    };
  }
}

export function formatApkSize(sizeBytes?: number): string | null {
  if (typeof sizeBytes !== 'number' || !Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return null;
  }
  const mb = sizeBytes / (1024 * 1024);
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  const kb = sizeBytes / 1024;
  return `${Math.max(1, Math.round(kb))} KB`;
}
