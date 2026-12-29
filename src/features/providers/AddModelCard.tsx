import { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { radii, spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import {
  type ModelParameterStatus,
  resolveModelDefaults,
} from '@/services/providers/modelDefaultsResolver';
import type { NewPriceInput } from '@/types/provider';
import { FormTextField } from './components';
import { formatTokenCountShort } from './ModelTuneSheet';
import { useProviderVisualTheme } from './providerTheme';
import { parseBatchModelIds } from './useProviderForm';

const ADD_CONTEXT_PRESETS: readonly { label: string; tokens: number }[] = [
  { label: '32K', tokens: 32768 },
  { label: '64K', tokens: 65536 },
  { label: '128K', tokens: 131072 },
  { label: '256K', tokens: 262144 },
  { label: '1M', tokens: 1048576 },
];

export interface AddModelSubmitPayload {
  apiModelId: string;
  displayName: string;
  contextWindowTokens: number;
  maxOutputTokens: number;
  supportsImages: boolean;
  reasoning: boolean;
  priceInput: NewPriceInput | null;
  isUserModified: boolean;
  metadataSource: string;
}

export interface AddModelCardProps {
  isSaving: boolean;
  onCancel: () => void;
  onSubmitSingle: (payload: AddModelSubmitPayload) => Promise<void> | void;
  onSubmitBatch: (rawIds: string) => Promise<void> | void;
}

function parseOptionalPrice(raw: string): number {
  const num = Number(raw.trim());
  if (!Number.isFinite(num) || num < 0) {
    return 0;
  }
  return num;
}

function formatPriceInputValue(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) {
    return '';
  }
  return String(val);
}

export function AddModelCard({
  isSaving,
  onCancel,
  onSubmitSingle,
  onSubmitBatch,
}: AddModelCardProps) {
  const theme = useColorTheme();
  const visual = useProviderVisualTheme();

  const [modelIdInput, setModelIdInput] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [isCustomized, setIsCustomized] = useState(false);

  const [contextInput, setContextInput] = useState('65536');
  const [inputPriceStr, setInputPriceStr] = useState('');
  const [outputPriceStr, setOutputPriceStr] = useState('');
  const [cachePriceStr, setCachePriceStr] = useState('');
  const [supportsImages, setSupportsImages] = useState(false);
  const [reasoning, setReasoning] = useState(false);

  const parsedIds = useMemo(
    () => parseBatchModelIds(modelIdInput),
    [modelIdInput],
  );
  const singleModelId = parsedIds.length === 1 ? parsedIds[0]! : '';
  const defaults = useMemo(
    () => resolveModelDefaults(singleModelId),
    [singleModelId],
  );

  // 未手动改动高级参数时，随模型 ID 实时同步默认参数
  useEffect(() => {
    if (isCustomized || parsedIds.length !== 1) {
      return;
    }
    setContextInput(String(defaults.contextWindowTokens));
    setInputPriceStr(formatPriceInputValue(defaults.price?.inputPerMtok));
    setOutputPriceStr(formatPriceInputValue(defaults.price?.outputPerMtok));
    setCachePriceStr(formatPriceInputValue(defaults.price?.cacheHitPerMtok));
    setSupportsImages(defaults.supportsImages);
    setReasoning(defaults.reasoning);
  }, [defaults, isCustomized, parsedIds.length]);

  const handleRestoreDefaults = () => {
    setIsCustomized(false);
    setContextInput(String(defaults.contextWindowTokens));
    setInputPriceStr(formatPriceInputValue(defaults.price?.inputPerMtok));
    setOutputPriceStr(formatPriceInputValue(defaults.price?.outputPerMtok));
    setCachePriceStr(formatPriceInputValue(defaults.price?.cacheHitPerMtok));
    setSupportsImages(defaults.supportsImages);
    setReasoning(defaults.reasoning);
  };

  const statusKind: ModelParameterStatus = isCustomized
    ? 'custom'
    : defaults.matched
      ? 'preset'
      : 'fallback';
  const statusTone = visual.statusTones[statusKind];

  const collapsedBadgeText =
    statusKind === 'custom'
      ? '已自定义'
      : statusKind === 'preset'
        ? '已套用默认'
        : '兜底默认';

  const statusBannerText =
    statusKind === 'custom'
      ? '已自定义参数 · 点「恢复默认」可一键还原'
      : statusKind === 'preset'
        ? `已匹配预设 · ${formatTokenCountShort(defaults.contextWindowTokens)} 上下文${
            defaults.price !== null ? ' · 单价已默认' : ''
          }`
        : '未命中预设 · 已启用默认上下文，可直接保存';

  const parsedCtx = Math.floor(Number(contextInput));

  const handleSave = async () => {
    if (parsedIds.length > 1) {
      await onSubmitBatch(modelIdInput);
      return;
    }
    const cleanId = singleModelId;
    if (cleanId.length === 0) {
      await onSubmitBatch(modelIdInput);
      return;
    }

    const effectiveContext =
      Number.isFinite(parsedCtx) && parsedCtx > 0
        ? parsedCtx
        : defaults.contextWindowTokens;
    const effectiveDisplayName =
      displayNameInput.trim().length > 0
        ? displayNameInput.trim()
        : cleanId;

    const inPrice = parseOptionalPrice(inputPriceStr);
    const outPrice = parseOptionalPrice(outputPriceStr);
    const cachePrice =
      cachePriceStr.trim().length > 0 ? parseOptionalPrice(cachePriceStr) : null;

    const priceInput: NewPriceInput | null =
      inPrice > 0 || outPrice > 0
        ? {
            modelId: '',
            currency: !isCustomized && defaults.price ? defaults.price.currency : 'USD',
            inputPerMtok: inPrice,
            outputPerMtok: outPrice,
            cacheHitPerMtok: cachePrice,
            cacheWritePerMtok: null,
            effectiveFrom: Date.now(),
            sourceType: isCustomized ? 'manual' : 'imported',
            sourceNote: isCustomized
              ? '用户手动配置'
              : `默认预设（${defaults.matchedPresetId ?? 'default'}）`,
            priceSource: isCustomized ? 'user' : 'preset_default',
            priceStatus: isCustomized ? 'user_defined' : 'third_party',
          }
        : null;

    await onSubmitSingle({
      apiModelId: cleanId,
      displayName: effectiveDisplayName,
      contextWindowTokens: effectiveContext,
      maxOutputTokens: defaults.maxOutputTokens,
      supportsImages,
      reasoning,
      priceInput,
      isUserModified: isCustomized,
      metadataSource: isCustomized
        ? 'user'
        : defaults.matched
          ? 'preset_default'
          : 'fallback_default',
    });
  };

  return (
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
      {/* 主区域：模型 ID（必填） */}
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
              { color: visual.textTertiary },
            ]}
          >
            Model ID
          </Text>
          {parsedIds.length > 1 ? (
            <Text style={[styles.batchCount, { color: visual.textPrimary }]}>
              {`识别到 ${parsedIds.length} 个模型`}
            </Text>
          ) : null}
        </View>
        <TextInput
          accessibilityLabel="Model ID"
          autoCapitalize="none"
          autoCorrect={false}
          multiline
          onChangeText={setModelIdInput}
          placeholder="必填，如 gpt-4o、claude-sonnet-4-5，或逗号/换行批量粘贴"
          placeholderTextColor={visual.textTertiary}
          style={[
            styles.input,
            styles.batchInput,
            {
              backgroundColor: visual.secondaryBg,
              borderColor: visual.cardBorder,
              color: visual.textPrimary,
            },
          ]}
          testID="provider-manual-model-id-input"
          value={modelIdInput}
        />
      </View>

      {/* 显示名称（选填） */}
      {parsedIds.length <= 1 ? (
        <FormTextField
          label="显示名称（选填）"
          onChangeText={setDisplayNameInput}
          placeholder="留空自动显示模型 ID"
          value={displayNameInput}
        />
      ) : null}

      {/* 轻量实时匹配提示条（极简中性胶囊 + 低饱和圆点） */}
      {parsedIds.length === 1 ? (
        <View
          style={[
            styles.statusBar,
            {
              backgroundColor: statusTone.bg,
              borderColor: statusTone.border,
            },
          ]}
          testID="add-model-status-bar"
        >
          <View style={[styles.statusDot, { backgroundColor: statusTone.dot }]} />
          <Text style={[styles.statusBarText, { color: statusTone.text }]}>
            {statusBannerText}
          </Text>
        </View>
      ) : null}

      {/* 高级参数（可选）— 默认折叠 */}
      {parsedIds.length <= 1 ? (
        <View
          style={[
            styles.advSection,
            { borderTopColor: theme.colors.separator },
          ]}
        >
          <Pressable
            onPress={() => setAdvancedOpen((v) => !v)}
            style={styles.advHeader}
            testID="add-model-advanced-toggle"
          >
            <Text style={[styles.advTitle, { color: visual.textPrimary }]}>
              高级参数（可选）
            </Text>
            <View style={styles.advRight}>
              {!advancedOpen ? (
                <View
                  style={[
                    styles.badge,
                    {
                      backgroundColor: statusTone.bg,
                      borderColor: statusTone.border,
                    },
                  ]}
                >
                  <View
                    style={[styles.statusDot, { backgroundColor: statusTone.dot }]}
                  />
                  <Text style={[styles.badgeText, { color: statusTone.text }]}>
                    {collapsedBadgeText}
                  </Text>
                </View>
              ) : null}
              <Text
                style={[styles.advChevron, { color: visual.textSecondary }]}
              >
                {advancedOpen ? '收起' : '展开 ›'}
              </Text>
            </View>
          </Pressable>

          {advancedOpen ? (
            <View
              style={[
                styles.advBody,
                {
                  backgroundColor: visual.canvasBg,
                  borderTopColor: theme.colors.separator,
                },
              ]}
            >
              <View style={styles.advTopBar}>
                <Text
                  style={[styles.advTopHint, { color: visual.textTertiary }]}
                >
                  默认已按模型 ID 自动填充
                </Text>
                <Pressable
                  onPress={handleRestoreDefaults}
                  style={[
                    styles.resetBtn,
                    {
                      backgroundColor: visual.secondaryBg,
                      borderColor: visual.secondaryBorder,
                    },
                  ]}
                  testID="add-model-reset-defaults-btn"
                >
                  <Text style={[styles.resetBtnText, { color: visual.textPrimary }]}>
                    恢复默认
                  </Text>
                </Pressable>
              </View>

              {/* 上下文长度 */}
              <View
                style={[
                  styles.subBlock,
                  { borderBottomColor: theme.colors.separator },
                ]}
              >
                <View style={styles.labelRow}>
                  <Text
                    style={[
                      styles.fieldLabel,
                      { color: visual.textTertiary },
                    ]}
                  >
                    上下文长度
                  </Text>
                  <Text style={[styles.accentVal, { color: visual.textPrimary }]}>
                    {formatTokenCountShort(parsedCtx)}
                  </Text>
                </View>
                <View style={styles.chips}>
                  {ADD_CONTEXT_PRESETS.map((preset) => {
                    const active = parsedCtx === preset.tokens;
                    return (
                      <Pressable
                        key={preset.label}
                        onPress={() => {
                          setIsCustomized(true);
                          setContextInput(String(preset.tokens));
                        }}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active
                              ? visual.primaryBg
                              : visual.secondaryBg,
                            borderColor: active
                              ? visual.primaryBg
                              : visual.secondaryBorder,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            {
                              color: active
                                ? visual.primaryText
                                : visual.textSecondary,
                            },
                          ]}
                        >
                          {preset.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <TextInput
                  keyboardType="number-pad"
                  onChangeText={(v) => {
                    setIsCustomized(true);
                    setContextInput(v);
                  }}
                  placeholder="上下文 Token 数"
                  placeholderTextColor={visual.textTertiary}
                  style={[
                    styles.input,
                    {
                      backgroundColor: visual.cardBg,
                      borderColor: visual.cardBorder,
                      color: visual.textPrimary,
                      marginTop: spacing.xs,
                    },
                  ]}
                  testID="add-model-context-input"
                  value={contextInput}
                />
              </View>

              {/* 输入 / 输出 / 缓存单价 (USD / 1M，纯选填) */}
              <View
                style={[
                  styles.subBlock,
                  { borderBottomColor: theme.colors.separator },
                ]}
              >
                <Text
                  style={[
                    styles.fieldLabel,
                    { color: visual.textTertiary, marginBottom: spacing.xs },
                  ]}
                >
                  单价（USD / 1M，选填）
                </Text>
                <View style={styles.priceGrid}>
                  <View style={styles.priceCol}>
                    <Text
                      style={[
                        styles.priceLabel,
                        { color: visual.textSecondary },
                      ]}
                    >
                      输入
                    </Text>
                    <TextInput
                      keyboardType="decimal-pad"
                      onChangeText={(v) => {
                        setIsCustomized(true);
                        setInputPriceStr(v);
                      }}
                      placeholder="选填"
                      placeholderTextColor={visual.textTertiary}
                      style={[
                        styles.input,
                        {
                          backgroundColor: visual.cardBg,
                          borderColor: visual.cardBorder,
                          color: visual.textPrimary,
                        },
                      ]}
                      testID="add-model-price-input"
                      value={inputPriceStr}
                    />
                  </View>
                  <View style={styles.priceCol}>
                    <Text
                      style={[
                        styles.priceLabel,
                        { color: visual.textSecondary },
                      ]}
                    >
                      输出
                    </Text>
                    <TextInput
                      keyboardType="decimal-pad"
                      onChangeText={(v) => {
                        setIsCustomized(true);
                        setOutputPriceStr(v);
                      }}
                      placeholder="选填"
                      placeholderTextColor={visual.textTertiary}
                      style={[
                        styles.input,
                        {
                          backgroundColor: visual.cardBg,
                          borderColor: visual.cardBorder,
                          color: visual.textPrimary,
                        },
                      ]}
                      testID="add-model-price-output"
                      value={outputPriceStr}
                    />
                  </View>
                  <View style={styles.priceCol}>
                    <Text
                      style={[
                        styles.priceLabel,
                        { color: visual.textSecondary },
                      ]}
                    >
                      缓存
                    </Text>
                    <TextInput
                      keyboardType="decimal-pad"
                      onChangeText={(v) => {
                        setIsCustomized(true);
                        setCachePriceStr(v);
                      }}
                      placeholder="选填"
                      placeholderTextColor={visual.textTertiary}
                      style={[
                        styles.input,
                        {
                          backgroundColor: visual.cardBg,
                          borderColor: visual.cardBorder,
                          color: visual.textPrimary,
                        },
                      ]}
                      testID="add-model-price-cache"
                      value={cachePriceStr}
                    />
                  </View>
                </View>
              </View>

              {/* 视觉识图 & 深度推理开关 */}
              <View
                style={[
                  styles.switchRow,
                  { borderBottomColor: theme.colors.separator },
                ]}
              >
                <Text style={[styles.switchLabel, { color: visual.textPrimary }]}>
                  视觉识图
                </Text>
                <Switch
                  accessibilityLabel="视觉识图"
                  onValueChange={(v) => {
                    setIsCustomized(true);
                    setSupportsImages(v);
                  }}
                  testID="add-model-vision-switch"
                  thumbColor="#FFFFFF"
                  trackColor={{ false: '#D1D1D6', true: '#111111' }}
                  value={supportsImages}
                />
              </View>

              <View style={[styles.switchRow, { borderBottomWidth: 0 }]}>
                <Text style={[styles.switchLabel, { color: visual.textPrimary }]}>
                  深度推理
                </Text>
                <Switch
                  accessibilityLabel="深度推理"
                  onValueChange={(v) => {
                    setIsCustomized(true);
                    setReasoning(v);
                  }}
                  testID="add-model-reasoning-switch"
                  thumbColor="#FFFFFF"
                  trackColor={{ false: '#D1D1D6', true: '#111111' }}
                  value={reasoning}
                />
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* 操作按钮（圆角胶囊） */}
      <View style={styles.btnRow}>
        <Pressable
          disabled={isSaving}
          onPress={() => void handleSave()}
          style={[
            styles.primaryBtn,
            { backgroundColor: visual.primaryBg },
            isSaving && { opacity: 0.6 },
          ]}
          testID="provider-manual-save-model-btn"
        >
          <Text style={[styles.primaryBtnText, { color: visual.primaryText }]}>
            {parsedIds.length > 1
              ? `批量添加 (${parsedIds.length})`
              : '保存模型'}
          </Text>
        </Pressable>

        <Pressable
          onPress={onCancel}
          style={[
            styles.cancelBtn,
            {
              backgroundColor: visual.secondaryBg,
              borderColor: visual.secondaryBorder,
            },
          ]}
        >
          <Text style={[styles.cancelBtnText, { color: visual.secondaryText }]}>
            取消
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: spacing.sm,
    overflow: 'hidden',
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
  batchCount: {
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
    minHeight: 58,
    textAlignVertical: 'top',
  },
  statusBar: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    marginHorizontal: spacing.lg,
    marginVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
  },
  statusDot: {
    borderRadius: 999,
    height: 6,
    width: 6,
  },
  statusBarText: {
    ...typography.caption,
    flex: 1,
    fontWeight: '500',
  },
  advSection: {
    borderTopWidth: StyleSheet.hairlineWidth,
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
  advRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  badge: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  advChevron: {
    ...typography.footnote,
  },
  advBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  advTopBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  advTopHint: {
    ...typography.caption,
  },
  resetBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  resetBtnText: {
    ...typography.caption,
    fontWeight: '600',
  },
  subBlock: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  accentVal: {
    ...typography.caption,
    fontWeight: '700',
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  priceGrid: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  priceCol: {
    flex: 1,
    gap: 4,
  },
  priceLabel: {
    ...typography.caption,
    fontWeight: '600',
  },
  switchRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  switchLabel: {
    ...typography.footnote,
    fontWeight: '600',
  },
  btnRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.md,
  },
  primaryBtn: {
    alignItems: 'center',
    borderRadius: 999,
    flex: 1.3,
    justifyContent: 'center',
    paddingVertical: 11,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  cancelBtn: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 11,
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
