import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Banner, Button, Screen, SegmentedControl } from '@/components/ui';
import type { SegmentedControlOption } from '@/components/ui/SegmentedControl';
import { radii, spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import { formatMicroCny } from '@/services/budget/budgetGuard';
import {
  formatModelPriceSummary,
  getModelParameterStatus,
  modelParameterStatusLabel,
  resolveModelDefaults,
} from '@/services/providers/modelDefaultsResolver';
import { serviceTypeLabel } from '@/services/providers/providerCatalog';
import { useProviderStore } from '@/stores/providerStore';
import type { ModelConfig, ServiceType } from '@/types/provider';
import {
  getSecureStorageFullLabel,
  getSecureStorageName,
} from '@/utils/platformStorageLabel';
import { AddModelCard, type AddModelSubmitPayload } from './AddModelCard';
import { FormTextField } from './components';
import {
  extractModelReasoningTiers,
  formatTokenCountShort,
  ModelTuneSheet,
} from './ModelTuneSheet';
import { ShareExportSheet } from './ProviderShareSheets';
import { useProviderVisualTheme } from './providerTheme';
import {
  type ApiProtocol,
  parseBatchModelIds,
  useProviderForm,
} from './useProviderForm';

const API_PROTOCOL_OPTIONS: readonly SegmentedControlOption<ApiProtocol>[] = [
  { value: 'openai', label: 'OpenAI 兼容' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'gemini', label: 'Gemini' },
];

const SERVICE_TYPE_OPTIONS: readonly SegmentedControlOption<ServiceType>[] = [
  { value: 'pay_as_you_go', label: '按量付费' },
  { value: 'subscription', label: '订阅服务' },
  { value: 'custom', label: '自定义' },
];

const EMPTY_MODELS: readonly ModelConfig[] = [];

export function ProviderEditScreen() {
  const theme = useColorTheme();
  const visual = useProviderVisualTheme();
  const params = useLocalSearchParams<{
    id?: string;
    preset?: string;
    baseUrl?: string;
    importToken?: string;
  }>();
  const routeId = typeof params.id === 'string' ? params.id : 'new';
  const presetParamKey =
    typeof params.preset === 'string' ? params.preset : null;
  const paramBaseUrl =
    typeof params.baseUrl === 'string' && params.baseUrl.length > 0
      ? params.baseUrl
      : null;

  const models = useProviderStore(
    (state) => state.modelsByProvider[routeId] ?? EMPTY_MODELS,
  );
  const pricesByModel = useProviderStore((state) => state.pricesByModel);
  const keyStatus = useProviderStore((state) => state.keyStatus[routeId]);
  const isTesting = useProviderStore((state) => state.isTesting[routeId] ?? false);
  const lastTest = useProviderStore((state) => state.lastTest[routeId]);
  const isSaving = useProviderStore((state) => state.isSaving);
  const storeError = useProviderStore((state) => state.error);

  const hydrate = useProviderStore((state) => state.hydrate);
  const deleteProviderAction = useProviderStore((state) => state.deleteProvider);
  const saveModelAction = useProviderStore((state) => state.saveModel);
  const deleteModelAction = useProviderStore((state) => state.deleteModel);
  const fetchModelsForProvider = useProviderStore(
    (state) => state.fetchModelsForProvider,
  );
  const importModelIds = useProviderStore((state) => state.importModelIds);
  const testConnectionAction = useProviderStore((state) => state.testConnection);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const form = useProviderForm({
    routeId,
    presetParamKey,
    paramBaseUrl,
    importTokenFlag: params.importToken === '1',
  });

  const [modelSearch, setModelSearch] = useState('');
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchNotice, setFetchNotice] = useState<string | null>(null);
  const [fetchedPickerOpen, setFetchedPickerOpen] = useState(false);
  const [fetchedCandidates, setFetchedCandidates] = useState<string[]>([]);
  const [selectedFetchedIds, setSelectedFetchedIds] = useState<Record<string, boolean>>({});
  const [fetchedProviderId, setFetchedProviderId] = useState<string | null>(null);

  const [manualAddOpen, setManualAddOpen] = useState(false);
  const [manualAddNotice, setManualAddNotice] = useState<string | null>(null);
  const [tuningModel, setTuningModel] = useState<ModelConfig | null>(null);
  const [shareOpen, setShareOpen] = useState(false);

  const displayedSourceModels = form.isCreate ? form.draftPresetModels : models;

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (q.length === 0) {
      return displayedSourceModels;
    }
    return displayedSourceModels.filter(
      (m) =>
        m.displayName.toLowerCase().includes(q) ||
        m.apiModelId.toLowerCase().includes(q),
    );
  }, [displayedSourceModels, modelSearch]);

  const enabledModelCount = useMemo(
    () => displayedSourceModels.filter((m) => m.enabled).length,
    [displayedSourceModels],
  );

  const handleFetchModels = async () => {
    form.setFormError(null);
    setFetchNotice(null);
    setFetchingModels(true);

    if (form.isCreate) {
      const res = await form.fetchDraftModels();
      setFetchingModels(false);
      if (!res.ok) {
        setFetchNotice(`拉取失败：${res.message}`);
        return;
      }
      const existingIds = new Set(
        form.draftPresetModels.map((m) => m.apiModelId.trim()),
      );
      const freshIds = res.modelIds.filter((id) => !existingIds.has(id.trim()));
      if (freshIds.length === 0) {
        setFetchNotice(
          `已校验 /models（共 ${res.modelIds.length} 个模型，均已在列表中）。`,
        );
        return;
      }
      const initialSelected: Record<string, boolean> = {};
      for (const id of freshIds) {
        initialSelected[id] = true;
      }
      setFetchedProviderId(null);
      setFetchedCandidates(freshIds);
      setSelectedFetchedIds(initialSelected);
      setFetchedPickerOpen(true);
      return;
    }

    const savedId = await form.persistProvider();
    if (savedId === null) {
      setFetchingModels(false);
      return;
    }
    const res = await fetchModelsForProvider(savedId);
    setFetchingModels(false);
    if (!res.ok) {
      setFetchNotice(`拉取失败：${res.message}`);
      return;
    }
    const existingIds = new Set(models.map((m) => m.apiModelId.trim()));
    const freshIds = res.modelIds.filter((id) => !existingIds.has(id.trim()));
    if (freshIds.length === 0) {
      setFetchNotice(
        `已校验 /models（共 ${res.modelIds.length} 个模型，均已存在；已有微调配置已保留）。`,
      );
      return;
    }
    const initialSelected: Record<string, boolean> = {};
    for (const id of freshIds) {
      initialSelected[id] = true;
    }
    setFetchedProviderId(savedId);
    setFetchedCandidates(freshIds);
    setSelectedFetchedIds(initialSelected);
    setFetchedPickerOpen(true);
  };

  const handleConfirmFetchedModels = async () => {
    const chosen = fetchedCandidates.filter((id) => selectedFetchedIds[id] === true);
    setFetchedPickerOpen(false);
    if (chosen.length === 0) {
      return;
    }
    if (form.isCreate || fetchedProviderId === null) {
      const added = form.addDraftPresetModels(chosen.join('\n'));
      setFetchNotice(
        added > 0
          ? `已勾选添加 ${added} 个模型，并自动套用默认参数。`
          : '所选模型已存在，未重复添加。',
      );
      return;
    }
    const added = await importModelIds(fetchedProviderId, chosen);
    setFetchNotice(
      added > 0
        ? `已新增 ${added} 个模型并自动套用默认参数（已有微调配置已保留）。`
        : '所选模型均已存在；已有微调配置已保留。',
    );
  };

  const handleSingleAddModel = async (payload: AddModelSubmitPayload) => {
    form.setFormError(null);
    setManualAddNotice(null);

    if (form.isCreate) {
      const added = form.addDraftCustomModel(payload);
      setManualAddOpen(false);
      setManualAddNotice(
        added ? '已添加到模型列表。' : '该模型 ID 已存在，未重复添加。',
      );
      return;
    }

    const exists = models.some(
      (m) => m.apiModelId.trim() === payload.apiModelId.trim(),
    );
    if (exists) {
      setManualAddNotice('该模型 ID 已存在，未重复添加。');
      return;
    }

    const ok = await saveModelAction(
      {
        providerId: routeId,
        apiModelId: payload.apiModelId,
        displayName: payload.displayName,
        roleTag: null,
        enabled: true,
        contextWindowTokens: payload.contextWindowTokens,
        maxOutputTokens: payload.maxOutputTokens,
        maxTokensField: 'max_tokens',
        thinkingMode: payload.reasoning ? 'enabled' : 'omit',
        supportsTemperature: !payload.reasoning,
        supportsImages: payload.supportsImages,
        supportsTools: true,
        reasoningOptions: payload.reasoning
          ? [{ type: 'toggle' as const }]
          : null,
        metadataSource: payload.metadataSource,
        isUserModified: payload.isUserModified,
        firstReplyDelayMs: 60000,
        idleTimeoutMs: 45000,
      },
      payload.priceInput,
    );

    if (ok) {
      setManualAddOpen(false);
      setManualAddNotice('已添加模型并默认启用。');
    }
  };

  const handleBatchAddModels = async (rawIds: string) => {
    form.setFormError(null);
    setManualAddNotice(null);
    const parsedIds = parseBatchModelIds(rawIds);
    if (parsedIds.length === 0) {
      form.setFormError('请填写至少一个 Model ID。');
      return;
    }

    if (form.isCreate) {
      const added = form.addDraftPresetModels(rawIds);
      setManualAddOpen(false);
      setManualAddNotice(
        added > 0
          ? added === 1
            ? '已添加到模型列表。'
            : `已批量添加 ${added} 个模型并套用默认参数。`
          : '输入的模型 ID 已全部存在，未重复添加。',
      );
      return;
    }

    const added = await importModelIds(routeId, parsedIds);
    setManualAddOpen(false);
    setManualAddNotice(
      added > 0
        ? added === 1
          ? '已添加模型并默认启用。'
          : `已批量添加 ${added} 个模型并自动套用默认参数。`
        : '输入的模型 ID 已全部存在，未重复添加。',
    );
  };

  const handleToggleModelEnabled = async (model: ModelConfig, next: boolean) => {
    if (form.isCreate) {
      form.togglePresetModel(model.id);
      return;
    }
    await saveModelAction(
      {
        ...model,
        enabled: next,
        isUserModified: model.isUserModified,
      },
      null,
    );
  };

  const handleRunTest = async (mode: 'models_first' | 'real_chat') => {
    form.setFormError(null);
    if (form.isCreate) {
      form.setFormError('请先保存配置，再执行连接测试。');
      return;
    }
    const targetModel =
      models.find((item) => pricesByModel[item.id] !== null) ?? models[0];
    if (mode === 'real_chat' && targetModel === undefined) {
      form.setFormError('请先添加一个模型，再执行真实对话探测。');
      return;
    }
    const savedId = await form.persistProvider();
    if (savedId === null) {
      return;
    }
    await testConnectionAction(savedId, targetModel?.id, { mode });
  };

  const confirmDelete = () => {
    if (form.isCreate) {
      return;
    }
    Alert.alert(
      '删除服务商',
      `删除 ${form.name || form.provider?.name || '该服务商'}？模型与价格配置一并删除；对应 API Key 将同步从 ${getSecureStorageName()} 清除。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            void deleteProviderAction(routeId).then(() => {
              router.back();
            });
          },
        },
      ],
    );
  };

  const screenTitle = form.isCreate
    ? '添加服务商'
    : form.provider?.name ?? '渠道配置';

  const modelSectionTitle =
    form.isCreate && form.catalogEntry !== null
      ? `预设模型（已选 ${enabledModelCount}/${displayedSourceModels.length}）`
      : `模型列表（${enabledModelCount} / ${displayedSourceModels.length}）`;

  const selectedFetchedCount = fetchedCandidates.filter(
    (id) => selectedFetchedIds[id] === true,
  ).length;

  return (
    <>
      <Stack.Screen options={{ title: screenTitle }} />
      <Screen
        contentContainerStyle={{ backgroundColor: visual.canvasBg }}
        subtitle="仅需 Base URL 与 API Key · 密钥加密保存于本机安全存储"
        title={screenTitle}
      >
        <View style={styles.container}>
          {form.formError !== null ? (
            <Banner message={form.formError} title="无法保存" variant="warning" />
          ) : null}
          {storeError !== null && form.formError === null ? (
            <Banner message={storeError} title="提示" variant="warning" />
          ) : null}

          {/* Screen 1：连接信息卡片 */}
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: theme.colors.textTertiary }]}>
              连接信息
            </Text>
            <View
              style={[
                styles.pill,
                { backgroundColor: visual.accentSoft },
              ]}
            >
              <Text
                style={[styles.pillText, { color: visual.accent }]}
              >
                {serviceTypeLabel(form.serviceType)}
              </Text>
            </View>
          </View>

          <View
            style={[
              styles.card,
              {
                backgroundColor: visual.cardBg,
                borderColor: visual.cardBorder,
                borderRadius: visual.cardRadius,
              },
            ]}
          >
            {/* 必填 1：接口地址 (Base URL) */}
            <FormTextField
              hint={
                form.urlNorm.deduplicated
                  ? `已检测到重复后缀，保存时自动规范为：${form.urlNorm.normalized}`
                  : form.urlNorm.preserveExact
                    ? '检测到末尾 # ：将按原样请求，不自动拼接路径。'
                    : '必填 · 支持 OpenAI 兼容接口地址，自动规范重复后缀'
              }
              keyboardType="url"
              label="Base URL"
              onChangeText={form.handleBaseUrlChange}
              placeholder="https://api.example.com/v1"
              value={form.baseUrl}
            />

            {/* 必填 2：API Key */}
            <View
              style={[
                styles.blockField,
                { borderBottomColor: theme.colors.separator },
              ]}
            >
              <View style={styles.labelRow}>
                <Text
                  style={[
                    styles.fieldLabel,
                    { color: theme.colors.textTertiary },
                  ]}
                >
                  API Key
                </Text>
                <Text
                  style={[
                    styles.protoHint,
                    {
                      color:
                        keyStatus?.saved === true
                          ? visual.accent
                          : theme.colors.warning,
                    },
                  ]}
                >
                  {keyStatus?.saved === true
                    ? `已保存 ${keyStatus.maskedTail ?? '••••'}`
                    : '必填'}
                </Text>
              </View>
              <TextInput
                accessibilityLabel="API Key"
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={form.setApiKeyInput}
                placeholder={
                  keyStatus?.saved === true
                    ? '留空沿用已保存密钥，不会清空'
                    : '粘贴服务商控制台生成的 API Key'
                }
                placeholderTextColor={theme.colors.textTertiary}
                secureTextEntry
                style={[
                  styles.input,
                  {
                    backgroundColor: theme.colors.controlBg,
                    borderColor: theme.colors.separator,
                    color: theme.colors.text,
                  },
                ]}
                value={form.apiKeyInput}
              />
              <Text
                style={[styles.hintText, { color: theme.colors.textTertiary, paddingHorizontal: 0 }]}
              >
                {keyStatus?.saved === true
                  ? `留空沿用已保存密钥 · 加密存于 ${getSecureStorageFullLabel()}`
                  : `加密存于 ${getSecureStorageFullLabel()}，不会写入普通数据库或日志。`}
              </Text>
            </View>

            {/* 可选：名称（留空自动取域名） */}
            <FormTextField
              hint="选填，留空自动取 Base URL 域名"
              label="名称"
              onChangeText={form.setName}
              placeholder="例如：OpenRouter / DeepSeek"
              value={form.name}
            />

            {/* 协议分段 */}
            <View
              style={[
                styles.blockField,
                { borderBottomColor: theme.colors.separator },
              ]}
            >
              <View style={styles.labelRow}>
                <Text
                  style={[
                    styles.fieldLabel,
                    { color: theme.colors.textTertiary },
                  ]}
                >
                  API 类型 / 协议
                </Text>
                <Text style={[styles.protoHint, { color: visual.accent }]}>
                  {form.protocolLockedByUser ? '已手动锁定' : '随地址自动匹配'}
                </Text>
              </View>
              <SegmentedControl
                onChange={form.handleSelectProtocol}
                options={API_PROTOCOL_OPTIONS}
                value={form.apiProtocol}
              />
            </View>

            {/* 高级选项折叠 */}
            <Pressable
              onPress={() => form.setShowAdvanced((v) => !v)}
              style={styles.advHeader}
            >
              <Text style={[styles.advTitle, { color: theme.colors.text }]}>
                高级选项（路径 / 计费 / 会话头 / HTTP）
              </Text>
              <Text
                style={[styles.advAction, { color: theme.colors.textSecondary }]}
              >
                {form.showAdvanced ? '收起' : '展开 ›'}
              </Text>
            </Pressable>

            {form.showAdvanced ? (
              <View
                style={[
                  styles.advBody,
                  {
                    backgroundColor: theme.colors.bgSecondary,
                    borderTopColor: theme.colors.separator,
                  },
                ]}
              >
                <View
                  style={[
                    styles.blockField,
                    { borderBottomColor: theme.colors.separator },
                  ]}
                >
                  <Text
                    style={[
                      styles.fieldLabel,
                      { color: theme.colors.textTertiary, marginBottom: spacing.xs },
                    ]}
                  >
                    计费类型
                  </Text>
                  <SegmentedControl
                    onChange={form.setServiceType}
                    options={SERVICE_TYPE_OPTIONS}
                    value={form.serviceType}
                  />
                </View>

                <FormTextField
                  label="Chat Completions 路径"
                  onChangeText={form.setChatPath}
                  placeholder="/chat/completions"
                  value={form.chatPath}
                />

                <FormTextField
                  label="Models 路径"
                  onChangeText={form.setModelsPath}
                  placeholder="/models"
                  value={form.modelsPath}
                />

                <FormTextField
                  hint="如 OpenCode Go 的 x-opencode-session（选填）。"
                  label="会话头透传"
                  onChangeText={form.setSessionHeader}
                  placeholder="例如 x-opencode-session"
                  value={form.sessionHeader}
                />

                <View style={styles.switchRow}>
                  <View style={styles.switchTextWrap}>
                    <Text
                      style={[styles.switchTitle, { color: theme.colors.text }]}
                    >
                      允许 HTTP（非 HTTPS）
                    </Text>
                    <Text
                      style={[
                        styles.switchSub,
                        { color: theme.colors.textTertiary },
                      ]}
                    >
                      仅限本地或局域网网关，默认仅允许 HTTPS
                    </Text>
                  </View>
                  <Switch
                    accessibilityLabel="允许 HTTP（非 HTTPS）"
                    onValueChange={form.setAllowInsecureHttp}
                    thumbColor="#FFFFFF"
                    trackColor={{ false: '#D1D1D6', true: '#111111' }}
                    value={form.allowInsecureHttp}
                  />
                </View>
              </View>
            ) : null}
          </View>

          {/* 一键拉取可用模型（推荐） */}
          <Pressable
            disabled={fetchingModels || isSaving}
            onPress={() => void handleFetchModels()}
            style={[
              styles.fetchBanner,
              {
                backgroundColor: visual.cardBg,
                borderColor: visual.cardBorder,
                borderRadius: visual.cardRadius,
              },
              (fetchingModels || isSaving) && { opacity: 0.6 },
            ]}
            testID="provider-fetch-models-btn"
          >
            <View style={styles.fetchBannerTextWrap}>
              <Text style={[styles.fetchBannerTitle, { color: visual.textPrimary }]}>
                {fetchingModels ? '正在拉取可用模型…' : '一键拉取可用模型（推荐）'}
              </Text>
              <Text style={[styles.fetchBannerSub, { color: visual.textSecondary }]}>
                自动读取 /models 列表，勾选后自动套用默认参数
              </Text>
            </View>
            <View style={[styles.fetchPill, { backgroundColor: visual.primaryBg }]}>
              <Text style={[styles.fetchPillText, { color: visual.primaryText }]}>
                {fetchingModels ? '拉取中' : '拉取'}
              </Text>
            </View>
          </Pressable>

          {/* Screen 2 & 3：模型列表与添加入口 */}
          <View style={styles.sectionHeader}>
            <Text
              style={[
                styles.sectionTitle,
                { color: theme.colors.textTertiary },
              ]}
            >
              {modelSectionTitle}
            </Text>
            <Pressable
              onPress={() => {
                setManualAddOpen((v) => !v);
                setManualAddNotice(null);
              }}
              style={[
                styles.smallBtn,
                {
                  backgroundColor: visual.cardBg,
                  borderColor: visual.cardBorder,
                },
              ]}
              testID="provider-manual-add-model-btn"
            >
              <Text
                style={[
                  styles.smallBtnText,
                  { color: visual.accent },
                ]}
              >
                + 手动添加
              </Text>
            </Pressable>
          </View>

          {fetchNotice !== null ? (
            <Banner message={fetchNotice} title="模型拉取" variant="info" />
          ) : null}
          {manualAddNotice !== null ? (
            <Banner message={manualAddNotice} title="添加模型" variant="success" />
          ) : null}

          {manualAddOpen ? (
            <AddModelCard
              isSaving={isSaving}
              onCancel={() => setManualAddOpen(false)}
              onSubmitBatch={handleBatchAddModels}
              onSubmitSingle={handleSingleAddModel}
            />
          ) : null}

          <View
            style={[
              styles.card,
              {
                backgroundColor: visual.cardBg,
                borderColor: visual.cardBorder,
                borderRadius: visual.cardRadius,
              },
            ]}
          >
            {displayedSourceModels.length > 3 || modelSearch.length > 0 ? (
              <View
                style={[
                  styles.searchBox,
                  { borderBottomColor: theme.colors.separator },
                ]}
              >
                <TextInput
                  onChangeText={setModelSearch}
                  placeholder="筛选模型 ID 或名称..."
                  placeholderTextColor={theme.colors.textTertiary}
                  style={[
                    styles.searchInput,
                    {
                      backgroundColor: theme.colors.controlBg,
                      color: theme.colors.text,
                    },
                  ]}
                  value={modelSearch}
                />
              </View>
            ) : null}

            {filteredModels.length === 0 ? (
              <View style={styles.emptyModels}>
                <Text
                  style={[
                    styles.emptyModelsText,
                    { color: theme.colors.textTertiary },
                  ]}
                >
                  暂无模型，点击上方「一键拉取可用模型」或「+ 手动添加」。
                </Text>
              </View>
            ) : (
              filteredModels.map((model, index) => {
                const tiers = extractModelReasoningTiers(model);
                const showSeparateId = model.displayName !== model.apiModelId;
                const paramStatus = getModelParameterStatus(model);
                const statusTone = visual.statusTones[paramStatus];
                const activePrice = form.isCreate
                  ? form.getDraftPrice(model.id)
                  : (pricesByModel[model.id] ?? null);
                const priceSummary = formatModelPriceSummary(activePrice);

                return (
                  <Pressable
                    key={model.id}
                    onPress={() => setTuningModel(model)}
                    style={[
                      styles.modelRow,
                      index < filteredModels.length - 1 && {
                        borderBottomColor: theme.colors.separator,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                      },
                    ]}
                    testID={`provider-model-row-${model.apiModelId}`}
                  >
                    <View style={styles.modelMain}>
                      <View style={styles.modelTitleRow}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.modelTitle,
                            { color: theme.colors.text },
                          ]}
                        >
                          {model.displayName}
                        </Text>
                        <View
                          style={[
                            styles.statusPill,
                            {
                              backgroundColor: statusTone.bg,
                              borderColor: statusTone.border,
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.statusDot,
                              { backgroundColor: statusTone.dot },
                            ]}
                          />
                          <Text
                            style={[
                              styles.statusPillText,
                              { color: statusTone.text },
                            ]}
                          >
                            {modelParameterStatusLabel(paramStatus)}
                          </Text>
                        </View>
                      </View>
                      {showSeparateId ? (
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.modelIdSub,
                            { color: theme.colors.textTertiary },
                          ]}
                        >
                          {model.apiModelId}
                        </Text>
                      ) : null}
                      <View style={styles.tagRow}>
                        <View
                          style={[
                            styles.tag,
                            { backgroundColor: theme.colors.controlBg },
                          ]}
                        >
                          <Text
                            style={[
                              styles.tagText,
                              { color: theme.colors.textSecondary },
                            ]}
                          >
                            {formatTokenCountShort(model.contextWindowTokens)}
                          </Text>
                        </View>
                        {priceSummary !== null ? (
                          <View
                            style={[
                              styles.tag,
                              { backgroundColor: theme.colors.controlBg },
                            ]}
                          >
                            <Text
                              style={[
                                styles.tagText,
                                { color: theme.colors.textSecondary },
                              ]}
                            >
                              {priceSummary}
                            </Text>
                          </View>
                        ) : null}
                        {model.supportsImages ? (
                          <View
                            style={[
                              styles.tag,
                              { backgroundColor: theme.colors.controlBg },
                            ]}
                          >
                            <Text
                              style={[
                                styles.tagText,
                                { color: theme.colors.textSecondary },
                              ]}
                            >
                              识图
                            </Text>
                          </View>
                        ) : null}
                        {tiers.length > 0 ? (
                          <View
                            style={[
                              styles.tag,
                              { backgroundColor: visual.accentSoft },
                            ]}
                          >
                            <Text
                              style={[
                                styles.tagText,
                                { color: visual.accent },
                              ]}
                            >
                              {`思考(${tiers.length}档)`}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </View>

                    <View style={styles.modelRight}>
                      <Switch
                        accessibilityLabel={
                          form.isCreate
                            ? `选择 ${model.displayName}`
                            : `启用 ${model.displayName}`
                        }
                        onValueChange={(next) =>
                          void handleToggleModelEnabled(model, next)
                        }
                        thumbColor="#FFFFFF"
                        trackColor={{ false: '#D1D1D6', true: visual.accent }}
                        value={model.enabled}
                      />
                      <Text
                        style={[
                          styles.chev,
                          { color: theme.colors.textTertiary },
                        ]}
                      >
                        ›
                      </Text>
                    </View>
                  </Pressable>
                );
              })
            )}
          </View>
          <Text
            style={[styles.hintText, { color: theme.colors.textTertiary }]}
          >
            点击任意模型行，可查看参数摘要、调整上下文与单价或一键恢复默认。
          </Text>

          {/* 卡片 3：测试与分享 */}
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: theme.colors.textTertiary }]}>
              连接测试与分享
            </Text>
          </View>
          <View
            style={[
              styles.card,
              styles.cardPad,
              {
                backgroundColor: visual.cardBg,
                borderColor: visual.cardBorder,
                borderRadius: visual.cardRadius,
              },
            ]}
          >
            <View style={styles.inlineBtnRowNoPad}>
              <Pressable
                disabled={isTesting || isSaving}
                onPress={() => void handleRunTest('models_first')}
                style={[
                  styles.tealBtn,
                  { backgroundColor: visual.primaryBg },
                  (isTesting || isSaving) && { opacity: 0.6 },
                ]}
                testID="provider-test-zero-token-btn"
              >
                <Text style={[styles.tealBtnText, { color: visual.primaryText }]}>
                  {isTesting ? '探测中…' : '测试连接（零 Token）'}
                </Text>
              </Pressable>

              {!form.isCreate && form.provider !== undefined ? (
                <Pressable
                  onPress={() => setShareOpen(true)}
                  style={[
                    styles.outlineBtn,
                    {
                      backgroundColor: visual.cardBg,
                      borderColor: visual.cardBorder,
                    },
                  ]}
                  testID="provider-share-btn"
                >
                  <Text
                    style={[
                      styles.outlineBtnText,
                      { color: theme.colors.text },
                    ]}
                  >
                    分享口令
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {lastTest !== undefined && lastTest.state !== 'running' ? (
              <View
                style={[
                  styles.testResultBox,
                  {
                    backgroundColor:
                      lastTest.state === 'success'
                        ? visual.accentSoft
                        : theme.colors.bgSecondary,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.testResultTitle,
                    {
                      color:
                        lastTest.state === 'success'
                          ? visual.accent
                          : theme.colors.danger,
                    },
                  ]}
                >
                  {lastTest.state === 'success'
                    ? lastTest.costMicroCny === 0 && lastTest.usage === null
                      ? `✓ 连接正常（/models · ${lastTest.latencyMs}ms · 消耗 0 Token）`
                      : `✓ 真实探测完成（${lastTest.latencyMs}ms · ${formatMicroCny(lastTest.costMicroCny)}）`
                    : `✕ 连接失败：${lastTest.message}`}
                </Text>
              </View>
            ) : null}

            <View style={styles.probeRow}>
              <Text
                style={[styles.probeHint, { color: theme.colors.textTertiary }]}
              >
                优先调用 /models 接口，不消耗预算
              </Text>
              {!form.isCreate && models.length > 0 ? (
                <Pressable
                  disabled={isTesting || isSaving}
                  onPress={() => void handleRunTest('real_chat')}
                >
                  <Text
                    style={[
                      styles.probeLink,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    真实对话探测 ›
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          <View style={styles.footerActions}>
            <Pressable
              disabled={isSaving}
              onPress={() => {
                void form.persistProvider();
              }}
              style={[
                styles.saveFooterBtn,
                { backgroundColor: visual.primaryBg },
                isSaving && { opacity: 0.6 },
              ]}
              testID="provider-save-btn"
            >
              <Text style={[styles.saveFooterText, { color: visual.primaryText }]}>
                {form.isCreate ? '保存配置' : '保存修改'}
              </Text>
            </Pressable>
            {!form.isCreate ? (
              <Button
                onPress={confirmDelete}
                title="删除服务商"
                variant="danger"
              />
            ) : null}
          </View>
        </View>
      </Screen>

      {/* 拉取可用模型勾选弹窗 */}
      <Modal
        animationType="slide"
        onRequestClose={() => setFetchedPickerOpen(false)}
        transparent
        visible={fetchedPickerOpen}
      >
        <Pressable
          onPress={() => setFetchedPickerOpen(false)}
          style={[styles.overlay, { backgroundColor: theme.colors.overlay }]}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[styles.sheet, { backgroundColor: visual.canvasBg }]}
          >
            <View style={styles.handle} />
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: theme.colors.text }]}>
                {`选择要添加的模型（${selectedFetchedCount}/${fetchedCandidates.length}）`}
              </Text>
              <Pressable hitSlop={8} onPress={() => setFetchedPickerOpen(false)}>
                <Text
                  style={[
                    styles.sheetClose,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  取消
                </Text>
              </Pressable>
            </View>
            <ScrollView style={styles.fetchedList}>
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: visual.cardBg,
                    borderColor: visual.cardBorder,
                    borderRadius: visual.cardRadius,
                  },
                ]}
              >
                {fetchedCandidates.map((id, idx) => {
                  const defaults = resolveModelDefaults(id);
                  const checked = selectedFetchedIds[id] === true;
                  const tone =
                    visual.statusTones[defaults.matched ? 'preset' : 'fallback'];
                  return (
                    <Pressable
                      key={id}
                      onPress={() =>
                        setSelectedFetchedIds((prev) => ({
                          ...prev,
                          [id]: !checked,
                        }))
                      }
                      style={[
                        styles.fetchedRow,
                        idx < fetchedCandidates.length - 1 && {
                          borderBottomColor: theme.colors.separator,
                          borderBottomWidth: StyleSheet.hairlineWidth,
                        },
                      ]}
                    >
                      <View style={styles.fetchedMain}>
                        <Text
                          numberOfLines={1}
                          style={[styles.modelTitle, { color: theme.colors.text }]}
                        >
                          {id}
                        </Text>
                        <Text
                          style={[
                            styles.fetchedSub,
                            { color: theme.colors.textSecondary },
                          ]}
                        >
                          {(() => {
                            const fetchedPrice = formatModelPriceSummary(defaults.price);
                            return `${defaults.matched ? '匹配预设' : '安全兜底'} · ${formatTokenCountShort(
                              defaults.contextWindowTokens,
                            )}${fetchedPrice !== null ? ` · ${fetchedPrice}` : ''}`;
                          })()}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.statusPill,
                          {
                            backgroundColor: checked ? tone.bg : theme.colors.controlBg,
                            borderColor: checked ? tone.border : theme.colors.separator,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            { color: checked ? tone.text : theme.colors.textTertiary },
                          ]}
                        >
                          {checked ? '已选' : '未选'}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
            <Pressable
              disabled={selectedFetchedCount === 0}
              onPress={() => void handleConfirmFetchedModels()}
              style={[
                styles.saveFooterBtn,
                { backgroundColor: visual.primaryBg, marginTop: spacing.md },
                selectedFetchedCount === 0 && { opacity: 0.5 },
              ]}
              testID="confirm-fetched-models-btn"
            >
              <Text style={[styles.saveFooterText, { color: visual.primaryText }]}>
                {`添加所选模型 (${selectedFetchedCount})`}
              </Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <ModelTuneSheet
        activePrice={
          tuningModel === null
            ? null
            : form.isCreate
              ? form.getDraftPrice(tuningModel.id)
              : (pricesByModel[tuningModel.id] ?? null)
        }
        existingModelIds={displayedSourceModels.map((m) => m.apiModelId)}
        model={tuningModel}
        onClose={() => setTuningModel(null)}
        onDelete={(target) => {
          setTuningModel(null);
          if (form.isCreate) {
            form.removeDraftPresetModel(target.id);
          } else {
            void deleteModelAction(routeId, target.id);
          }
        }}
        onSave={async (updated, priceInput) => {
          if (form.isCreate) {
            form.updateDraftPresetModel(updated, priceInput);
            return true;
          }
          const ok = await saveModelAction(updated, priceInput ?? null);
          return ok;
        }}
        visible={tuningModel !== null}
      />

      <ShareExportSheet
        apiProtocol={form.apiProtocol}
        baseUrl={form.baseUrl}
        chatPath={form.chatPath}
        models={models}
        modelsPath={form.modelsPath}
        onClose={() => setShareOpen(false)}
        presetKey={form.presetKey}
        provider={form.provider ?? null}
        providerName={form.name}
        serviceType={form.serviceType}
        visible={shareOpen}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
    paddingBottom: spacing.xxl,
    paddingHorizontal: spacing.lg,
  },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    paddingHorizontal: spacing.xs,
  },
  sectionTitle: {
    ...typography.caption,
    fontWeight: '600',
  },
  pill: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pillText: {
    ...typography.caption,
    fontWeight: '600',
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  cardPad: {
    padding: spacing.md,
  },
  blockField: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  labelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  fieldLabel: {
    ...typography.caption,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  protoHint: {
    ...typography.caption,
    fontWeight: '600',
  },
  input: {
    borderRadius: radii.small,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: 14,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  hintText: {
    ...typography.caption,
    paddingHorizontal: spacing.xs,
  },
  advHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  advTitle: {
    ...typography.footnote,
    fontWeight: '600',
  },
  advAction: {
    ...typography.footnote,
  },
  advBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  switchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  switchTextWrap: {
    flex: 1,
    marginRight: spacing.md,
  },
  switchTitle: {
    ...typography.footnote,
    fontWeight: '600',
  },
  switchSub: {
    ...typography.caption,
    marginTop: 2,
  },
  fetchBanner: {
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  fetchBannerTextWrap: {
    flex: 1,
    marginRight: spacing.sm,
  },
  fetchBannerTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  fetchBannerSub: {
    fontSize: 12,
    marginTop: 2,
  },
  fetchPill: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  fetchPillText: {
    fontSize: 13,
    fontWeight: '600',
  },
  smallBtn: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  smallBtnText: {
    ...typography.caption,
    fontWeight: '600',
  },
  inlineBtnRowNoPad: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  searchBox: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    padding: spacing.sm,
  },
  searchInput: {
    borderRadius: radii.small,
    fontSize: 13,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
  },
  emptyModels: {
    padding: spacing.lg,
  },
  emptyModelsText: {
    ...typography.footnote,
    textAlign: 'center',
  },
  modelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  modelMain: {
    flex: 1,
    marginRight: spacing.sm,
    minWidth: 0,
  },
  modelTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  modelTitle: {
    ...typography.subheadline,
    flexShrink: 1,
    fontWeight: '600',
  },
  statusPill: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  statusDot: {
    borderRadius: 999,
    height: 5,
    width: 5,
  },
  statusPillText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  modelIdSub: {
    ...typography.caption,
    fontFamily: 'monospace',
    marginTop: 2,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 5,
  },
  tag: {
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  tagText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  modelRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  chev: {
    fontSize: 18,
    fontWeight: '600',
  },
  tealBtn: {
    alignItems: 'center',
    borderRadius: 999,
    flex: 1.4,
    justifyContent: 'center',
    paddingVertical: 11,
  },
  tealBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  outlineBtn: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 11,
  },
  outlineBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  testResultBox: {
    borderRadius: radii.small,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  testResultTitle: {
    ...typography.caption,
    fontWeight: '600',
  },
  probeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  probeHint: {
    ...typography.caption,
  },
  probeLink: {
    ...typography.caption,
    fontWeight: '600',
  },
  footerActions: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  saveFooterBtn: {
    alignItems: 'center',
    borderRadius: 999,
    justifyContent: 'center',
    paddingVertical: 14,
  },
  saveFooterText: {
    fontSize: 15,
    fontWeight: '700',
  },
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: radii.large,
    borderTopRightRadius: radii.large,
    maxHeight: '78%',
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
  sheetClose: {
    ...typography.subheadline,
    fontWeight: '500',
  },
  fetchedList: {
    maxHeight: 360,
  },
  fetchedRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  fetchedMain: {
    flex: 1,
    minWidth: 0,
  },
  fetchedSub: {
    ...typography.caption,
    marginTop: 2,
  },
});
