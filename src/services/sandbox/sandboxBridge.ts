import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

export interface SandboxRuntimeStatus {
  available: boolean;
  version: string | null;
}

export interface SandboxEnvConfig {
  schemaVersion?: number;
  workspacePath?: string;
  runtimes?: {
    python3?: SandboxRuntimeStatus;
    node?: SandboxRuntimeStatus;
    git?: SandboxRuntimeStatus;
  };
}

export interface SandboxStatus {
  supported: boolean;
  platform: string;
  primaryAbi: string;
  supportedAbis: readonly string[];
  isEmulatorAbi: boolean;
  pluginPackage: string;
  pluginInstalled: boolean;
  pluginBound?: boolean;
  rootfsReady?: boolean;
  pluginVersion: string | null;
  workspacePath: string;
  envConfig: SandboxEnvConfig;
  foregroundServiceRunning: boolean;
}

export interface PluginStatus {
  installed: boolean;
  bound: boolean;
  rootfsReady: boolean;
  pythonVersion: string | null;
  nodeVersion: string | null;
  gitVersion: string | null;
  pluginVersion?: string | null;
  abi?: string;
  nativeBinariesReady?: boolean;
}

export interface BootstrapResult {
  ok: boolean;
  exitCode: number;
  errorMessage: string | null;
}

export interface JarvisSandboxEvent {
  type: 'stdout' | 'stderr' | 'complete';
  requestId: string;
  stream?: 'stdout' | 'stderr';
  chunk?: string;
  exitCode?: number;
  errorMessage?: string | null;
}

export interface SandboxFileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
}

export interface SandboxWriteResult {
  ok: boolean;
  path: string;
  bytes: number;
}

export interface SandboxExecResult {
  status:
    | 'plugin_not_installed'
    | 'plugin_bridge_ready'
    | 'ok'
    | 'error'
    | 'unsupported_platform';
  exitCode: number;
  stdout: string;
  stderr: string;
  pluginPackage: string;
  primaryAbi: string;
  cwd: string;
  requestId?: string;
  workspaceName?: string;
}

interface NativeJarvisSandboxSpec {
  getSandboxStatus(): Promise<{
    primaryAbi: string;
    supportedAbis: string[];
    isEmulatorAbi: boolean;
    pluginPackage: string;
    pluginInstalled: boolean;
    pluginBound?: boolean;
    rootfsReady?: boolean;
    pluginVersion: string | null;
    workspacePath: string;
    envConfig: SandboxEnvConfig;
    foregroundServiceRunning: boolean;
  }>;
  getPluginStatus(): Promise<PluginStatus>;
  bootstrapRuntime(): Promise<BootstrapResult>;
  execCommand(command: string, workspaceName: string): Promise<SandboxExecResult>;
  cancelCommand(): Promise<boolean>;
  listWorkspaceFiles(relPath: string): Promise<SandboxFileEntry[]>;
  readWorkspaceFile(relPath: string): Promise<string>;
  writeWorkspaceFile(relPath: string, content: string): Promise<SandboxWriteResult>;
  execInPlugin(command: string, cwd: string | null): Promise<SandboxExecResult>;
  startAgentForegroundService(taskTitle: string | null): Promise<boolean>;
  stopAgentForegroundService(): Promise<boolean>;
}

export const MINI_LINUX_PLUGIN_PACKAGE = 'cn.trumpcard.jarvis.minilinux';
export const MINI_LINUX_RELEASES_URL =
  'https://github.com/marcuslong0618/jarvis-minilinux-plugin/releases';
/** 可选直链（预留后续指向 https://dl.trumpcard.cn/releases/plugins/jarvis-minilinux-plugin-v0.1.0-arm64-v8a.apk），留空时自动回退到 MINI_LINUX_RELEASES_URL。 */
export const MINI_LINUX_DIRECT_APK_URL = '';

export function getMiniLinuxDownloadUrl(): string {
  const direct = MINI_LINUX_DIRECT_APK_URL.trim();
  return direct.length > 0 ? direct : MINI_LINUX_RELEASES_URL;
}

function getNativeModule(): NativeJarvisSandboxSpec | null {
  if (Platform.OS !== 'android') {
    return null;
  }
  const mod = NativeModules.JarvisSandbox as NativeJarvisSandboxSpec | undefined;
  return mod ?? null;
}

function createUnsupportedStatus(): SandboxStatus {
  return {
    supported: false,
    platform: Platform.OS,
    primaryAbi: Platform.OS === 'android' ? 'unavailable' : Platform.OS,
    supportedAbis: [],
    isEmulatorAbi: false,
    pluginPackage: MINI_LINUX_PLUGIN_PACKAGE,
    pluginInstalled: false,
    pluginBound: false,
    rootfsReady: false,
    pluginVersion: null,
    workspacePath: '/workspace (仅 Android 原生工程可用)',
    envConfig: {
      schemaVersion: 1,
      runtimes: {
        python3: { available: false, version: null },
        node: { available: false, version: null },
        git: { available: false, version: null },
      },
    },
    foregroundServiceRunning: false,
  };
}

