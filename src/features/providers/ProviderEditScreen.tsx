import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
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
import { serviceTypeLabel } from '@/services/providers/providerCatalog';
import { useProviderStore } from '@/stores/providerStore';
import type { ModelConfig, ServiceType } from '@/types/provider';
import {
  getSecureStorageFullLabel,
  getSecureStorageName,
} from '@/utils/platformStorageLabel';
import { FormTextField } from './components';
import {
  extractModelReasoningTiers,
  formatTokenCountShort,
  ModelTuneSheet,
  PROVIDER_TEAL,
  PROVIDER_TEAL_SOFT,
} from './ModelTuneSheet';
import { ShareExportSheet } from './ProviderShareSheets';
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
  const [manualAddOpen, setManualAddOpen] = useState(false);
  const [manualModelId, setManualModelId] = useState('');
  const [manualDisplayName, setManualDisplayName] = useState('');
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

  const parsedManualBatchIds = useMemo(
    () => parseBatchModelIds(manualModelId),
    [manualModelId],
  );

  const handleFetchModels = async () => {
    form.setFormError(null);
    setFetchNotice(null);
    if (form.isCreate) {
      form.setFormError('请先保存配置，再获取模型列表。');
      return;
    }
    setFetchingModels(true);
    const savedId = await form.persistProvider();
    if (savedId === null) {
      setFetchingModels(false);
      return;
    }
    const res = await fetchModelsForProvider(savedId);
    if (!res.ok) {
      setFetchingModels(false);
      setFetchNotice(`获取失败：${res.message}`);
      return;
    }
    const added = await importModelIds(savedId, res.modelIds);
    setFetchingModels(false);
    setFetchNotice(
      added > 0
        ? `已通过 /models 拉取并新增 ${added} 个模型（保留已有微调配置，零 Token 消耗）。`
        : `已校验 /models（共 ${res.modelIds.length} 个模型，均已存在；已有微调配置已保留）。`,
    );
  };

  const handleManualAddModel = async () => {
    form.setFormError(null);
    setManualAddNotice(null);
    const parsedIds = parseBatchModelIds(manualModelId);
    if (parsedIds.length === 0) {
      form.setFormError('请填写至少一个 Model ID。');
      return;
    }

    // 创建态：直接添加到预设草稿列表，随保存配置一并落库
    if (form.isCreate) {
      const added = form.addDraftPresetModels(
        manualModelId,
        parsedIds.length === 1 ? manualDisplayName : undefined,
      );
      setManualModelId('');
      setManualDisplayName('');
      setManualAddOpen(false);
      if (added > 0) {
        setManualAddNotice(
          added === 1 ? '已添加到草稿列表。' : `已批量添加 ${added} 个模型到草稿列表。`,
        );
      } else {
        setManualAddNotice('输入的模型 ID 已全部存在，未重复添加。');
      }
      return;
    }

    // 编辑态：去重后逐个持久化到 SQLite，默认勾选启用
    const existingIds = new Set(models.map((m) => m.apiModelId.trim()));
    const toCreate = parsedIds.filter((id) => !existingIds.has(id));
    if (toCreate.length === 0) {
      setManualAddNotice('输入的模型 ID 已全部存在，未重复添加。');
      return;
    }

    let createdCount = 0;
    for (const modelId of toCreate) {
      const ok = await saveModelAction(
        {
          providerId: routeId,
          apiModelId: modelId,
          displayName:
            parsedIds.length === 1 && manualDisplayName.trim().length > 0
              ? manualDisplayName.trim()
              : modelId,
          roleTag: null,
          enabled: true,
          contextWindowTokens: 131072,
          maxOutputTokens: 16384,
          maxTokensField: 'max_tokens',
          thinkingMode: 'omit',
          supportsTemperature: true,
          firstReplyDelayMs: 60000,
          idleTimeoutMs: 45000,
        },
        null,
      );
      if (ok) {
        createdCount += 1;
      }
    }

    if (createdCount > 0) {
      setManualModelId('');
      setManualDisplayName('');
      setManualAddOpen(false);
      setManualAddNotice(
        createdCount === 1
          ? '已添加模型并默认启用。'
          : `已批量添加 ${createdCount} 个模型并默认启用。`,
      );
    }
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

  const modelSectionTitle = form.isCreate && form.catalogEntry !== null
    ? `预设模型（已选 ${enabledModelCount}/${displayedSourceModels.length}）`
    : `模型列表（${enabledModelCount} / ${displayedSourceModels.length}）`;

  return (
    <>
      <Stack.Screen options={{ title: screenTitle }} />
      <Screen
        subtitle="黑白极简渠道配置 · 密钥加密保存于本机安全存储"
        title={screenTitle}
      >
        <View style={styles.container}>
          {form.formError !== null ? (
            <Banner message={form.formError} title="无法保存" variant="warning" />
          ) : null}
          {storeError !== null && form.formError === null ? (
            <Banner message={storeError} title="提示" variant="warning" />
          ) : null}

          {/* 卡片 1：连接信息 */}
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: theme.colors.textTertiary }]}>
              连接信息
            </Text>
            <View
              style={[
                styles.pill,
                { backgroundColor: theme.colors.controlBg },
              ]}
            >
              <Text
                style={[styles.pillText, { color: theme.colors.textSecondary }]}
              >
                {serviceTypeLabel(form.serviceType)}
              </Text>
            </View>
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
            <FormTextField
              hint="选填，留空自动取 Base URL 域名"
              label="名称"
              onChangeText={form.setName}
              placeholder="例如：Anthropic Claude"
              value={form.name}
            />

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
                <Text style={[styles.protoHint, { color: PROVIDER_TEAL }]}>
                  {form.protocolLockedByUser ? '已手动锁定' : '随预设自动匹配'}
                </Text>
              </View>
              <SegmentedControl
                onChange={form.handleSelectProtocol}
                options={API_PROTOCOL_OPTIONS}
                value={form.apiProtocol}
              />
            </View>

            <FormTextField
              hint={
                form.urlNorm.deduplicated
                  ? `已检测到重复后缀，保存时自动规范为：${form.urlNorm.normalized}`
                  : form.urlNorm.preserveExact
                    ? '检测到末尾 # ：将按原样请求，不自动拼接路径。'
                    : '末尾加 # 可保留原样；自动规范重复 /chat/completions。'
              }
              keyboardType="url"
              label="Base URL"
              onChangeText={form.handleBaseUrlChange}
              placeholder="https://api.example.com/v1"
              value={form.baseUrl}
            />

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
                          ? PROVIDER_TEAL
                          : theme.colors.warning,
                    },
                  ]}
                >
                  {keyStatus?.saved === true
                    ? `已保存 ${keyStatus.maskedTail ?? '••••'}`
                    : '未配置'}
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
                    : '粘贴厂商控制台生成的 API Key'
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
                style={[styles.hintText, { color: theme.colors.textTertiary }]}
              >
                {keyStatus?.saved === true
                  ? `留空沿用已保存密钥，不会清空 · 加密存于 ${getSecureStorageFullLabel()}`
                  : `加密存于 ${getSecureStorageFullLabel()}，不会写入数据库或日志。`}
              </Text>
            </View>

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
                      仅限本机开发网关，正式配置默认拒绝
                    </Text>
                  </View>
                  <Switch
                    accessibilityLabel="允许 HTTP（非 HTTPS）"
                    onValueChange={form.setAllowInsecureHttp}
                    thumbColor="#FFFFFF"
                    trackColor={{ false: '#D1D1D6', true: PROVIDER_TEAL }}
                    value={form.allowInsecureHttp}
                  />
                </View>
              </View>
            ) : null}
          </View>

          {/* 卡片 2：模型列表（新建预设态与编辑态均支持改 ID、删旧预设、单个/批量手动添加） */}
          <View style={styles.sectionHeader}>
            <Text
              style={[
                styles.sectionTitle,
                { color: theme.colors.textTertiary },
              ]}
            >
              {modelSectionTitle}
            </Text>
            <View style={styles.headerActions}>
              {!form.isCreate ? (
                <Pressable
                  disabled={fetchingModels}
                  onPress={() => void handleFetchModels()}
                  style={[
                    styles.smallBtn,
                    {
                      backgroundColor: theme.colors.card,
                      borderColor: theme.colors.cardBorder,
                    },
                  ]}
                  testID="provider-fetch-models-btn"
                >
                  <Text
                    style={[
                      styles.smallBtnText,
                      { color: theme.colors.text },
                    ]}
                  >
                    {fetchingModels ? '获取中…' : '获取模型'}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => {
                  setManualAddOpen((v) => !v);
                  setManualAddNotice(null);
                }}
                style={[
                  styles.smallBtn,
                  {
                    backgroundColor: theme.colors.card,
                    borderColor: theme.colors.cardBorder,
                  },
                ]}
                testID="provider-manual-add-model-btn"
              >
                <Text
                  style={[
                    styles.smallBtnText,
                    { color: theme.colors.text },
                  ]}
                >
                  + 手动
                </Text>
              </Pressable>
            </View>
          </View>

          {fetchNotice !== null ? (
            <Banner message={fetchNotice} title="模型获取" variant="info" />
          ) : null}
          {manualAddNotice !== null ? (
            <Banner message={manualAddNotice} title="手动添加" variant="success" />
          ) : null}

          {manualAddOpen ? (
            <View
              style={[
                styles.card,
                {
                  backgroundColor: theme.colors.card,
                  borderColor: theme.colors.cardBorder,
                  marginBottom: spacing.sm,
                },
              ]}
            >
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
                    Model ID
                  </Text>
                  {parsedManualBatchIds.length > 1 ? (
                    <Text style={[styles.protoHint, { color: PROVIDER_TEAL }]}>
                      {`识别到 ${parsedManualBatchIds.length} 个模型`}
                    </Text>
                  ) : null}
                </View>
                <TextInput
                  accessibilityLabel="Model ID"
                  autoCapitalize="none"
                  autoCorrect={false}
                  multiline
                  onChangeText={setManualModelId}
                  placeholder="单个 Model ID，或用逗号/换行批量粘贴多个 ID"
                  placeholderTextColor={theme.colors.textTertiary}
                  style={[
                    styles.input,
                    styles.batchInput,
                    {
                      backgroundColor: theme.colors.controlBg,
                      borderColor: theme.colors.separator,
                      color: theme.colors.text,
                    },
                  ]}
                  testID="provider-manual-model-id-input"
                  value={manualModelId}
                />
                <Text
                  style={[
                    styles.hintText,
                    { color: theme.colors.textTertiary, paddingHorizontal: 0 },
                  ]}
                >
                  支持逗号或换行批量粘贴（自动去空、去重并默认启用）。
                </Text>
              </View>

              {parsedManualBatchIds.length <= 1 ? (
                <FormTextField
                  label="显示名称（选填）"
                  onChangeText={setManualDisplayName}
                  placeholder="留空默认同 Model ID"
                  value={manualDisplayName}
                />
              ) : null}

              <View style={styles.inlineBtnRow}>
                <Button
                  disabled={isSaving}
                  onPress={() => void handleManualAddModel()}
                  style={styles.flexBtn}
                  testID="provider-manual-save-model-btn"
                  title={
                    parsedManualBatchIds.length > 1
                      ? `批量添加 (${parsedManualBatchIds.length})`
                      : '保存模型'
                  }
                />
                <Button
                  onPress={() => {
                    setManualAddOpen(false);
                    setManualModelId('');
                    setManualDisplayName('');
                  }}
                  style={styles.flexBtn}
                  title="取消"
                  variant="secondary"
                />
              </View>
            </View>
          ) : null}

          <View
            style={[
              styles.card,
              {
                backgroundColor: theme.colors.card,
                borderColor: theme.colors.cardBorder,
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
                  {form.isCreate
                    ? '暂无模型，点击右上角「+ 手动」可单个或批量添加。'
                    : '暂无匹配模型，点击右上角「获取模型」或「+ 手动」添加。'}
                </Text>
              </View>
            ) : (
              filteredModels.map((model, index) => {
                const tiers = extractModelReasoningTiers(model);
                const showSeparateId = model.displayName !== model.apiModelId;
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
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.modelTitle,
                          { color: theme.colors.text },
                        ]}
                      >
                        {model.displayName}
                      </Text>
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
                              { backgroundColor: PROVIDER_TEAL_SOFT },
                            ]}
                          >
                            <Text
                              style={[
                                styles.tagText,
                                { color: PROVIDER_TEAL },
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
                        trackColor={{ false: '#D1D1D6', true: PROVIDER_TEAL }}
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
            点击任意模型行，可修改模型 ID、微调显示名与能力参数，或移除不需要的旧模型。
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
                backgroundColor: theme.colors.card,
                borderColor: theme.colors.cardBorder,
              },
            ]}
          >
            <View style={styles.inlineBtnRowNoPad}>
              <Pressable
                disabled={isTesting || isSaving}
                onPress={() => void handleRunTest('models_first')}
                style={[
                  styles.tealBtn,
                  (isTesting || isSaving) && { opacity: 0.6 },
                ]}
                testID="provider-test-zero-token-btn"
              >
                <Text style={styles.tealBtnText}>
                  {isTesting ? '探测中…' : '测试连接（零 Token）'}
                </Text>
              </Pressable>

              {!form.isCreate && form.provider !== undefined ? (
                <Pressable
                  onPress={() => setShareOpen(true)}
                  style={[
                    styles.outlineBtn,
                    {
                      backgroundColor: theme.colors.card,
                      borderColor: theme.colors.cardBorder,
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
                        ? PROVIDER_TEAL_SOFT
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
                          ? PROVIDER_TEAL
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
            <Button
              disabled={isSaving}
              onPress={() => {
                void form.persistProvider();
              }}
              title={form.isCreate ? '保存配置' : '保存修改'}
            />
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

      <ModelTuneSheet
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
        onSave={async (updated) => {
          if (form.isCreate) {
            form.updateDraftPresetModel(updated);
            return true;
          }
          const ok = await saveModelAction(updated, null);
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
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pillText: {
    ...typography.caption,
    fontWeight: '600',
  },
  card: {
    borderRadius: radii.medium,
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
  batchInput: {
    fontFamily: 'monospace',
    fontSize: 13,
    minHeight: 64,
    textAlignVertical: 'top',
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
  headerActions: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  smallBtn: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  smallBtnText: {
    ...typography.caption,
    fontWeight: '600',
  },
  inlineBtnRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.md,
  },
  inlineBtnRowNoPad: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  flexBtn: {
    flex: 1,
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
  modelTitle: {
    ...typography.subheadline,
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
    backgroundColor: PROVIDER_TEAL,
    borderRadius: radii.small,
    flex: 1.4,
    justifyContent: 'center',
    paddingVertical: 11,
  },
  tealBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '600',
  },
  outlineBtn: {
    alignItems: 'center',
    borderRadius: radii.small,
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
});
