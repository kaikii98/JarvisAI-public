import { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, Stack } from 'expo-router';
import {
  Banner,
  Button,
  LoadingState,
  Screen,
  SegmentedControl,
} from '@/components/ui';
import type { SegmentedControlOption } from '@/components/ui/SegmentedControl';
import { radii, spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import {
  fromCloudModelId,
  isCloudModelId,
  jarvisHubClient,
  useCloudSession,
} from '@/services/auth/authClient';
import { formatMicroCny } from '@/services/budget/budgetGuard';
import {
  buildSelectableModels,
  type NewChatDefaultMode,
} from '@/services/ai/modelSelection';
import { syncModelsWithDesktop } from '@/services/providers/modelSyncService';
import { useProviderStore } from '@/stores/providerStore';
import type { ReasoningEffort } from '@/types/chat';
import type { ProviderConfig } from '@/types/provider';
import { getSecureStorageFullLabel } from '@/utils/platformStorageLabel';
import { PROVIDER_TEAL, PROVIDER_TEAL_SOFT } from './ModelTuneSheet';
import { ShareImportSheet } from './ProviderShareSheets';
import { type ApiProtocol, inferProtocolFromProvider } from './useProviderForm';

const DEFAULT_MODE_OPTIONS: readonly SegmentedControlOption<NewChatDefaultMode>[] = [
  { value: 'last_used', label: '沿用上次' },
  { value: 'fixed', label: '固定默认' },
];

const EFFORT_OPTIONS: readonly SegmentedControlOption<ReasoningEffort>[] = [
  { value: 'default', label: '默认' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
];

const EFFORT_LABEL: Record<ReasoningEffort, string> = {
  default: '默认',
  low: '低',
  medium: '中',
  high: '高',
};

const PROTO_LABEL: Record<ApiProtocol, string> = {
  openai: 'OpenAI 兼容',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
};

export function ProviderListScreen() {
  const theme = useColorTheme();
  const cloudSession = useCloudSession();

  const providers = useProviderStore((state) => state.providers);
  const modelsByProvider = useProviderStore((state) => state.modelsByProvider);
  const cloudLoggedIn = useProviderStore((state) => state.cloudLoggedIn);
  const cloudModels = useProviderStore((state) => state.cloudModels);
  const keyStatus = useProviderStore((state) => state.keyStatus);
  const sessionHeaders = useProviderStore((state) => state.sessionHeaders);
  const newChatDefault = useProviderStore((state) => state.newChatDefault);
  const recentModelIds = useProviderStore((state) => state.recentModelIds);
  const defaultModelId = useProviderStore((state) => state.defaultModelId);
  const budget = useProviderStore((state) => state.budget);
  const isLoaded = useProviderStore((state) => state.isLoaded);
  const isLoading = useProviderStore((state) => state.isLoading);
  const error = useProviderStore((state) => state.error);

  const hydrate = useProviderStore((state) => state.hydrate);
  const setNewChatDefault = useProviderStore((state) => state.setNewChatDefault);

  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [importSheetOpen, setImportSheetOpen] = useState(false);
  const [defaultPickerOpen, setDefaultPickerOpen] = useState(false);
  const [syncingDesktop, setSyncingDesktop] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const handleSyncWithDesktop = async () => {
    setSyncingDesktop(true);
    setSyncNotice(null);
    const result = await syncModelsWithDesktop({ force: true });
    setSyncingDesktop(false);
    if (result.skipped && result.reason === 'not_paired') {
      setSyncNotice('当前未配对电脑端，请先在设置中配对后同步。');
    } else if (result.offline) {
      setSyncNotice('电脑端暂不可达，连接恢复后会自动同步。');
    } else if (result.ok) {
      setSyncNotice(
        `已与电脑端同步（${result.providerCount ?? 0} 个服务商 · ${result.modelCount ?? 0} 个模型）。`,
      );
    } else {
      setSyncNotice('同步失败，请稍后重试。');
    }
  };

  const enabledModelCandidates = useMemo(() => {
    return buildSelectableModels({
      providers,
      modelsByProvider,
      cloudLoggedIn,
      cloudModels,
    });
  }, [providers, modelsByProvider, cloudLoggedIn, cloudModels]);

  const activeDefaultSelection = useMemo(() => {
    const targetId =
      newChatDefault.mode === 'fixed'
        ? (newChatDefault.modelId ?? defaultModelId)
        : (recentModelIds[0] ?? newChatDefault.modelId ?? defaultModelId);
    if (targetId !== null) {
      const matched = enabledModelCandidates.find(
        (item) => item.model.id === targetId,
      );
      if (matched !== undefined) {
        return matched;
      }
    }
    return enabledModelCandidates[0] ?? null;
  }, [
    enabledModelCandidates,
    newChatDefault.mode,
    newChatDefault.modelId,
    defaultModelId,
    recentModelIds,
  ]);

  const subscriptionProviders = useMemo(
    () => providers.filter((p) => p.serviceType === 'subscription'),
    [providers],
  );
  const paygAndCustomProviders = useMemo(
    () =>
      providers.filter(
        (p) => p.serviceType === 'pay_as_you_go' || p.serviceType === 'custom',
      ),
    [providers],
  );

  const usedMicro =
    budget === null ? 0 : budget.usedMicroCny + budget.reservedMicroCny;
  const totalMicro = budget?.totalMicroCny ?? 0;
  const usedRatio =
    totalMicro > 0 ? Math.min(1, Math.max(0, usedMicro / totalMicro)) : 0;
  const budgetBarColor =
    usedRatio >= 0.9
      ? theme.colors.danger
      : usedRatio >= 0.8
        ? theme.colors.warning
        : PROVIDER_TEAL;

  const renderProviderRow = (provider: ProviderConfig, isLast: boolean) => {
    const models = modelsByProvider[provider.id] ?? [];
    const enabledCount = models.filter((m) => m.enabled).length;
    const savedKey = keyStatus[provider.id]?.saved === true;
    const proto = inferProtocolFromProvider(provider);
    const sessionHeader =
      sessionHeaders[provider.id] ??
      (provider.presetKey === 'opencode_go' ? 'x-opencode-session' : '');

    const subText = savedKey
      ? `${enabledCount} 个已启用模型${sessionHeader ? ` · ${sessionHeader}` : ''}`
      : '未填写 API Key · 点击补全配置';

    const dotColor =
      provider.health.status === 'ok'
        ? PROVIDER_TEAL
        : !savedKey || provider.health.status === 'failed'
          ? theme.colors.warning
          : '#D1D1D6';

    return (
      <Pressable
        key={provider.id}
        onPress={() => router.push(`/providers/${provider.id}`)}
        style={[
          styles.row,
          !isLast && {
            borderBottomColor: theme.colors.separator,
            borderBottomWidth: StyleSheet.hairlineWidth,
          },
        ]}
        testID={`provider-row-${provider.id}`}
      >
        <View style={styles.rowMain}>
          <View style={styles.rowTitleWrap}>
            <Text
              numberOfLines={1}
              style={[styles.rowTitle, { color: theme.colors.text }]}
            >
              {provider.name}
            </Text>
            <View
              style={[
                styles.pill,
                { backgroundColor: theme.colors.controlBg },
              ]}
            >
              <Text
                style={[
                  styles.pillText,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {PROTO_LABEL[proto]}
              </Text>
            </View>
          </View>
          <Text
            numberOfLines={1}
            style={[styles.rowSub, { color: theme.colors.textTertiary }]}
          >
            {subText}
          </Text>
        </View>
        <View style={styles.rowRight}>
          <View style={[styles.dot, { backgroundColor: dotColor }]} />
          <Text style={[styles.chev, { color: theme.colors.textTertiary }]}>
            ›
          </Text>
        </View>
      </Pressable>
    );
  };

  return (
    <>
      <Stack.Screen options={{ headerShown: false, title: 'Provider 管理' }} />
      <Screen
        onBack={() =>
          router.canGoBack?.() ? router.back() : router.navigate('/(tabs)/settings')
        }
        rightAction={{
          label: '＋',
          onPress: () => setAddMenuOpen(true),
          testID: 'provider-add-plus',
        }}
        title="Provider 管理"
      >
        <View style={styles.container}>
          {error !== null ? (
            <Banner
              actionLabel="重试"
              message={error}
              onAction={() => void hydrate(true)}
              title="本地数据库"
              variant="danger"
            />
          ) : null}

          {/* 1. 新对话默认 */}
          <View style={styles.secHeader}>
            <Text
              style={[styles.secLabel, { color: theme.colors.textTertiary }]}
            >
              新对话默认
            </Text>
            <Text
              style={[styles.secSub, { color: theme.colors.textTertiary }]}
            >
              不打断当前对话
            </Text>
          </View>
          <View
            style={[
              styles.card,
              {
                backgroundColor: theme.colors.card,
                borderColor: theme.colors.cardBorder,
              },
            ]}
          >
            <View
              style={[
                styles.segWrap,
                { borderBottomColor: theme.colors.separator },
              ]}
            >
              <SegmentedControl
                onChange={(mode) => {
                  void setNewChatDefault({ mode });
                }}
                options={DEFAULT_MODE_OPTIONS}
                value={newChatDefault.mode}
              />
            </View>
            <Pressable
              onPress={() => setDefaultPickerOpen(true)}
              style={styles.row}
              testID="new-chat-default-model-row"
            >
              <View style={styles.rowMain}>
                <Text
                  numberOfLines={1}
                  style={[styles.rowTitle, { color: theme.colors.text }]}
                >
                  {activeDefaultSelection?.model.displayName ?? '未配置默认模型'}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.rowSub, { color: theme.colors.textTertiary }]}
                >
                  {activeDefaultSelection !== null
                    ? `${activeDefaultSelection.provider.name} · 思考深度：${EFFORT_LABEL[newChatDefault.reasoningEffort]}`
                    : `思考深度：${EFFORT_LABEL[newChatDefault.reasoningEffort]} · 点击选择模型`}
                </Text>
              </View>
              <View style={styles.rowRight}>
                <View
                  style={[styles.pill, { backgroundColor: PROVIDER_TEAL_SOFT }]}
                >
                  <Text style={[styles.pillText, { color: PROVIDER_TEAL }]}>
                    {newChatDefault.mode === 'fixed' ? '固定' : '沿用'}
                  </Text>
                </View>
                <Text
                  style={[styles.chev, { color: theme.colors.textTertiary }]}
                >
                  ›
                </Text>
              </View>
            </Pressable>
          </View>

          {/* 2. 开发预算轻量状态条 */}
          {budget !== null ? (
            <Pressable
              onPress={() => router.navigate('/(tabs)/budget')}
              style={[
                styles.budgetStrip,
                {
                  backgroundColor: theme.colors.card,
                  borderColor: theme.colors.cardBorder,
                },
              ]}
              testID="provider-budget-strip"
            >
              <View style={styles.rowMain}>
                <Text
                  numberOfLines={1}
                  style={[styles.budgetTitle, { color: theme.colors.text }]}
                >
                  {`开发预算 · 已用 ${formatMicroCny(usedMicro)} / ${formatMicroCny(totalMicro)}`}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.budgetSub,
                    { color: theme.colors.textTertiary },
                  ]}
                >
                  所有 Provider 共用上限（50%/80%/90% 预警）
                </Text>
              </View>
              <View style={styles.rowRight}>
                <View
                  style={[
                    styles.miniBar,
                    { backgroundColor: theme.colors.controlBg },
                  ]}
                >
                  <View
                    style={[
                      styles.miniBarFill,
                      {
                        backgroundColor: budgetBarColor,
                        width: `${Math.round(usedRatio * 100)}%`,
                      },
                    ]}
                  />
                </View>
                <Text
                  style={[styles.chev, { color: theme.colors.textTertiary }]}
                >
                  ›
                </Text>
              </View>
            </Pressable>
          ) : null}

          {!isLoaded && isLoading ? (
            <LoadingState label="正在加载本地 Provider…" />
          ) : null}

          {/* 3. 官方 / 内测通道 */}
          <View style={styles.secHeader}>
            <Text
              style={[styles.secLabel, { color: theme.colors.textTertiary }]}
            >
              官方 / 内测通道
            </Text>
            <Text
              style={[styles.secSub, { color: theme.colors.textTertiary }]}
            >
              1
            </Text>
          </View>
          <View
            style={[
              styles.card,
              {
                backgroundColor: theme.colors.card,
                borderColor: theme.colors.cardBorder,
              },
            ]}
          >
            <Pressable
              onPress={() => router.push('/account')}
              style={styles.row}
              testID="provider-jarvishub-row"
            >
              <View style={styles.rowMain}>
                <View style={styles.rowTitleWrap}>
                  <Text
                    style={[styles.rowTitle, { color: theme.colors.text }]}
                  >
                    JarvisHub 云端中枢
                  </Text>
                  <View
                    style={[
                      styles.pill,
                      { backgroundColor: theme.colors.primaryFill },
                    ]}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        { color: theme.colors.primaryFillText },
                      ]}
                    >
                      内测专属
                    </Text>
                  </View>
                </View>
                <Text
                  numberOfLines={1}
                  style={[styles.rowSub, { color: theme.colors.textTertiary }]}
                >
                  {cloudSession.loggedIn
                    ? `已登录 · 余额 ${cloudSession.quota ? `${cloudSession.quota.balance_credits.toFixed(2)} 积分` : '可用'}`
                    : '账号登录态托管 · 登录后可用云端模型'}
                </Text>
              </View>
              <View style={styles.rowRight}>
                <View
                  style={[
                    styles.dot,
                    {
                      backgroundColor: cloudSession.loggedIn
                        ? PROVIDER_TEAL
                        : '#D1D1D6',
                    },
                  ]}
                />
                <Text
                  style={[styles.chev, { color: theme.colors.textTertiary }]}
                >
                  ›
                </Text>
              </View>
            </Pressable>
          </View>

          {/* 4. 空状态引导卡（无重复主按钮） */}
          {providers.length === 0 && isLoaded ? (
            <>
              <View style={styles.secHeader}>
                <Text
                  style={[
                    styles.secLabel,
                    { color: theme.colors.textTertiary },
                  ]}
                >
                  自定义服务商
                </Text>
              </View>
              <View
                style={[
                  styles.card,
                  styles.emptyCard,
                  {
                    backgroundColor: theme.colors.card,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.emptyTitle, { color: theme.colors.text }]}>
                  还没有配置自定义服务商
                </Text>
                <Text
                  style={[
                    styles.emptyBody,
                    { color: theme.colors.textTertiary },
                  ]}
                >
                  可从内置预设快速接入，或直接粘贴朋友分享的配置口令一键导入。
                </Text>
                <View style={styles.emptyBtnRow}>
                  <Button
                    onPress={() => router.push('/providers/new')}
                    style={styles.flexBtn}
                    title="添加服务商"
                  />
                  <Button
                    onPress={() => setImportSheetOpen(true)}
                    style={styles.flexBtn}
                    title="口令导入"
                    variant="secondary"
                  />
                </View>
              </View>
            </>
          ) : null}

          {/* 5. 订阅服务 */}
          {subscriptionProviders.length > 0 ? (
            <>
              <View style={styles.secHeader}>
                <Text
                  style={[
                    styles.secLabel,
                    { color: theme.colors.textTertiary },
                  ]}
                >
                  订阅服务
                </Text>
                <Text
                  style={[styles.secSub, { color: theme.colors.textTertiary }]}
                >
                  {subscriptionProviders.length}
                </Text>
              </View>
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: theme.colors.card,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
              >
                {subscriptionProviders.map((provider, idx) =>
                  renderProviderRow(
                    provider,
                    idx === subscriptionProviders.length - 1,
                  ),
                )}
              </View>
            </>
          ) : null}

          {/* 6. 按量付费 / 自定义 */}
          {paygAndCustomProviders.length > 0 ? (
            <>
              <View style={styles.secHeader}>
                <Text
                  style={[
                    styles.secLabel,
                    { color: theme.colors.textTertiary },
                  ]}
                >
                  {`按量付费 / 自定义（${paygAndCustomProviders.length}）`}
                </Text>
              </View>
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: theme.colors.card,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
              >
                {paygAndCustomProviders.map((provider, idx) =>
                  renderProviderRow(
                    provider,
                    idx === paygAndCustomProviders.length - 1,
                  ),
                )}
              </View>
            </>
          ) : null}

          <Text
            style={[styles.storageHint, { color: theme.colors.textTertiary }]}
          >
            {`API Key 加密保存在 ${getSecureStorageFullLabel()}，不会写入普通数据库或日志。`}
          </Text>

          <View style={styles.syncWrap}>
            <Button
              disabled={syncingDesktop}
              onPress={() => void handleSyncWithDesktop()}
              title={syncingDesktop ? '同步中…' : '与电脑端同步'}
              variant="secondary"
            />
            {syncNotice !== null ? (
              <Text
                style={[
                  styles.storageHint,
                  { color: theme.colors.textSecondary, marginTop: spacing.xs },
                ]}
              >
                {syncNotice}
              </Text>
            ) : null}
          </View>
        </View>
      </Screen>

      {/* 右上角 + Action Sheet */}
      <Modal
        animationType="slide"
        onRequestClose={() => setAddMenuOpen(false)}
        transparent
        visible={addMenuOpen}
      >
        <Pressable
          onPress={() => setAddMenuOpen(false)}
          style={[styles.overlay, { backgroundColor: theme.colors.overlay }]}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[styles.sheet, { backgroundColor: theme.colors.bgGrouped }]}
          >
            <View style={styles.handle} />
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: theme.colors.text }]}>
                添加服务商
              </Text>
              <Pressable hitSlop={8} onPress={() => setAddMenuOpen(false)}>
                <Text
                  style={[
                    styles.closeText,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  关闭
                </Text>
              </Pressable>
            </View>
            <View
              style={[
                styles.card,
                {
                  backgroundColor: theme.colors.card,
                  borderColor: theme.colors.cardBorder,
                },
              ]}
            >
              <Pressable
                onPress={() => {
                  setAddMenuOpen(false);
                  router.push('/providers/new');
                }}
                style={[
                  styles.row,
                  {
                    borderBottomColor: theme.colors.separator,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                  },
                ]}
              >
                <View style={styles.rowMain}>
                  <Text style={[styles.rowTitle, { color: theme.colors.text }]}>
                    从预设厂商添加
                  </Text>
                  <Text
                    style={[
                      styles.rowSub,
                      { color: theme.colors.textTertiary },
                    ]}
                  >
                    OpenCode Go / Console、Claude、OpenAI、DeepSeek、Command Code 等
                  </Text>
                </View>
                <Text style={[styles.chev, { color: theme.colors.textTertiary }]}>
                  ›
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setAddMenuOpen(false);
                  setImportSheetOpen(true);
                }}
                style={[
                  styles.row,
                  {
                    borderBottomColor: theme.colors.separator,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                  },
                ]}
              >
                <View style={styles.rowMain}>
                  <Text style={[styles.rowTitle, { color: theme.colors.text }]}>
                    通过配置口令导入
                  </Text>
                  <Text
                    style={[
                      styles.rowSub,
                      { color: theme.colors.textTertiary },
                    ]}
                  >
                    支持无 Key 模板，或带 4–6 位 PIN 加密的完整配置
                  </Text>
                </View>
                <Text style={[styles.chev, { color: theme.colors.textTertiary }]}>
                  ›
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setAddMenuOpen(false);
                  router.push('/providers/create');
                }}
                style={styles.row}
              >
                <View style={styles.rowMain}>
                  <Text style={[styles.rowTitle, { color: theme.colors.text }]}>
                    手动自定义服务商
                  </Text>
                  <Text
                    style={[
                      styles.rowSub,
                      { color: theme.colors.textTertiary },
                    ]}
                  >
                    自由配置 OpenAI 兼容 / Anthropic / Gemini 端点
                  </Text>
                </View>
                <Text style={[styles.chev, { color: theme.colors.textTertiary }]}>
                  ›
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* 新对话默认模型与思考深度选择器 */}
      <Modal
        animationType="slide"
        onRequestClose={() => setDefaultPickerOpen(false)}
        transparent
        visible={defaultPickerOpen}
      >
        <Pressable
          onPress={() => setDefaultPickerOpen(false)}
          style={[styles.overlay, { backgroundColor: theme.colors.overlay }]}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[styles.sheet, { backgroundColor: theme.colors.bgGrouped }]}
          >
            <View style={styles.handle} />
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: theme.colors.text }]}>
                选择新对话默认模型
              </Text>
              <Pressable
                hitSlop={8}
                onPress={() => setDefaultPickerOpen(false)}
              >
                <Text
                  style={[
                    styles.closeText,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  关闭
                </Text>
              </Pressable>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled">
              <View
                style={[
                  styles.card,
                  styles.segWrap,
                  {
                    backgroundColor: theme.colors.card,
                    borderColor: theme.colors.cardBorder,
                    marginBottom: spacing.md,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.secLabel,
                    {
                      color: theme.colors.textTertiary,
                      marginBottom: spacing.xs,
                    },
                  ]}
                >
                  新对话默认思考深度
                </Text>
                <SegmentedControl
                  onChange={(effort) => {
                    void setNewChatDefault({ reasoningEffort: effort });
                  }}
                  options={EFFORT_OPTIONS}
                  value={newChatDefault.reasoningEffort}
                />
              </View>

              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: theme.colors.card,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
              >
                {enabledModelCandidates.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text
                      style={[
                        styles.emptyBody,
                        { color: theme.colors.textTertiary, marginBottom: 0 },
                      ]}
                    >
                      暂无可用模型，请先添加并启用服务商及模型。
                    </Text>
                  </View>
                ) : (
                  enabledModelCandidates.map(({ provider, model }, index) => {
                    const selected =
                      activeDefaultSelection?.model.id === model.id;
                    return (
                      <Pressable
                        key={model.id}
                        onPress={() => {
                          if (isCloudModelId(model.id)) {
                            void jarvisHubClient.setSelectedModelId(
                              fromCloudModelId(model.id),
                            );
                          }
                          void setNewChatDefault({ modelId: model.id });
                          setDefaultPickerOpen(false);
                        }}
                        style={[
                          styles.row,
                          index < enabledModelCandidates.length - 1 && {
                            borderBottomColor: theme.colors.separator,
                            borderBottomWidth: StyleSheet.hairlineWidth,
                          },
                        ]}
                      >
                        <View style={styles.rowMain}>
                          <Text
                            style={[
                              styles.rowTitle,
                              { color: theme.colors.text },
                            ]}
                          >
                            {model.displayName}
                          </Text>
                          <Text
                            style={[
                              styles.rowSub,
                              { color: theme.colors.textTertiary },
                            ]}
                          >
                            {`${provider.name} · ${model.apiModelId}`}
                          </Text>
                        </View>
                        {selected ? (
                          <View
                            style={[
                              styles.pill,
                              { backgroundColor: PROVIDER_TEAL_SOFT },
                            ]}
                          >
                            <Text
                              style={[
                                styles.pillText,
                                { color: PROVIDER_TEAL },
                              ]}
                            >
                              当前
                            </Text>
                          </View>
                        ) : null}
                      </Pressable>
                    );
                  })
                )}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      <ShareImportSheet
        onClose={() => setImportSheetOpen(false)}
        onImported={(providerId) => {
          router.push(`/providers/${providerId}`);
        }}
        visible={importSheetOpen}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
    paddingBottom: spacing.xxl,
  },
  secHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    paddingHorizontal: spacing.xs,
  },
  secLabel: {
    ...typography.caption,
    fontWeight: '600',
  },
  secSub: {
    ...typography.caption,
  },
  card: {
    borderRadius: radii.medium,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  segWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  rowMain: {
    flex: 1,
    marginRight: spacing.sm,
    minWidth: 0,
  },
  rowTitleWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  rowTitle: {
    ...typography.subheadline,
    fontWeight: '600',
  },
  rowSub: {
    ...typography.caption,
    marginTop: 2,
  },
  rowRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  pill: {
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  pillText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  dot: {
    borderRadius: 999,
    height: 8,
    width: 8,
  },
  chev: {
    fontSize: 18,
    fontWeight: '600',
  },
  budgetStrip: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  budgetTitle: {
    ...typography.footnote,
    fontWeight: '600',
  },
  budgetSub: {
    ...typography.caption,
    marginTop: 2,
  },
  miniBar: {
    borderRadius: 999,
    height: 5,
    overflow: 'hidden',
    width: 56,
  },
  miniBarFill: {
    borderRadius: 999,
    height: '100%',
  },
  emptyCard: {
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xl,
  },
  emptyTitle: {
    ...typography.subheadline,
    fontWeight: '700',
    marginBottom: spacing.xs,
  },
  emptyBody: {
    ...typography.footnote,
    lineHeight: 19,
    marginBottom: spacing.lg,
    textAlign: 'center',
  },
  emptyBtnRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    width: '100%',
  },
  flexBtn: {
    flex: 1,
  },
  storageHint: {
    ...typography.caption,
    paddingHorizontal: spacing.xs,
  },
  syncWrap: {
    marginTop: spacing.xs,
  },
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: radii.large,
    borderTopRightRadius: radii.large,
    maxHeight: '82%',
    paddingBottom: spacing.xxl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  handle: {
    alignSelf: 'center',
    backgroundColor: '#D1D1D6',
    borderRadius: 999,
    height: 4,
    marginBottom: spacing.md,
    width: 36,
  },
  sheetHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  sheetTitle: {
    ...typography.body,
    fontWeight: '700',
  },
  closeText: {
    ...typography.subheadline,
    fontWeight: '500',
  },
});
