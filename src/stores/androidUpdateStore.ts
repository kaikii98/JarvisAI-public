import { Linking, Platform } from 'react-native';
import { create } from 'zustand';
import {
  checkAndroidAppUpdate,
  defaultDismissedVersionStore,
  downloadAndInstallAndroidUpdate,
  getNativeApkInstaller,
  retryInstallDownloadedApk,
  type AndroidUpdateCheckResult,
  type AndroidUpdateManifest,
} from '@/services/updates/androidAppUpdateService';

export type AndroidUpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'permission-required'
  | 'error';

interface AndroidUpdateState {
  phase: AndroidUpdatePhase;
  modalVisible: boolean;
  hasAvailableUpdate: boolean;
  isForced: boolean;
  manifest: AndroidUpdateManifest | null;
  downloadProgress: number;
  downloadedApkPath: string | null;
  errorMessage: string | null;
  hasCheckedOnLaunch: boolean;

  checkSilently: () => Promise<void>;
  checkManually: () => Promise<AndroidUpdateCheckResult | null>;
  startDownloadAndInstall: () => Promise<void>;
  openUnknownSourcesSettings: () => Promise<void>;
  retryInstallAfterPermission: () => Promise<void>;
  openBrowserFallback: () => Promise<void>;
  dismissModal: () => Promise<void>;
  closeModalOnly: () => void;
  reset: () => void;
}

export const useAndroidUpdateStore = create<AndroidUpdateState>((set, get) => ({
  phase: 'idle',
  modalVisible: false,
  hasAvailableUpdate: false,
  isForced: false,
  manifest: null,
  downloadProgress: 0,
  downloadedApkPath: null,
  errorMessage: null,
  hasCheckedOnLaunch: false,

  checkSilently: async () => {
    if (Platform.OS !== 'android' || get().hasCheckedOnLaunch) {
      return;
    }
    set({ hasCheckedOnLaunch: true });
    const res = await checkAndroidAppUpdate({ silent: true });
    if (res.status === 'update-available' && res.manifest) {
      set({
        hasAvailableUpdate: true,
        isForced: res.isForced,
        manifest: res.manifest,
        phase: 'available',
        modalVisible: res.shouldPrompt,
        errorMessage: null,
      });
    }
  },

  checkManually: async () => {
    if (Platform.OS !== 'android') {
      return null;
    }
    set({ phase: 'checking', errorMessage: null });
    const res = await checkAndroidAppUpdate({ silent: false });
    if (res.status === 'update-available' && res.manifest) {
      set({
        phase: 'available',
        hasAvailableUpdate: true,
        isForced: res.isForced,
        manifest: res.manifest,
        modalVisible: true,
        errorMessage: null,
      });
    } else if (res.status === 'up-to-date') {
      set({
        phase: 'idle',
        hasAvailableUpdate: false,
        isForced: false,
        manifest: null,
        errorMessage: null,
      });
    } else {
      set({
        phase: 'idle',
        errorMessage: res.message || '检查失败，请稍后重试',
      });
    }
    return res;
  },

  startDownloadAndInstall: async () => {
    const { manifest } = get();
    if (!manifest) {
      return;
    }
    set({
      phase: 'downloading',
      downloadProgress: 0,
      errorMessage: null,
      downloadedApkPath: null,
    });
    const result = await downloadAndInstallAndroidUpdate({
      manifest,
      onProgress: (pct) => set({ downloadProgress: pct }),
    });

    if (result.status === 'installing') {
      set({
        phase: 'available',
        downloadedApkPath: result.apkPath ?? null,
        errorMessage: null,
      });
      return;
    }
    if (result.status === 'permission-required') {
      set({
        phase: 'permission-required',
        downloadedApkPath: result.apkPath ?? null,
        errorMessage: result.message,
      });
      return;
    }
    set({
      phase: 'error',
      errorMessage: result.message,
    });
  },

  openUnknownSourcesSettings: async () => {
    const installer = getNativeApkInstaller();
    if (installer) {
      await installer.openInstallUnknownAppsSettings().catch(() => {});
    }
  },

  retryInstallAfterPermission: async () => {
    const { downloadedApkPath, manifest } = get();
    if (!downloadedApkPath || !manifest) {
      return;
    }
    const result = await retryInstallDownloadedApk({
      apkPath: downloadedApkPath,
      expectedSha256: manifest.sha256,
    });
    if (result.status === 'installing') {
      set({ phase: 'available', errorMessage: null });
      return;
    }
    if (result.status === 'permission-required') {
      set({ phase: 'permission-required', errorMessage: result.message });
      return;
    }
    set({ phase: 'error', errorMessage: result.message });
  },

  openBrowserFallback: async () => {
    const url = get().manifest?.url;
    if (url) {
      await Linking.openURL(url).catch(() => {});
    }
  },

  dismissModal: async () => {
    const { isForced, manifest } = get();
    if (isForced) {
      return;
    }
    if (manifest) {
      await defaultDismissedVersionStore.setDismissedVersionCode(
        manifest.versionCode,
      );
    }
    set({ modalVisible: false, errorMessage: null });
  },

  closeModalOnly: () => {
    if (get().isForced) {
      return;
    }
    set({ modalVisible: false, errorMessage: null });
  },

  reset: () =>
    set({
      phase: 'idle',
      modalVisible: false,
      hasAvailableUpdate: false,
      isForced: false,
      manifest: null,
      downloadProgress: 0,
      downloadedApkPath: null,
      errorMessage: null,
      hasCheckedOnLaunch: false,
    }),
}));
