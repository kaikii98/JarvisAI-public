import { Linking, Platform } from 'react-native';
import { create } from 'zustand';
import { ANDROID_GITHUB_RELEASES_URL } from '@/constants/appUpdate';
import { defaultDismissedVersionStore } from '@/services/updates/androidAppUpdateService';
import {
  checkUnifiedAndroidUpdate,
  downloadAndApplyAndroidOta,
  getNativeOtaBridge,
  reloadAndroidAppForOta,
  type AndroidOtaManifest,
  type UnifiedAndroidUpdateResult,
} from '@/services/updates/androidOtaService';

export type AndroidUpdatePhase =
  | 'idle'
  | 'checking'
  | 'major-available'
  | 'ota-available'
  | 'ota-downloading'
  | 'ota-ready'
  | 'error';

export interface MajorReleaseInfo {
  version: string;
  versionCode?: number;
  changelog: string[];
  downloadPageUrl: string;
  sizeBytes?: number;
  isForced: boolean;
}

interface AndroidUpdateState {
  phase: AndroidUpdatePhase;
  modalVisible: boolean;
  hasAvailableUpdate: boolean;
  isForced: boolean;
  majorRelease: MajorReleaseInfo | null;
  otaManifest: AndroidOtaManifest | null;
  activeOtaId: string | null;
  localRuntimeVersion: string | null;
  downloadProgress: number;
  errorMessage: string | null;
  hasCheckedOnLaunch: boolean;

  refreshLocalOtaStatus: () => Promise<void>;
  checkSilently: () => Promise<void>;
  checkManually: () => Promise<UnifiedAndroidUpdateResult | null>;
  applyOtaUpdate: () => Promise<void>;
  restartForOta: () => Promise<void>;
  openMajorDownloadPage: () => Promise<void>;
  dismissModal: () => Promise<void>;
  reset: () => void;
}

export const useAndroidUpdateStore = create<AndroidUpdateState>((set, get) => ({
  phase: 'idle',
  modalVisible: false,
  hasAvailableUpdate: false,
  isForced: false,
  majorRelease: null,
  otaManifest: null,
  activeOtaId: null,
  localRuntimeVersion: null,
  downloadProgress: 0,
  errorMessage: null,
  hasCheckedOnLaunch: false,

  refreshLocalOtaStatus: async () => {
    if (Platform.OS !== 'android') {
      return;
    }
    const bridge = getNativeOtaBridge();
    if (!bridge) {
      return;
    }
    const status = await bridge.getOtaStatus().catch(() => null);
    if (status) {
      set({
        activeOtaId: status.activeOtaId,
        localRuntimeVersion: status.runtimeVersion || null,
      });
    }
  },

  checkSilently: async () => {
    if (Platform.OS !== 'android' || get().hasCheckedOnLaunch) {
      return;
    }
    set({ hasCheckedOnLaunch: true });
    await get().refreshLocalOtaStatus();
    const res = await checkUnifiedAndroidUpdate({ silent: true });

    if (res.kind === 'major-release') {
      set({
        phase: 'major-available',
        hasAvailableUpdate: true,
        isForced: res.isForced,
        majorRelease: {
          version: res.version,
          versionCode: res.versionCode,
          changelog: res.changelog,
          downloadPageUrl: res.downloadPageUrl,
          sizeBytes: res.sizeBytes,
          isForced: res.isForced,
        },
        otaManifest: null,
        modalVisible: res.shouldPrompt,
        errorMessage: null,
      });
      return;
    }

    if (res.kind === 'ota-available') {
      set({
        phase: 'ota-available',
        hasAvailableUpdate: true,
        isForced: false,
        majorRelease: null,
        otaManifest: res.otaManifest,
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
    await get().refreshLocalOtaStatus();
    const res = await checkUnifiedAndroidUpdate({ silent: false });

    if (res.kind === 'major-release') {
      set({
        phase: 'major-available',
        hasAvailableUpdate: true,
        isForced: res.isForced,
        majorRelease: {
          version: res.version,
          versionCode: res.versionCode,
          changelog: res.changelog,
          downloadPageUrl: res.downloadPageUrl,
          sizeBytes: res.sizeBytes,
          isForced: res.isForced,
        },
        otaManifest: null,
        modalVisible: true,
        errorMessage: null,
      });
    } else if (res.kind === 'ota-available') {
      set({
        phase: 'ota-available',
        hasAvailableUpdate: true,
        isForced: false,
        majorRelease: null,
        otaManifest: res.otaManifest,
        modalVisible: true,
        errorMessage: null,
      });
    } else if (res.kind === 'up-to-date') {
      set({
        phase: 'idle',
        hasAvailableUpdate: false,
        isForced: false,
        majorRelease: null,
        otaManifest: null,
        activeOtaId: res.activeOtaId,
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

  applyOtaUpdate: async () => {
    const { otaManifest, localRuntimeVersion } = get();
    if (!otaManifest) {
      return;
    }
    set({
      phase: 'ota-downloading',
      downloadProgress: 0,
      errorMessage: null,
    });

    const result = await downloadAndApplyAndroidOta({
      manifest: otaManifest,
      localRuntimeVersion: localRuntimeVersion ?? otaManifest.runtimeVersion,
      onProgress: (pct) => set({ downloadProgress: pct }),
    });

    if (result.status === 'ready') {
      set({
        phase: 'ota-ready',
        activeOtaId: otaManifest.otaId,
        errorMessage: null,
      });
      return;
    }

    set({
      phase: 'error',
      errorMessage: result.message,
    });
  },

  restartForOta: async () => {
    await reloadAndroidAppForOta().catch(() => {});
  },

  openMajorDownloadPage: async () => {
    const url =
      get().majorRelease?.downloadPageUrl ?? ANDROID_GITHUB_RELEASES_URL;
    await Linking.openURL(url).catch(() => {});
  },

  dismissModal: async () => {
    const { isForced, majorRelease } = get();
    if (isForced) {
      return;
    }
    if (majorRelease?.versionCode) {
      await defaultDismissedVersionStore.setDismissedVersionCode(
        majorRelease.versionCode,
      );
    }
    set({ modalVisible: false, errorMessage: null });
  },

  reset: () =>
    set({
      phase: 'idle',
      modalVisible: false,
      hasAvailableUpdate: false,
      isForced: false,
      majorRelease: null,
      otaManifest: null,
      activeOtaId: null,
      localRuntimeVersion: null,
      downloadProgress: 0,
      errorMessage: null,
      hasCheckedOnLaunch: false,
    }),
}));