export async function getSandboxStatus(): Promise<SandboxStatus> {
  const mod = getNativeModule();
  if (!mod) {
    return createUnsupportedStatus();
  }
  const raw = await mod.getSandboxStatus();
  return {
    supported: true,
    platform: 'android',
    primaryAbi: raw.primaryAbi,
    supportedAbis: raw.supportedAbis ?? [],
    isEmulatorAbi: Boolean(raw.isEmulatorAbi),
    pluginPackage: raw.pluginPackage || MINI_LINUX_PLUGIN_PACKAGE,
    pluginInstalled: Boolean(raw.pluginInstalled),
    pluginBound: Boolean(raw.pluginBound),
    rootfsReady: Boolean(raw.rootfsReady),
    pluginVersion: raw.pluginVersion ?? null,
    workspacePath: raw.workspacePath,
    envConfig: raw.envConfig ?? {},
    foregroundServiceRunning: Boolean(raw.foregroundServiceRunning),
  };
}

export async function getPluginStatus(): Promise<PluginStatus> {
  const mod = getNativeModule();
  if (!mod || typeof mod.getPluginStatus !== 'function') {
    return {
      installed: false,
      bound: false,
      rootfsReady: false,
      pythonVersion: null,
      nodeVersion: null,
      gitVersion: null,
    };
  }
  return mod.getPluginStatus();
}

export async function bootstrapRuntime(): Promise<BootstrapResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.bootstrapRuntime !== 'function') {
    throw new Error('当前平台不支持 Android 原生 Mini-Linux 插件初始化。');
  }
  return mod.bootstrapRuntime();
}

export async function execCommand(
  command: string,
  workspaceName = 'default',
): Promise<SandboxExecResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.execCommand !== 'function') {
    return {
      status: 'unsupported_platform',
      exitCode: -1,
      stdout: '',
      stderr: '当前运行环境不支持 Android 原生沙盒插件调用。',
      pluginPackage: MINI_LINUX_PLUGIN_PACKAGE,
      primaryAbi: Platform.OS,
      cwd: workspaceName,
    };
  }
  return mod.execCommand(command, workspaceName);
}

export async function cancelCommand(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod || typeof mod.cancelCommand !== 'function') {
    return false;
  }
  return mod.cancelCommand();
}

export function subscribeSandboxEvents(
  onEvent: (event: JarvisSandboxEvent) => void,
): () => void {
  const mod = getNativeModule();
  if (!mod) {
    return () => undefined;
  }
  const emitter = new NativeEventEmitter(NativeModules.JarvisSandbox);
  const sub = emitter.addListener('JarvisSandboxEvent', (raw) => {
    onEvent(raw as JarvisSandboxEvent);
  });
  return () => sub.remove();
}

export async function listWorkspaceFiles(relPath = ''): Promise<SandboxFileEntry[]> {
  const mod = getNativeModule();
  if (!mod) {
    return [];
  }
  return mod.listWorkspaceFiles(relPath);
}

export async function readWorkspaceFile(relPath: string): Promise<string> {
  const mod = getNativeModule();
  if (!mod) {
    throw new Error('当前平台不支持 Android 原生沙盒工作区。');
  }
  return mod.readWorkspaceFile(relPath);
}

export async function writeWorkspaceFile(
  relPath: string,
  content: string,
): Promise<SandboxWriteResult> {
  const mod = getNativeModule();
  if (!mod) {
    throw new Error('当前平台不支持 Android 原生沙盒工作区。');
  }
  return mod.writeWorkspaceFile(relPath, content);
}

export async function execInPlugin(
  command: string,
  cwd: string | null = '',
): Promise<SandboxExecResult> {
  const mod = getNativeModule();
  if (!mod) {
    return {
      status: 'unsupported_platform',
      exitCode: -1,
      stdout: '',
      stderr: '当前运行环境不支持 Android 原生沙盒插件调用。',
      pluginPackage: MINI_LINUX_PLUGIN_PACKAGE,
      primaryAbi: Platform.OS,
      cwd: cwd ?? '',
    };
  }
  return mod.execInPlugin(command, cwd);
}

export async function startAgentForegroundService(taskTitle?: string): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod) {
    return false;
  }
  return mod.startAgentForegroundService(taskTitle ?? null);
}

export async function stopAgentForegroundService(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod) {
    return false;
  }
  return mod.stopAgentForegroundService();
}

export function subscribeAgentStopped(onStopped: () => void): () => void {
  const mod = getNativeModule();
  if (!mod) {
    return () => undefined;
  }
  const emitter = new NativeEventEmitter(NativeModules.JarvisSandbox);
  const sub = emitter.addListener('JarvisSandboxAgentStopped', onStopped);
  return () => sub.remove();
}
