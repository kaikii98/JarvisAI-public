import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { SandboxCodingBar } from '@/components/chat/SandboxCodingBar';
import { Button, GroupedSection, Row } from '@/components/ui';
import { radii, spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import {
  approveDesktopCodexTurn,
  checkDesktopNodeHealth,
  interruptDesktopCodexTurn,
  searchDesktopFiles,
  streamDesktopCodexTurn,
  type DesktopNodeHealth,
  type RemoteDesktopFileHit,
} from '@/services/bridge/remoteDesktopClient';
import type { JaiApprovalRequest } from '@/services/jai/types';
import { getPcBridgeTokenStore } from '@/services/security/apiKeyStore';
import { usePcBridgeStore } from '@/stores/bridgeStore';
import { PC_BRIDGE_ACTIVE_STATUSES, type PcBridgeWorkspace } from '@/types/bridge';
import { PcBridgeRunCard } from './PcBridgeRunCard';
import {
  CONNECTION_LABEL,
  CONTINUE_PROMPT_SUMMARY_CHARS,
  RECENT_RUN_LIMIT,
  summarizeText,
} from './bridgeFormat';

/**
 * PC-BRIDGE-01：电脑工作台页面主体。
 *
 * (a) 连接与项目卡片（在线状态、白名单项目、分支、脏文件数，可展开 diff stat）；
 * (b) 运行卡片（实时日志窗口、停止执行二次确认）；
 * (c) 待审批高亮（在运行卡片内）；
 * (d) 续跑指令：发送前必须二次确认，取消则不发起请求。
 */

type DiffState = {
  loading: boolean;
  text: string | null;
  error: string | null;
};

function connectionBanner(connection: string, errorMessage: string | null): string | null {
  switch (connection) {
    case 'not_configured':
      return '尚未配置电脑工作台。请到「设置 → 电脑工作台」填写地址与令牌。';
    case 'unauthorized':
      return '鉴权失败：令牌无效或已过期，请在设置中重新填写。';
    case 'unreachable':
      return '无法连接电脑 Bridge，下方显示的是上一次成功的快照。';
    default:
      return errorMessage;
  }
}

export function PcBridgeWorkbench() {
  const theme = useColorTheme();
  const config = usePcBridgeStore((state) => state.config);
  const connection = usePcBridgeStore((state) => state.connection);
  const errorMessage = usePcBridgeStore((state) => state.errorMessage);
  const workspaces = usePcBridgeStore((state) => state.workspaces);
  const runs = usePcBridgeStore((state) => state.runs);
  const hydrate = usePcBridgeStore((state) => state.hydrate);
  const refresh = usePcBridgeStore((state) => state.refresh);
  const stopPolling = usePcBridgeStore((state) => state.stopPolling);
  const fetchDiffStat = usePcBridgeStore((state) => state.fetchDiffStat);
  const createRun = usePcBridgeStore((state) => state.createRun);

  const saveConfig = usePcBridgeStore((state) => state.saveConfig);
  const saveToken = usePcBridgeStore((state) => state.saveToken);
  const hasToken = usePcBridgeStore((state) => state.hasToken);

  const [diffs, setDiffs] = useState<Record<string, DiffState>>({});
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [composerError, setComposerError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  // 远程桌面节点（局域网地址 + 配对 Token + 文件搜索 + Codex 远程下发）
  const [nodeUrlInput, setNodeUrlInput] = useState('');
  const [nodeTokenInput, setNodeTokenInput] = useState('');
  const [nodeHealth, setNodeHealth] = useState<DesktopNodeHealth | null>(null);
  const [nodeStatusText, setNodeStatusText] = useState<string>('未检测');
  const [checkingNode, setCheckingNode] = useState(false);

  const [fileQuery, setFileQuery] = useState('');
  const [fileSource, setFileSource] = useState('');
  const [fileResults, setFileResults] = useState<RemoteDesktopFileHit[]>([]);
  const [searchingFiles, setSearchingFiles] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const [codexEnabled, setCodexEnabled] = useState(true);
  const [codexPrompt, setCodexPrompt] = useState('');
  const [codexOutput, setCodexOutput] = useState('');
  const [codexRunning, setCodexRunning] = useState(false);
  const [codexRunId, setCodexRunId] = useState<string | null>(null);
  const [codexError, setCodexError] = useState<string | null>(null);
  const [codexApproval, setCodexApproval] = useState<JaiApprovalRequest | null>(null);
  const codexAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void hydrate().then(() => refresh());
    return () => {
      stopPolling();
      codexAbortRef.current?.abort();
    };
  }, [hydrate, refresh, stopPolling]);

  useEffect(() => {
    if (config?.baseUrl && !nodeUrlInput) {
      setNodeUrlInput(config.baseUrl);
    }
  }, [config?.baseUrl, nodeUrlInput]);

  const handleSaveAndProbeNode = async () => {
    const cleanUrl = nodeUrlInput.trim();
    if (!cleanUrl) {
      setNodeStatusText('请填写桌面端局域网地址');
      return;
    }
    setCheckingNode(true);
    try {
      await saveConfig(cleanUrl);
      if (nodeTokenInput.trim().length > 0) {
        await saveToken(nodeTokenInput.trim());
        setNodeTokenInput('');
      }
      const tokenStore = await getPcBridgeTokenStore();
      const token = await tokenStore.readPcBridgeToken();
      const health = await checkDesktopNodeHealth(cleanUrl, token);
      setNodeHealth(health);
      setNodeStatusText(
        `在线 · ${health.device_name || '桌面节点'} (${health.platform_label || health.platform || 'Desktop'})`,
      );
    } catch (err) {
      setNodeHealth(null);
      setNodeStatusText(err instanceof Error ? err.message : '节点不可达');
    } finally {
      setCheckingNode(false);
    }
  };

  const handleRemoteFileSearch = async () => {
    const baseUrl = (nodeUrlInput.trim() || config?.baseUrl || '').trim();
    if (!baseUrl) {
      setFileError('请先填写并保存桌面端局域网地址');
      return;
    }
    setSearchingFiles(true);
    setFileError(null);
    try {
      const tokenStore = await getPcBridgeTokenStore();
      const token = await tokenStore.readPcBridgeToken();
      if (!token) {
        throw new Error('尚未保存配对令牌，请先扫码配对或填写令牌');
      }
      const res = await searchDesktopFiles(baseUrl, token, {
        q: fileQuery.trim(),
        source: fileSource,
        limit: 20,
      });
      setFileResults(res.hits ?? []);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : '远程搜文件失败');
    } finally {
      setSearchingFiles(false);
    }
  };

  const handleRunRemoteCodex = async () => {
    const prompt = codexPrompt.trim();
    if (!prompt || codexRunning) return;
    const baseUrl = (nodeUrlInput.trim() || config?.baseUrl || '').trim();
    if (!baseUrl) {
      setCodexError('请先配置桌面端节点地址');
      return;
    }
    setCodexRunning(true);
    setCodexError(null);
    setCodexOutput('');
    setCodexApproval(null);
    setCodexRunId(null);

    const controller = new AbortController();
    codexAbortRef.current = controller;

    try {
      const tokenStore = await getPcBridgeTokenStore();
      const token = await tokenStore.readPcBridgeToken();
      if (!token) {
        throw new Error('尚未保存配对令牌，请先扫码配对或填写令牌');
      }
      await streamDesktopCodexTurn(
        baseUrl,
        token,
        {
          message: prompt,
          sandboxMode: 'workspace-write',
        },
        {
          onRunStarted: (rid) => setCodexRunId(rid),
          onDelta: (chunk) => setCodexOutput((prev) => prev + chunk),
          onApprovalRequired: (ap) => {
            setCodexApproval({
              requestId: ap.approvalId,
              stepId: ap.runId || ap.approvalId,
              toolName: ap.method,
              toolLabel: `桌面 Codex · ${ap.method}`,
              riskLevel: ap.riskLevel,
              argsSummary: ap.summary,
              reason: '高风险桌面操作需手机端二次确认',
              createdAt: Date.now(),
            });
          },
          onError: (msg) => setCodexError(msg),
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setCodexError(err instanceof Error ? err.message : '远程 Codex 执行失败');
      }
    } finally {
      setCodexRunning(false);
      codexAbortRef.current = null;
    }
  };

  const handleApproveCodex = async (decision: 'accept' | 'decline') => {
    const baseUrl = (nodeUrlInput.trim() || config?.baseUrl || '').trim();
    if (!baseUrl || !codexRunId || !codexApproval) return;
    try {
      const tokenStore = await getPcBridgeTokenStore();
      const token = await tokenStore.readPcBridgeToken();
      if (!token) return;
      await approveDesktopCodexTurn(baseUrl, token, codexRunId, codexApproval.requestId, decision);
      setCodexApproval(null);
    } catch (err) {
      setCodexError(err instanceof Error ? err.message : '审批提交失败');
    }
  };

  const handleAbortCodex = async () => {
    codexAbortRef.current?.abort();
    const baseUrl = (nodeUrlInput.trim() || config?.baseUrl || '').trim();
    if (baseUrl && codexRunId) {
      try {
        const tokenStore = await getPcBridgeTokenStore();
        const token = await tokenStore.readPcBridgeToken();
        if (token) {
          await interruptDesktopCodexTurn(baseUrl, token, codexRunId);
        }
      } catch {
        /* ignore */
      }
    }
    setCodexRunning(false);
    setCodexApproval(null);
  };

  useEffect(() => {
    if (workspaces.length === 0) {
      setSelectedWorkspaceId(null);
      return;
    }
    if (!workspaces.some((item) => item.id === selectedWorkspaceId)) {
      setSelectedWorkspaceId(workspaces[0]?.id ?? null);
    }
  }, [selectedWorkspaceId, workspaces]);

  const workspaceById = useMemo(() => {
    const map = new Map<string, PcBridgeWorkspace>();
    for (const item of workspaces) {
      map.set(item.id, item);
    }
    return map;
  }, [workspaces]);

  const visibleRuns = useMemo(() => {
    const active = runs.filter((run) => PC_BRIDGE_ACTIVE_STATUSES.includes(run.status));
    const recent = runs
      .filter((run) => !PC_BRIDGE_ACTIVE_STATUSES.includes(run.status))
      .slice(0, RECENT_RUN_LIMIT);
    return [...active, ...recent];
  }, [runs]);

  const selectedWorkspace =
    selectedWorkspaceId === null ? null : workspaceById.get(selectedWorkspaceId) ?? null;

  const toggleDiff = async (workspace: PcBridgeWorkspace) => {
    if (diffs[workspace.id] !== undefined) {
      setDiffs((current) => {
        const next = { ...current };
        delete next[workspace.id];
        return next;
      });
      return;
    }
    setDiffs((current) => ({
      ...current,
      [workspace.id]: { loading: true, text: null, error: null },
    }));
    try {
      const text = await fetchDiffStat(workspace.id);
      setDiffs((current) => ({
        ...current,
        [workspace.id]: { loading: false, text: text.trim().length > 0 ? text : '（无改动）', error: null },
      }));
    } catch (error) {
      setDiffs((current) => ({
        ...current,
        [workspace.id]: {
          loading: false,
          text: null,
          error: error instanceof Error ? error.message : 'diff 读取失败。',
        },
      }));
    }
  };

  const latestSessionIdFor = (workspaceId: string): string | null => {
    const match = runs.find(
      (run) => run.workspaceId === workspaceId && run.sessionId !== null,
    );
    return match?.sessionId ?? null;
  };

  const sendContinuation = async () => {
    if (selectedWorkspace === null) {
      return;
    }
    const prompt = draft.trim();
    setSending(true);
    setComposerError(null);
    try {
      await createRun({
        workspaceId: selectedWorkspace.id,
        prompt,
        sessionId: latestSessionIdFor(selectedWorkspace.id),
      });
      setDraft('');
    } catch (error) {
      setComposerError(error instanceof Error ? error.message : '发送失败，请稍后重试。');
    } finally {
      setSending(false);
    }
  };

  const confirmSend = () => {
    if (selectedWorkspace === null || draft.trim().length === 0) {
      return;
    }
    Alert.alert(
      '确认发送续跑指令？',
      `项目：${selectedWorkspace.name}\n指令：${summarizeText(draft, CONTINUE_PROMPT_SUMMARY_CHARS)}`,
      [
        { text: '取消', style: 'cancel' },
        { text: '发送', onPress: () => void sendContinuation() },
      ],
    );
  };

  const banner = connectionBanner(connection, errorMessage);
  const notConfigured = config === null || connection === 'not_configured';

  return (
    <>
      {banner !== null ? (
        <Text
          style={[styles.banner, { color: theme.colors.warning }]}
          testID="pc-bridge-banner"
        >
          {banner}
        </Text>
      ) : null}

      <GroupedSection
        footer={
          connection === 'online' || connection === 'unknown'
            ? undefined
            : '离线时保留上一次快照；恢复连接后自动刷新。'
        }
        title="连接与项目"
      >
        <Row
          title="连接状态"
          value={CONNECTION_LABEL[connection]}
        />
        {notConfigured ? (
          <Row
            onPress={() => router.push('/pair')}
            title="扫码同步电脑设置"
            value="用电脑上的二维码自动填写"
          />
        ) : null}
        {notConfigured ? (
          <Row
            onPress={() => router.back()}
            title="前往设置"
            value="手动填写地址与令牌"
          />
        ) : null}
        {workspaces.length === 0 ? (
          <Row title="白名单项目" value="暂无" />
        ) : (
          workspaces.map((workspace) => {
            const diff = diffs[workspace.id];
            return (
              <View key={workspace.id} style={styles.workspace}>
                <View style={styles.workspaceHeader}>
                  <View style={styles.workspaceText}>
                    <Text style={[styles.title, { color: theme.colors.text }]}>
                      {workspace.name}
                    </Text>
                    <Text style={[styles.body, { color: theme.colors.textSecondary }]}>
                      {`分支 ${workspace.branch ?? '未知'} · 未提交文件 ${workspace.dirtyCount}`}
                    </Text>
                  </View>
                  <Button
                    onPress={() => void toggleDiff(workspace)}
                    style={styles.smallButton}
                    testID={`pc-bridge-diff-toggle-${workspace.id}`}
                    title={diff === undefined ? '查看 diff' : '收起'}
                    variant="secondary"
                  />
                </View>
                {diff !== undefined ? (
                  <View
                    style={[styles.diffBox, { backgroundColor: theme.colors.controlBg }]}
                    testID={`pc-bridge-diff-${workspace.id}`}
                  >
                    {diff.loading ? (
                      <Text style={[styles.body, { color: theme.colors.textTertiary }]}>
                        读取中…
                      </Text>
                    ) : diff.error !== null ? (
                      <Text style={[styles.body, { color: theme.colors.danger }]}>
                        {diff.error}
                      </Text>
                    ) : (
                      <Text style={[styles.body, { color: theme.colors.text }]} selectable>
                        {diff.text}
                      </Text>
                    )}
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </GroupedSection>

      <GroupedSection title="任务与审批">
        {visibleRuns.length === 0 ? (
          <Row title="运行记录" value="暂无" />
        ) : (
          <View style={styles.runList}>
            {visibleRuns.map((run) => (
              <PcBridgeRunCard
                key={run.id}
                run={run}
                workspace={workspaceById.get(run.workspaceId) ?? null}
              />
            ))}
          </View>
        )}
      </GroupedSection>

      <GroupedSection
        footer="指令将在所选电脑项目中执行。发送前会再次确认项目与指令内容。"
        title="续跑指令"
      >
        <View style={styles.composer}>
          {workspaces.length === 0 ? (
            <Text style={[styles.body, { color: theme.colors.textTertiary }]}>
              暂无可用项目。
            </Text>
          ) : (
            <View style={styles.chips}>
              {workspaces.map((workspace) => {
                const selected = workspace.id === selectedWorkspaceId;
                return (
                  <Pressable
                    accessibilityRole="button"
                    key={workspace.id}
                    onPress={() => setSelectedWorkspaceId(workspace.id)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: selected ? theme.colors.accent : theme.colors.controlBg,
                      },
                    ]}
                    testID={`pc-bridge-project-${workspace.id}`}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        { color: selected ? theme.colors.brandText : theme.colors.text },
                      ]}
                    >
                      {workspace.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          <TextInput
            accessibilityLabel="续跑指令"
            multiline
            onChangeText={setDraft}
            placeholder="输入要在电脑项目中继续执行的指令"
            placeholderTextColor={theme.colors.textTertiary}
            style={[
              styles.input,
              { color: theme.colors.text, backgroundColor: theme.colors.controlBg },
            ]}
            value={draft}
          />
          {composerError !== null ? (
            <Text style={[styles.body, { color: theme.colors.danger }]} testID="pc-bridge-composer-error">
              {composerError}
            </Text>
          ) : null}
          <Button
            disabled={selectedWorkspace === null || draft.trim().length === 0 || sending}
            onPress={confirmSend}
            testID="pc-bridge-send"
            title={sending ? '发送中…' : '发送'}
          />
        </View>
      </GroupedSection>

      <GroupedSection
        footer="复用桌面端 Daemon 局域网地址与配对令牌（纯黑白极简风，不破坏桌面端本机令牌）。"
        title="远程桌面节点"
      >
        <View style={styles.composer}>
          <Row
            title="节点在线状态"
            value={nodeHealth ? nodeStatusText : `${nodeStatusText}${hasToken ? ' · 已有令牌' : ''}`}
          />
          <TextInput
            accessibilityLabel="桌面端局域网地址"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setNodeUrlInput}
            placeholder="例如 http://192.168.1.20:39200"
            placeholderTextColor={theme.colors.textTertiary}
            style={[
              styles.singleInput,
              { color: theme.colors.text, backgroundColor: theme.colors.controlBg },
            ]}
            value={nodeUrlInput}
          />
          <TextInput
            accessibilityLabel="配对令牌"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setNodeTokenInput}
            placeholder={hasToken ? '已保存配对令牌（留空保持不变）' : '粘贴桌面端配对令牌'}
            placeholderTextColor={theme.colors.textTertiary}
            secureTextEntry
            style={[
              styles.singleInput,
              { color: theme.colors.text, backgroundColor: theme.colors.controlBg },
            ]}
            value={nodeTokenInput}
          />
          <Button
            disabled={checkingNode}
            onPress={() => void handleSaveAndProbeNode()}
            testID="remote-desktop-probe-btn"
            title={checkingNode ? '检测中…' : '保存并检测在线状态'}
          />
        </View>
      </GroupedSection>

      <GroupedSection
        footer="L0 只读检索桌面端索引，点击搜索结果可将文件路径注入下方 Codex 指令。"
        title="远程查电脑文件（L0 只读）"
      >
        <View style={styles.composer}>
          <View style={styles.chips}>
            {['', '桌面', '下载', '微信', '企微'].map((src) => {
              const active = fileSource === src;
              return (
                <Pressable
                  accessibilityRole="button"
                  key={src || 'all'}
                  onPress={() => setFileSource(src)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? theme.colors.accent : theme.colors.controlBg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: active ? theme.colors.brandText : theme.colors.text },
                    ]}
                  >
                    {src || '全部'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            accessibilityLabel="搜索桌面文件"
            onChangeText={setFileQuery}
            placeholder="输入文件名、拼音首字母或关键词"
            placeholderTextColor={theme.colors.textTertiary}
            style={[
              styles.singleInput,
              { color: theme.colors.text, backgroundColor: theme.colors.controlBg },
            ]}
            value={fileQuery}
          />
          <Button
            disabled={searchingFiles}
            onPress={() => void handleRemoteFileSearch()}
            testID="remote-desktop-search-btn"
            title={searchingFiles ? '搜索中…' : '远程搜索'}
          />
          {fileError ? (
            <Text style={[styles.body, { color: theme.colors.danger }]}>{fileError}</Text>
          ) : null}
          {fileResults.map((hit) => (
            <Pressable
              key={hit.path}
              onPress={() =>
                setCodexPrompt((prev) =>
                  prev.trim() ? `${prev.trim()}\n文件：${hit.path}` : `请处理电脑文件：${hit.path}`,
                )
              }
              style={[styles.diffBox, { backgroundColor: theme.colors.controlBg }]}
            >
              <Text style={[styles.title, { color: theme.colors.text }]}>
                [{hit.source}] {hit.name}
              </Text>
              <Text numberOfLines={1} style={[styles.body, { color: theme.colors.textSecondary }]}>
                {hit.path}
              </Text>
            </Pressable>
          ))}
        </View>
      </GroupedSection>

      <GroupedSection title="远程桌面 Codex 任务（L2/L3 审批）">
        <View style={styles.composer}>
          <TextInput
            accessibilityLabel="远程 Codex 指令"
            multiline
            onChangeText={setCodexPrompt}
            placeholder="输入要下发给桌面端 Codex 的编程/文件整理任务"
            placeholderTextColor={theme.colors.textTertiary}
            style={[
              styles.input,
              { color: theme.colors.text, backgroundColor: theme.colors.controlBg },
            ]}
            value={codexPrompt}
          />
          <Button
            disabled={!codexEnabled || codexRunning || codexPrompt.trim().length === 0}
            onPress={() => void handleRunRemoteCodex()}
            testID="remote-desktop-codex-send"
            title={codexRunning ? '执行中…' : '下发 Codex 任务'}
          />
          {codexError ? (
            <Text style={[styles.body, { color: theme.colors.danger }]}>{codexError}</Text>
          ) : null}
          {codexOutput.length > 0 ? (
            <View style={[styles.diffBox, { backgroundColor: theme.colors.controlBg }]}>
              <Text style={[styles.body, { color: theme.colors.text }]} selectable>
                {codexOutput}
              </Text>
            </View>
          ) : null}
        </View>
        <SandboxCodingBar
          enabled={codexEnabled}
          isRunning={codexRunning}
          onAbort={() => void handleAbortCodex()}
          onApprove={() => void handleApproveCodex('accept')}
          onOpenManager={() => router.push('/sandbox')}
          onReject={() => void handleApproveCodex('decline')}
          onToggle={setCodexEnabled}
          pendingApproval={codexApproval}
        />
      </GroupedSection>
    </>
  );
}

const styles = StyleSheet.create({
  banner: {
    ...typography.footnote,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  title: {
    ...typography.body,
    fontWeight: '600',
  },
  body: {
    ...typography.footnote,
  },
  workspace: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  workspaceHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
  },
  workspaceText: {
    flexShrink: 1,
    gap: 2,
  },
  smallButton: {
    minHeight: 36,
    paddingVertical: spacing.xs,
  },
  diffBox: {
    borderRadius: radii.small,
    padding: spacing.sm,
  },
  runList: {
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  composer: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    borderRadius: radii.medium,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  chipText: {
    ...typography.footnote,
    fontWeight: '600',
  },
  input: {
    ...typography.body,
    borderRadius: radii.small,
    minHeight: 88,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    textAlignVertical: 'top',
  },
  singleInput: {
    ...typography.body,
    borderRadius: radii.small,
    minHeight: 42,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
});
