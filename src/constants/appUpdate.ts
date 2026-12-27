/**
 * 安卓端自建整包与 JS OTA 热更新配置（集中管理域名与路径）。
 */
export const DEFAULT_ANDROID_UPDATE_BASE_URL = 'https://dl.trumpcard.cn';

export const ANDROID_UPDATE_MANIFEST_URL =
  `${DEFAULT_ANDROID_UPDATE_BASE_URL}/releases/android/latest.json`;

export const ANDROID_OTA_MANIFEST_URL =
  `${DEFAULT_ANDROID_UPDATE_BASE_URL}/releases/android/ota/manifest.json`;

export const ANDROID_GITHUB_RELEASES_URL =
  'https://github.com/marcuslong0618/JarvisAI-public/releases';

export const ANDROID_UPDATE_CHECK_TIMEOUT_MS = 8000;

/**
 * Mini-Linux 插件 APK 同域名直链预留槽位。
 * 实际启用前请勿修改 sandboxBridge.ts 中的 MINI_LINUX_DIRECT_APK_URL 空值默认行为。
 */
export const MINI_LINUX_PLUGIN_RESERVED_URL =
  `${DEFAULT_ANDROID_UPDATE_BASE_URL}/releases/plugins/jarvis-minilinux-plugin-v0.1.0-arm64-v8a.apk`;
