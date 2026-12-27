import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Button, GroupedSection, Row, Screen } from '@/components/ui';
import { radii, spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import {
  bootstrapRuntime,
  cancelCommand,
  execCommand,
  getPluginStatus,
  MINI_LINUX_RELEASES_URL,
  type PluginStatus,
  subscribeSandboxEvents,
} from '@/services/sandbox/sandboxBridge';
import { useSandboxStore } from '@/stores/sandboxStore';

const QUICK_COMMANDS = ['python3 -V', 'node -v', 'git --version', 'ls -la'] as const;
const TERMINAL_FONT = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

function formatRuntimeValue(
  runtime: { available: boolean; version: string | null } | undefined,
  pluginVer?: string | null,
): string {
  if (pluginVer) {
    return pluginVer;
  }
  if (!runtime || !runtime.available) {
    return '未就绪（需插件）';
  }
  return runtime.version ? `v${runtime.version}` : '已就绪';
}

function formatArchLabel(abi: string, isEmulatorAbi: boolean): string {
  if (abi === 'x86_64' || isEmulatorAbi) {
    return `${abi}（模拟器）`;
  }
  if (abi === 'arm64-v8a') {
    return `${abi}（真机）`;
  }
  return abi;
}

export function LinuxSandboxScreen() {
  const theme = useColorTheme();
  const status = useSandboxStore((s) => s.status);
  const currentRelPath = useSandboxStore((s) => s.currentRelPath);
  const files = useSandboxStore((s) => s.files);
  const selectedFilePath = useSandboxStore((s) => s.selectedFilePath);
  const selectedFileContent = useSandboxStore((s) => s.selectedFileContent);
  const loading = useSandboxStore((s) => s.loading);
  const error = useSandboxStore((s) => s.error);
  const refreshStatus = useSandboxStore((s) => s.refreshStatus);
  const loadFiles = useSandboxStore((s) => s.loadFiles);
  const openFile = useSandboxStore((s) => s.openFile);
  const saveFile = useSandboxStore((s) => s.saveFile);
  const startForegroundTask = useSandboxStore((s) => s.startForegroundTask);
  const stopForegroundTask = useSandboxStore((s) => s.stopForegroundTask);
  const clearSelectedFile = useSandboxStore((s) => s.clearSelectedFile);

  const [pluginStatus, setPluginStatus] = useState<PluginStatus | null>(null);
  const [terminalLog, setTerminalLog] = useState<string>('');
  const [commandInput, setCommandInput] = useState<string>('python3 -V && node -v && git --version');
  const [bootstrapping, setBootstrapping] = useState<boolean>(false);
  const [runningCmd, setRunningCmd] = useState<boolean>(false);
  const [newFileModalVisible, setNewFileModalVisible] = useState(false);
  const [newFileName, setNewFileName] = useState('hello.py');
  const [newFileContent, setNewFileContent] = useState('print("Hello from JarvisAI /workspace")\n');

  const logScrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const appendLog = useCallback((chunk: string) => {
    if (!isMountedRef.current) return;
    setTerminalLog((prev) => {
      const next = prev + chunk;
      return next.length > 64_000 ? next.slice(next.length - 64_000) : next;
    });
  }, []);

  const refreshAll = useCallback(async (relPath = currentRelPath) => {
    const [nextStatus, pStatus] = await Promise.all([
      refreshStatus(),
      getPluginStatus().catch(() => null),
      loadFiles(relPath),
    ]);
    if (!isMountedRef.current) return;
    if (nextStatus.supported && nextStatus.platform === 'android') {
      setPluginStatus(pStatus);
    } else {
      setPluginStatus(null);
    }
  }, [currentRelPath, loadFiles, refreshStatus]);

  useEffect(() => {
    void refreshAll('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeSandboxEvents((event) => {
      if (event.type === 'stdout' || event.type === 'stderr') {
        if (event.chunk) {
          appendLog(event.chunk);
        }
      } else if (event.type === 'complete') {
        const suffix =
          event.exitCode === 0
            ? '\n[exit 0]\n'
            : `\n[exit ${event.exitCode ?? -1}]${event.errorMessage ? ` ${event.errorMessage}` : ''}\n`;
        appendLog(suffix);
      }
    });
    return unsubscribe;
  }, [appendLog]);

  const handleRefresh = () => {
    void refreshAll();
  };

  const handleOpenReleases = async () => {
    try {
      await Linking.openURL(MINI_LINUX_RELEASES_URL);
    } catch (err) {
      Alert.alert(
        '无法打开链接',
        err instanceof Error ? err.message : MINI_LINUX_RELEASES_URL,
      );
    }
  };

  const handleBootstrap = async () => {
    if (bootstrapping || runningCmd) return;
    setBootstrapping(true);
    appendLog('\n$ bootstrapRuntime (Alpine 3.21 + Python / Node / Git)\n');
    try {
      const res = await bootstrapRuntime();
      if (!res.ok) {
        Alert.alert('初始化失败', res.errorMessage ?? `退出码 ${res.exitCode}`);
      }
      await refreshAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '初始化失败';
      appendLog(`[error] ${msg}\n`);
      Alert.alert('初始化失败', msg);
    } finally {
      setBootstrapping(false);
    }
  };

  const handleRunCommand = async (rawCmd?: string) => {
    const cmd = (rawCmd ?? commandInput).trim();
    if (!cmd || runningCmd || bootstrapping) return;
    setRunningCmd(true);
    appendLog(`\n$ ${cmd}\n`);
    try {
      const res = await execCommand(cmd, 'default');
      if (res.status !== 'ok' && res.stderr && !terminalLog.endsWith(res.stderr)) {
        // Fallback output if event stream missed final error
        if (res.exitCode !== 0 && res.stderr) {
          appendLog(`${res.stderr}\n`);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '命令执行失败';
      appendLog(`[error] ${msg}\n`);
    } finally {
      setRunningCmd(false);
    }
  };

  const handleCancelCommand = async () => {
    try {
      await cancelCommand();
      appendLog('\n[cancelled]\n');
    } catch {
      // Ignore cancel errors
    }
  };

  const handleGoParent = () => {
    if (!currentRelPath) return;
    const parts = currentRelPath.split('/').filter(Boolean);
    parts.pop();
    void loadFiles(parts.join('/'));
  };

  const handleCreateSampleFile = async () => {
    const trimmed = newFileName.trim();
    if (!trimmed) {
      Alert.alert('文件名不能为空', '请输入相对文件名，例如 hello.py');
      return;
    }
    const targetPath = currentRelPath ? `${currentRelPath}/${trimmed}` : trimmed;
    try {
      await saveFile(targetPath, newFileContent);
      setNewFileModalVisible(false);
    } catch (err) {
      Alert.alert('写入失败', err instanceof Error ? err.message : '未知错误');
    }
  };

  const runtimes = status?.envConfig?.runtimes;
  const isAndroidSupported = status ? status.supported && status.platform === 'android' : false;
  const pluginInstalled = Boolean(pluginStatus?.installed ?? status?.pluginInstalled);
  const pluginBound = Boolean(pluginStatus?.bound ?? status?.pluginBound);
  const isRootfsReady = Boolean(pluginStatus?.rootfsReady ?? status?.rootfsReady);
  const nonAndroidPlatformLabel =
    status?.platform === 'ios'
      ? 'iOS（仅 Android 支持本地沙盒）'
      : `${status?.platform ?? '未知'}（仅 Android 支持本地沙盒）`;

  return (
    <Screen onBack={() => router.back()} scroll title="Linux 沙盒">
      <GroupedSection title="设备与架构">
        <Row
          icon={{ name: 'cpu', tone: 'blue' }}
          title={status && !isAndroidSupported ? '当前平台' : '设备主 ABI'}
          value={
            status
              ? isAndroidSupported
                ? formatArchLabel(status.primaryAbi, status.isEmulatorAbi)
                : nonAndroidPlatformLabel
              : '检测中…'
          }
        />
        <Row
          icon={{ name: 'terminal', tone: 'purple' }}
          title="沙盒引擎状态"
          value={
            status
              ? isAndroidSupported
                ? pluginInstalled
                  ? isRootfsReady
                    ? `READY${pluginStatus?.pluginVersion ?? status.pluginVersion ? ` · v${pluginStatus?.pluginVersion ?? status.pluginVersion}` : ''}`
                    : pluginBound
                      ? '已连接插件（待初始化 rootfs）'
                      : '已安装插件（连接中）'
                  : '仅工作区就绪（插件未安装）'
                : '仅 Android 支持'
              : '检测中…'
          }
        />
        <Row
          icon={{ name: 'bolt.fill', tone: 'green' }}
          onPress={
            isAndroidSupported
              ? () => {
                  if (status?.foregroundServiceRunning) {
                    void stopForegroundTask();
                  } else {
                    void startForegroundTask('JarvisAI 随身编程沙盒运行中');
                  }
                }
              : undefined
          }
          title="后台常驻执行服务"
          value={
            status
              ? isAndroidSupported
                ? status.foregroundServiceRunning
                  ? '运行中（点击停止）'
                  : '未启动（点击测试）'
                : '仅 Android 支持'
              : '检测中…'
          }
        />
      </GroupedSection>

      {status && !isAndroidSupported ? (
        <View
          style={[
            styles.guideCard,
            {
              backgroundColor: theme.colors.card,
              borderColor: theme.colors.cardBorder,
            },
          ]}
          testID="sandbox-non-android-card"
        >
          <Text style={[styles.guideTitle, { color: theme.colors.text }]}>
            本地 Mini-Linux 沙盒仅支持 Android
          </Text>
          <Text style={[styles.guideDesc, { color: theme.colors.textSecondary }]}>
            本地 Mini-Linux 沙盒目前仅支持 Android，iOS 请使用远程桌面桥接。
          </Text>
          <View style={styles.guideActions}>
            <Button
              onPress={() => router.push('/pc-bridge')}
              testID="sandbox-connect-desktop-btn"
              title="前往远程桌面桥接"
            />
          </View>
        </View>
      ) : null}

      {status && isAndroidSupported && !pluginInstalled ? (
        <View
          style={[
            styles.guideCard,
            {
              backgroundColor: theme.colors.card,
              borderColor: theme.colors.cardBorder,
            },
          ]}
          testID="sandbox-plugin-install-card"
        >
          <Text style={[styles.guideTitle, { color: theme.colors.text }]}>
            Mini-Linux 插件尚未安装
          </Text>
          <Text style={[styles.guideDesc, { color: theme.colors.textSecondary }]}>
            主程序保持纯 Apache-2.0 协议。若需在手机本地运行 Python / Node / Git 与 Shell 命令，请安装独立开源插件 APK（包名：
            {status.pluginPackage}，架构：{status.primaryAbi}）。
          </Text>
          <View style={styles.guideActions}>
            <Button
              onPress={() => void handleOpenReleases()}
              testID="sandbox-install-guide-button"
              title="前往下载插件 APK"
            />
            <Button
              onPress={handleRefresh}
              testID="sandbox-recheck-button"
              title="重新检测"
              variant="secondary"
            />
          </View>
        </View>
      ) : null}

      {status && isAndroidSupported && pluginInstalled && !isRootfsReady ? (
        <View
          style={[
            styles.guideCard,
            {
              backgroundColor: theme.colors.card,
              borderColor: theme.colors.cardBorder,
            },
          ]}
          testID="sandbox-bootstrap-card"
        >
          <Text style={[styles.guideTitle, { color: theme.colors.text }]}>
            插件已就绪，需要初始化 Alpine Mini-Linux
          </Text>
          <Text style={[styles.guideDesc, { color: theme.colors.textSecondary }]}>
            首次初始化将解压 Alpine 3.21 rootfs 并通过高可用镜像安装 Python 3.12 / Node 22 / Git。
          </Text>
          <View style={styles.guideActions}>
            <Button
              disabled={bootstrapping}
              onPress={() => void handleBootstrap()}
              testID="sandbox-bootstrap-button"
              title={
                bootstrapping
                  ? '正在初始化…'
                  : '一键初始化 Mini-Linux（Python 3.12 / Node 22 / Git）'
              }
            />
          </View>
          <ScrollView
            onContentSizeChange={() => logScrollRef.current?.scrollToEnd({ animated: true })}
            ref={logScrollRef}
            style={[
              styles.terminalBox,
              {
                backgroundColor: theme.colors.codeBg,
                borderColor: theme.colors.cardBorder,
              },
            ]}
          >
            <Text selectable style={[styles.terminalText, { color: theme.colors.text }]}>
              {terminalLog || '等待初始化输出…'}
            </Text>
          </ScrollView>
        </View>
      ) : null}

      {status && isAndroidSupported && pluginInstalled && isRootfsReady ? (
        <View
          style={[
            styles.guideCard,
            {
              backgroundColor: theme.colors.card,
              borderColor: theme.colors.cardBorder,
            },
          ]}
          testID="sandbox-terminal-card"
        >
          <View style={styles.terminalHeaderRow}>
            <View style={[styles.readyPill, { backgroundColor: theme.colors.primaryFill }]}>
              <Text style={[styles.readyPillText, { color: theme.colors.primaryFillText }]}>
                READY
              </Text>
            </View>
            <Text numberOfLines={1} style={[styles.terminalVersions, { color: theme.colors.textSecondary }]}>
              {[
                pluginStatus?.pythonVersion ?? 'Python',
                pluginStatus?.nodeVersion ?? 'Node',
                pluginStatus?.gitVersion ?? 'Git',
              ].join(' · ')}
            </Text>
          </View>

          <ScrollView
            onContentSizeChange={() => logScrollRef.current?.scrollToEnd({ animated: true })}
            ref={logScrollRef}
            style={[
              styles.terminalBox,
              {
                backgroundColor: theme.colors.codeBg,
                borderColor: theme.colors.cardBorder,
              },
            ]}
          >
            <Text selectable style={[styles.terminalText, { color: theme.colors.text }]}>
              {terminalLog || 'Mini-Linux 终端已就绪，输入命令或点击下方快捷胶囊执行。'}
            </Text>
          </ScrollView>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.quickChipsRow}
          >
            {QUICK_COMMANDS.map((cmd) => (
              <Pressable
                key={cmd}
                onPress={() => {
                  setCommandInput(cmd);
                  void handleRunCommand(cmd);
                }}
                style={[
                  styles.quickChip,
                  {
                    borderColor: theme.colors.cardBorder,
                    backgroundColor: theme.colors.bg,
                  },
                ]}
              >
                <Text style={[styles.quickChipText, { color: theme.colors.text }]}>{cmd}</Text>
              </Pressable>
            ))}
          </ScrollView>

          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            editable={!runningCmd}
            onChangeText={setCommandInput}
            placeholder="输入 Shell 命令，例如 python3 -V"
            placeholderTextColor={theme.colors.textTertiary}
            style={[
              styles.input,
              styles.monoInput,
              {
                color: theme.colors.text,
                borderColor: theme.colors.cardBorder,
                backgroundColor: theme.colors.codeBg,
              },
            ]}
            testID="sandbox-command-input"
            value={commandInput}
          />

          <View style={styles.guideActions}>
            <Button
              disabled={runningCmd || !commandInput.trim()}
              onPress={() => void handleRunCommand()}
              testID="sandbox-exec-button"
              title={runningCmd ? '执行中…' : '执行'}
            />
            {runningCmd ? (
              <Button
                onPress={() => void handleCancelCommand()}
                testID="sandbox-cancel-button"
                title="停止"
                variant="secondary"
              />
            ) : null}
            <Button
              onPress={() => setTerminalLog('')}
              testID="sandbox-clear-button"
              title="清屏"
              variant="secondary"
            />
          </View>
        </View>
      ) : null}

      <GroupedSection title="持久化环境配置（env.json）">
        <Row
          icon={{ name: 'chevron.left.forwardslash.chevron.right', tone: 'blue' }}
          title="python3"
          value={formatRuntimeValue(runtimes?.python3, pluginStatus?.pythonVersion)}
        />
        <Row
          icon={{ name: 'cube', tone: 'green' }}
          title="node"
          value={formatRuntimeValue(runtimes?.node, pluginStatus?.nodeVersion)}
        />
        <Row
          icon={{ name: 'arrow.triangle.branch', tone: 'orange' }}
          title="git"
          value={formatRuntimeValue(runtimes?.git, pluginStatus?.gitVersion)}
        />
      </GroupedSection>

      <View style={styles.workspaceHeader}>
        <View style={styles.workspaceTitleWrap}>
          <Text style={[styles.workspaceTitle, { color: theme.colors.text }]}>
            /workspace{currentRelPath ? `/${currentRelPath}` : ''}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.workspacePath, { color: theme.colors.textSecondary }]}
          >
            {status?.workspacePath ?? '私有持久化目录'}
          </Text>
        </View>
        <View style={styles.workspaceBtns}>
          {currentRelPath ? (
            <Pressable
              onPress={handleGoParent}
              style={[
                styles.smallBtn,
                {
                  borderColor: theme.colors.cardBorder,
                  backgroundColor: theme.colors.card,
                },
              ]}
            >
              <Text style={[styles.smallBtnText, { color: theme.colors.text }]}>上级</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => setNewFileModalVisible(true)}
            style={[
              styles.smallBtn,
              {
                borderColor: theme.colors.cardBorder,
                backgroundColor: theme.colors.primaryFill,
              },
            ]}
            testID="sandbox-new-file-button"
          >
            <Text style={[styles.smallBtnText, { color: theme.colors.primaryFillText }]}>
              新建文件
            </Text>
          </Pressable>
          <Pressable
            onPress={handleRefresh}
            style={[
              styles.smallBtn,
              {
                borderColor: theme.colors.cardBorder,
                backgroundColor: theme.colors.card,
              },
            ]}
          >
            <Text style={[styles.smallBtnText, { color: theme.colors.text }]}>刷新</Text>
          </Pressable>
        </View>
      </View>

      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={theme.colors.text} />
        </View>
      ) : null}

      {error ? (
        <Text style={[styles.errorText, { color: theme.colors.danger }]}>{error}</Text>
      ) : null}

      <GroupedSection>
        {files.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>
              /workspace 当前为空。点击右上角「新建文件」或在对话中开启「随身编程沙盒」让 Agent 写入代码。
            </Text>
          </View>
        ) : (
          files.map((entry) => (
            <Row
              key={entry.path}
              icon={{
                name: entry.isDirectory ? 'folder' : 'doc.text',
                tone: 'blue',
              }}
              onPress={() => {
                if (entry.isDirectory) {
                  void loadFiles(entry.path);
                } else {
                  void openFile(entry.path);
                }
              }}
              title={entry.name}
              value={entry.isDirectory ? '目录' : `${entry.size} B`}
            />
          ))
        )}
      </GroupedSection>

      <Modal
        animationType="slide"
        onRequestClose={clearSelectedFile}
        transparent
        visible={selectedFilePath !== null}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.colors.overlay }]}>
          <View
            style={[
              styles.modalSheet,
              {
                backgroundColor: theme.colors.bg,
                borderColor: theme.colors.cardBorder,
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text numberOfLines={1} style={[styles.modalTitle, { color: theme.colors.text }]}>
                {selectedFilePath}
              </Text>
              <Pressable onPress={clearSelectedFile}>
                <Text style={[styles.modalClose, { color: theme.colors.textSecondary }]}>
                  关闭
                </Text>
              </Pressable>
            </View>
            <ScrollView style={[styles.codeScroll, { backgroundColor: theme.colors.codeBg }]}>
              <Text style={[styles.codeText, { color: theme.colors.text }]}>
                {selectedFileContent ?? ''}
              </Text>
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        animationType="fade"
        onRequestClose={() => setNewFileModalVisible(false)}
        transparent
        visible={newFileModalVisible}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.colors.overlay }]}>
          <View
            style={[
              styles.modalSheet,
              {
                backgroundColor: theme.colors.bg,
                borderColor: theme.colors.cardBorder,
              },
            ]}
          >
            <Text style={[styles.modalTitle, { color: theme.colors.text }]}>
              写入 /workspace 文件
            </Text>
            <TextInput
              onChangeText={setNewFileName}
              placeholder="例如 hello.py"
              placeholderTextColor={theme.colors.textTertiary}
              style={[
                styles.input,
                {
                  color: theme.colors.text,
                  borderColor: theme.colors.cardBorder,
                  backgroundColor: theme.colors.codeBg,
                },
              ]}
              value={newFileName}
            />
            <TextInput
              multiline
              onChangeText={setNewFileContent}
              placeholder="文件内容"
              placeholderTextColor={theme.colors.textTertiary}
              style={[
                styles.input,
                styles.multilineInput,
                {
                  color: theme.colors.text,
                  borderColor: theme.colors.cardBorder,
                  backgroundColor: theme.colors.codeBg,
                },
              ]}
              value={newFileContent}
            />
            <View style={styles.guideActions}>
              <Button onPress={() => void handleCreateSampleFile()} title="写入工作区" />
              <Button
                onPress={() => setNewFileModalVisible(false)}
                title="取消"
                variant="secondary"
              />
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  guideCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.card,
    padding: spacing.lg,
    marginBottom: spacing.lg,
    gap: spacing.sm,
  },
  guideTitle: {
    ...typography.body,
    fontWeight: '600',
  },
  guideDesc: {
    ...typography.footnote,
    lineHeight: 20,
  },
  guideActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  terminalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  readyPill: {
    borderRadius: radii.small,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  readyPillText: {
    fontFamily: TERMINAL_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  terminalVersions: {
    fontFamily: TERMINAL_FONT,
    fontSize: 11,
    flex: 1,
  },
  terminalBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.small,
    padding: spacing.md,
    minHeight: 160,
    maxHeight: 240,
  },
  terminalText: {
    fontFamily: TERMINAL_FONT,
    fontSize: 12,
    lineHeight: 17,
  },
  quickChipsRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    paddingVertical: 2,
  },
  quickChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
  },
  quickChipText: {
    fontFamily: TERMINAL_FONT,
    fontSize: 12,
  },
  monoInput: {
    fontFamily: TERMINAL_FONT,
    fontSize: 13,
  },
  workspaceHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
    gap: spacing.sm,
  },
  workspaceTitleWrap: {
    flex: 1,
  },
  workspaceTitle: {
    ...typography.subheadline,
    fontWeight: '600',
  },
  workspacePath: {
    ...typography.caption,
  },
  workspaceBtns: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  smallBtn: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.small,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  smallBtnText: {
    ...typography.footnote,
    fontWeight: '500',
  },
  loadingWrap: {
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  errorText: {
    ...typography.footnote,
    marginBottom: spacing.sm,
  },
  emptyBox: {
    padding: spacing.lg,
  },
  emptyText: {
    ...typography.footnote,
    lineHeight: 19,
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalSheet: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.card,
    padding: spacing.lg,
    gap: spacing.md,
    maxHeight: '80%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  modalTitle: {
    ...typography.body,
    fontWeight: '600',
    flex: 1,
  },
  modalClose: {
    ...typography.subheadline,
  },
  codeScroll: {
    borderRadius: radii.small,
    padding: spacing.md,
    maxHeight: 320,
  },
  codeText: {
    fontFamily: TERMINAL_FONT,
    fontSize: 13,
    lineHeight: 18,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.small,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    ...typography.subheadline,
  },
  multilineInput: {
    minHeight: 120,
    textAlignVertical: 'top',
  },
});
