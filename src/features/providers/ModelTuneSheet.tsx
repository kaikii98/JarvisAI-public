import { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Button } from '@/components/ui';
import { radii, spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import {
  formatModelPriceSummary,
  getModelParameterStatus,
  modelParameterStatusLabel,
  resolveModelDefaults,
} from '@/services/providers/modelDefaultsResolver';
import type { ReasoningEffort } from '@/types/chat';
import type { ModelConfig, NewPriceInput, PriceEntry } from '@/types/provider';
import { useProviderVisualTheme } from './providerTheme';

export const PROVIDER_TEAL = '#111111';
export const PROVIDER_TEAL_SOFT = '#F2F2F2';

export const CONTEXT_PRESETS: readonly { label: string; tokens: number }[] = [
  { label: '32K', tokens: 32768 },
  { label: '64K', tokens: 65536 },
  { label: '128K', tokens: 131072 },
  { label: '256K', tokens: 262144 },
  { label: '1M', tokens: 1048576 },
];

export const MAX_OUTPUT_PRESETS: readonly { label: string; tokens: number }[] = [
  { label: '8K', tokens: 8192 },
  { label: '16K', tokens: 16384 },
  { label: '32K', tokens: 32768 },
  { label: '64K', tokens: 65536 },
];

export const MODEL_REASONING_TIERS: readonly {
  value: 'none' | 'low' | 'medium' | 'high';
  label: string;
}[] = [
  { value: 'none', label: '不思考' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
];

export function formatTokenCountShort(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return '64K';
  }
  if (tokens >= 1048576 && tokens % 1048576 === 0) {
    return `${tokens / 1048576}M`;
  }
  if (tokens >= 1000000) {
    return `${Math.round(tokens / 1048576)}M`;
  }
  if (tokens >= 1024) {
    return `${Math.round(tokens / 1024)}K`;
  }
  return String(Math.floor(tokens));
}

export function extractModelReasoningTiers(
  model: ModelConfig | null | undefined,
): string[] {
  if (model === null || model === undefined) {
    return [];
  }
  if (model.thinkingMode === 'disabled') {
    return [];
  }
  const options = model.reasoningOptions ?? [];
  for (const opt of options) {
    if (opt.type === 'effort' && Array.isArray(opt.values)) {
      return opt.values.filter((v): v is string => typeof v === 'string');
    }
    if (opt.type === 'toggle') {
      return ['none', 'medium'];
    }
  }
  if (model.thinkingMode === 'enabled') {
    return ['none', 'low', 'medium', 'high'];
  }
  return [];
}

export function mapTiersToChatEfforts(
  tiers: readonly string[],
): ReasoningEffort[] {
  const mapped = new Set<ReasoningEffort>();
  for (const tier of tiers) {
    if (tier === 'none' || tier === 'default') {
      mapped.add('default');
    } else if (tier === 'low' || tier === 'medium' || tier === 'high') {
      mapped.add(tier);
    }
  }
  const ordered: ReasoningEffort[] = ['default', 'low', 'medium', 'high'];
  return ordered.filter((item) => mapped.has(item));
}

export interface ModelTuneSheetProps {
  visible: boolean;
  model: ModelConfig | null;
  activePrice?: PriceEntry | NewPriceInput | null;
  /** 当前服务商下已有模型 ID 列表（用于改 ID 时的重复校验）。 */
  existingModelIds?: readonly string[];
  onClose: () => void;
  onSave: (
    updated: ModelConfig,
    priceInput?: NewPriceInput | null,
  ) => Promise<boolean> | boolean;
  onDelete?: (model: ModelConfig) => void;
}

export function validateModelIdDraft(
  rawId: string,
  originalId: string,
  existingModelIds: readonly string[],
): string | null {
  const trimmed = rawId.trim();
  if (trimmed.length === 0) {
    return '模型 ID 不能为空。';
  }
  const hasConflict = existingModelIds.some(
    (item) => item.trim() === trimmed && item.trim() !== originalId.trim(),
  );
  if (hasConflict) {
    return '该模型 ID 已存在于当前服务商下，请使用其他 ID。';
  }
  return null;
}

function parseOptionalPrice(raw: string): number {
  const num = Number(raw.trim());
  if (!Number.isFinite(num) || num < 0) {
    return 0;
  }
  return num;
}

function priceToFieldString(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) {
    return '';
  }
  return String(val);
}

export function ModelTuneSheet({
  visible,
  model,
  activePrice = null,
  existingModelIds = [],
  onClose,
  onSave,
  onDelete,
}: ModelTuneSheetProps) {
  const theme = useColorTheme();
  const visual = useProviderVisualTheme();

  const [apiModelId, setApiModelId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [contextInput, setContextInput] = useState('65536');
  const [maxOutputInput, setMaxOutputInput] = useState('8192');
  const [inputPriceStr, setInputPriceStr] = useState('');
  const [outputPriceStr, setOutputPriceStr] = useState('');
  const [cachePriceStr, setCachePriceStr] = useState('');
  const [supportsImages, setSupportsImages] = useState(false);
  const [thinkEnabled, setThinkEnabled] = useState(false);
  const [tiers, setTiers] = useState<string[]>(['none', 'low', 'medium', 'high']);
  const [advancedExpanded, setAdvancedExpanded] = useState(false);
  const [editedAdvanced, setEditedAdvanced] = useState(false);
  const [restoredToDefault, setRestoredToDefault] = useState(false);
  const [priceChanged, setPriceChanged] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible || model === null) {
      return;
    }
    setApiModelId(model.apiModelId);
    setDisplayName(model.displayName === model.apiModelId ? '' : model.displayName);
    setContextInput(String(model.contextWindowTokens || 65536));
    setMaxOutputInput(String(model.maxOutputTokens || 8192));
    setInputPriceStr(priceToFieldString(activePrice?.inputPerMtok));
    setOutputPriceStr(priceToFieldString(activePrice?.outputPerMtok));
    setCachePriceStr(priceToFieldString(activePrice?.cacheHitPerMtok));
    setSupportsImages(Boolean(model.supportsImages));
    const parsedTiers = extractModelReasoningTiers(model);
    const hasThink =
      model.thinkingMode === 'enabled' ||
      (model.thinkingMode !== 'disabled' && parsedTiers.length > 0);
    setThinkEnabled(hasThink);
    setTiers(
      parsedTiers.length > 0
        ? parsedTiers
        : ['none', 'low', 'medium', 'high'],
    );
    setAdvancedExpanded(false);
    setEditedAdvanced(false);
    setRestoredToDefault(false);
    setPriceChanged(false);
    setErrorMsg(null);
  }, [visible, model, activePrice]);

  const currentDefaults = useMemo(
    () => resolveModelDefaults(apiModelId.trim() || model?.apiModelId || ''),
    [apiModelId, model?.apiModelId],
  );

  const summaryPriceText = useMemo(() => {
    const inP = parseOptionalPrice(inputPriceStr);
    const outP = parseOptionalPrice(outputPriceStr);
    if (inP > 0 || outP > 0) {
      const currency =
        !editedAdvanced && !priceChanged && activePrice
          ? activePrice.currency
          : restoredToDefault && currentDefaults.price
            ? currentDefaults.price.currency
            : 'USD';
      return formatModelPriceSummary({
        currency,
        inputPerMtok: inP,
        outputPerMtok: outP,
        cacheHitPerMtok:
          cachePriceStr.trim().length > 0 ? parseOptionalPrice(cachePriceStr) : null,
      });
    }
    return null;
  }, [
    activePrice,
    cachePriceStr,
    currentDefaults.price,
    editedAdvanced,
    inputPriceStr,
    outputPriceStr,
    priceChanged,
    restoredToDefault,
  ]);

  if (model === null) {
    return null;
  }

  const parsedCtx = Number(contextInput);
  const parsedOut = Number(maxOutputInput);
  const modelIdError = validateModelIdDraft(
    apiModelId,
    model.apiModelId,
    existingModelIds,
  );

  const effectiveStatus = restoredToDefault
    ? currentDefaults.matched
      ? 'preset'
      : 'fallback'
    : editedAdvanced
      ? 'custom'
      : getModelParameterStatus(model);
  const statusTone = visual.statusTones[effectiveStatus];

  const toggleTier = (tier: string) => {
    setEditedAdvanced(true);
    setRestoredToDefault(false);
    setTiers((prev) =>
      prev.includes(tier) ? prev.filter((item) => item !== tier) : [...prev, tier],
    );
  };

  const handleRestoreDefaults = () => {
    const targetId = apiModelId.trim() || model.apiModelId;
    const defaults = resolveModelDefaults(targetId);
    setContextInput(String(defaults.contextWindowTokens));
    setMaxOutputInput(String(defaults.maxOutputTokens));
    setInputPriceStr(priceToFieldString(defaults.price?.inputPerMtok));
    setOutputPriceStr(priceToFieldString(defaults.price?.outputPerMtok));
    setCachePriceStr(priceToFieldString(defaults.price?.cacheHitPerMtok));
    setSupportsImages(defaults.supportsImages);
    setThinkEnabled(defaults.reasoning);
    setTiers(defaults.reasoning ? ['none', 'medium'] : ['none', 'low', 'medium', 'high']);
    setEditedAdvanced(false);
    setRestoredToDefault(true);
    setPriceChanged(true);
    setErrorMsg(null);
  };

  const handleSave = async () => {
    const trimmedModelId = apiModelId.trim();
    const idIssue = validateModelIdDraft(
      trimmedModelId,
      model.apiModelId,
      existingModelIds,
    );
    if (idIssue !== null) {
      setErrorMsg(idIssue);
      return;
    }
    const ctx = Math.floor(Number(contextInput));
    const out = Math.floor(Number(maxOutputInput));
    if (!Number.isFinite(ctx) || ctx <= 0) {
      setErrorMsg('上下文长度必须是大于 0 的整数。');
      return;
    }
    if (!Number.isFinite(out) || out <= 0) {
      setErrorMsg('最大输出必须是大于 0 的整数。');
      return;
    }
    if (thinkEnabled && tiers.length === 0) {
      setErrorMsg('开启思考后，请至少选择一个可选思考档位。');
      return;
    }

    setErrorMsg(null);
    setSaving(true);

    const nextIsUserModified = restoredToDefault
      ? false
      : editedAdvanced
        ? true
        : model.isUserModified;

    const updated: ModelConfig = {
      ...model,
      apiModelId: trimmedModelId,
      displayName: displayName.trim() || trimmedModelId,
      contextWindowTokens: ctx,
      maxOutputTokens: out,
      supportsImages,
      thinkingMode: thinkEnabled ? 'enabled' : 'disabled',
      reasoningOptions:
        thinkEnabled && tiers.length > 0
          ? [{ type: 'effort', values: tiers }]
          : null,
      isUserModified: nextIsUserModified,
      metadataSource: restoredToDefault
        ? currentDefaults.matched
          ? 'preset_default'
          : 'fallback_default'
        : model.metadataSource ?? 'user',
    };

    let nextPriceInput: NewPriceInput | null | undefined = undefined;
    if (priceChanged) {
      const inP = parseOptionalPrice(inputPriceStr);
      const outP = parseOptionalPrice(outputPriceStr);
      const cacheP =
        cachePriceStr.trim().length > 0 ? parseOptionalPrice(cachePriceStr) : null;
      if (inP > 0 || outP > 0) {
        nextPriceInput = {
          modelId: model.id,
          currency:
            restoredToDefault && currentDefaults.price
              ? currentDefaults.price.currency
              : 'USD',
          inputPerMtok: inP,
          outputPerMtok: outP,
          cacheHitPerMtok: cacheP,
          cacheWritePerMtok: null,
          effectiveFrom: Date.now(),
          sourceType: restoredToDefault ? 'imported' : 'manual',
          sourceNote: restoredToDefault
            ? `恢复默认（${currentDefaults.matchedPresetId ?? 'default'}）`
            : '单模型微调设置',
          priceSource: restoredToDefault ? 'preset_default' : 'user',
          priceStatus: restoredToDefault ? 'third_party' : 'user_defined',
        };
      } else if (activePrice !== null) {
        // 原有价格被清空（例如恢复到无单价的兜底模型）
        nextPriceInput = {
          modelId: model.id,
          currency: 'USD',
          inputPerMtok: 0,
          outputPerMtok: 0,
          cacheHitPerMtok: null,
          cacheWritePerMtok: null,
          effectiveFrom: Date.now(),
          sourceType: restoredToDefault ? 'imported' : 'manual',
          sourceNote: restoredToDefault ? '恢复默认（未配置单价）' : '单价已清空',
          priceSource: restoredToDefault ? 'fallback_default' : 'user',
          priceStatus: 'unknown',
        };
      } else {
        nextPriceInput = null;
      }
    }

    const ok = await onSave(updated, nextPriceInput);
    setSaving(false);
    if (ok) {
      onClose();
    }
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <Pressable
        onPress={onClose}
        style={[styles.overlay, { backgroundColor: theme.colors.overlay }]}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.sheet,
            { backgroundColor: visual.canvasBg },
          ]}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.colors.text }]}>
              模型参数详情
            </Text>
            <Pressable hitSlop={8} onPress={onClose}>
              <Text style={[styles.closeText, { color: theme.colors.textSecondary }]}>
                关闭
              </Text>
            </Pressable>
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* 摘要卡片：当前上下文与单价摘要 + 调整参数 / 恢复默认 */}
            <View
              style={[
                styles.card,
                styles.summaryCard,
                {
                  backgroundColor: visual.cardBg,
                  borderColor: visual.cardBorder,
                  borderRadius: visual.cardRadius,
                },
              ]}
            >
              <View style={styles.summaryTopRow}>
                <View style={styles.summaryMain}>
                  <Text
                    numberOfLines={1}
                    style={[styles.summaryModelName, { color: theme.colors.text }]}
                  >
                    {displayName.trim() || apiModelId.trim() || model.displayName}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.summaryMeta, { color: visual.textSecondary }]}
                    testID="tune-summary-meta"
                  >
                    {`上下文 ${formatTokenCountShort(parsedCtx)} · 输出 ${formatTokenCountShort(parsedOut)}${
                      summaryPriceText !== null ? ` · ${summaryPriceText}` : ' · Token 统计'
                    }`}
                  </Text>
                </View>
                <View
                  style={[
                    styles.statusBadge,
                    {
                      backgroundColor: statusTone.bg,
                      borderColor: statusTone.border,
                    },
                  ]}
                  testID="tune-status-badge"
                >
                  <View style={[styles.statusDot, { backgroundColor: statusTone.dot }]} />
                  <Text style={[styles.statusBadgeText, { color: statusTone.text }]}>
                    {modelParameterStatusLabel(effectiveStatus)}
                  </Text>
                </View>
              </View>

              <View style={styles.summaryCapRow}>
                <View
                  style={[
                    styles.capPill,
                    { backgroundColor: theme.colors.controlBg },
                  ]}
                >
                  <Text style={[styles.capText, { color: theme.colors.textSecondary }]}>
                    {supportsImages ? '支持视觉识图' : '纯文本'}
                  </Text>
                </View>
                <View
                  style={[
                    styles.capPill,
                    {
                      backgroundColor: thinkEnabled
                        ? visual.accentSoft
                        : theme.colors.controlBg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.capText,
                      {
                        color: thinkEnabled
                          ? visual.accent
                          : theme.colors.textSecondary,
                      },
                    ]}
                  >
                    {thinkEnabled ? `深度推理 (${tiers.length} 档)` : '常规输出'}
                  </Text>
                </View>
              </View>

              <View
                style={[
                  styles.summaryBtnRow,
                  { borderTopColor: theme.colors.separator },
                ]}
              >
                <Pressable
                  onPress={() => setAdvancedExpanded((v) => !v)}
                  style={[
                    styles.summaryActionBtn,
                    {
                      backgroundColor: advancedExpanded
                        ? visual.primaryBg
                        : visual.secondaryBg,
                      borderColor: advancedExpanded
                        ? visual.primaryBg
                        : visual.secondaryBorder,
                    },
                  ]}
                  testID="tune-toggle-advanced-btn"
                >
                  <Text
                    style={[
                      styles.summaryActionText,
                      {
                        color: advancedExpanded ? visual.primaryText : visual.secondaryText,
                      },
                    ]}
                  >
                    {advancedExpanded ? '收起参数' : '调整参数'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={handleRestoreDefaults}
                  style={[
                    styles.summaryActionBtn,
                    {
                      backgroundColor: visual.secondaryBg,
                      borderColor: visual.secondaryBorder,
                    },
                  ]}
                  testID="tune-reset-defaults-btn"
                >
                  <Text style={[styles.summaryActionText, { color: visual.secondaryText }]}>
                    恢复默认
                  </Text>
                </Pressable>
              </View>
            </View>

            {/* 基础信息卡片（模型 ID / 显示名称） */}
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
              <View
                style={[
                  styles.field,
                  { borderBottomColor: theme.colors.separator },
                ]}
              >
                <View style={styles.fieldLabelRow}>
                  <Text
                    style={[
                      styles.fieldLabel,
                      { color: theme.colors.textTertiary },
                    ]}
                  >
                    模型 ID（Model ID）
                  </Text>
                </View>
                <TextInput
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={(value) => {
                    setApiModelId(value);
                    setErrorMsg(null);
                  }}
                  placeholder="必填，如 claude-sonnet-4-5"
                  placeholderTextColor={theme.colors.textTertiary}
                  style={[
                    styles.input,
                    styles.monoInput,
                    {
                      backgroundColor: theme.colors.controlBg,
                      borderColor:
                        modelIdError !== null
                          ? theme.colors.danger
                          : theme.colors.separator,
                      color: theme.colors.text,
                    },
                  ]}
                  testID="tune-model-id-input"
                  value={apiModelId}
                />
                {modelIdError !== null ? (
                  <Text
                    style={[styles.inlineError, { color: theme.colors.danger }]}
                    testID="tune-model-id-error"
                  >
                    {modelIdError}
                  </Text>
                ) : null}
              </View>

              <View style={[styles.field, { borderBottomWidth: 0 }]}>
                <View style={styles.fieldLabelRow}>
                  <Text
                    style={[
                      styles.fieldLabel,
                      { color: theme.colors.textTertiary },
                    ]}
                  >
                    显示名称
                  </Text>
                </View>
                <TextInput
                  onChangeText={setDisplayName}
                  placeholder="留空自动显示模型 ID"
                  placeholderTextColor={theme.colors.textTertiary}
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.colors.controlBg,
                      borderColor: theme.colors.separator,
                      color: theme.colors.text,
                    },
                  ]}
                  testID="tune-display-name-input"
                  value={displayName}
                />
              </View>
            </View>

            {/* 高级参数编辑（点击「调整参数」展开） */}
            {advancedExpanded ? (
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
                {/* 上下文长度 */}
                <View
                  style={[
                    styles.field,
                    { borderBottomColor: theme.colors.separator },
                  ]}
                >
                  <View style={styles.fieldLabelRow}>
                    <Text
                      style={[
                        styles.fieldLabel,
                        { color: theme.colors.textTertiary },
                      ]}
                    >
                      上下文长度
                    </Text>
                    <Text style={[styles.tealVal, { color: visual.accent }]}>
                      {formatTokenCountShort(parsedCtx)}
                    </Text>
                  </View>
                  <View style={styles.chips}>
                    {CONTEXT_PRESETS.map((preset) => {
                      const active = parsedCtx === preset.tokens;
                      return (
                        <Pressable
                          key={preset.label}
                          onPress={() => {
                            setEditedAdvanced(true);
                            setRestoredToDefault(false);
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
                      setEditedAdvanced(true);
                      setRestoredToDefault(false);
                      setContextInput(v);
                    }}
                    placeholder="自定义 Token 数"
                    placeholderTextColor={theme.colors.textTertiary}
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.colors.controlBg,
                        borderColor: theme.colors.separator,
                        color: theme.colors.text,
                        marginTop: spacing.sm,
                      },
                    ]}
                    testID="tune-context-input"
                    value={contextInput}
                  />
                </View>

                {/* 最大输出 */}
                <View
                  style={[
                    styles.field,
                    { borderBottomColor: theme.colors.separator },
                  ]}
                >
                  <View style={styles.fieldLabelRow}>
                    <Text
                      style={[
                        styles.fieldLabel,
                        { color: theme.colors.textTertiary },
                      ]}
                    >
                      最大输出
                    </Text>
                    <Text style={[styles.tealVal, { color: visual.accent }]}>
                      {formatTokenCountShort(parsedOut)}
                    </Text>
                  </View>
                  <View style={styles.chips}>
                    {MAX_OUTPUT_PRESETS.map((preset) => {
                      const active = parsedOut === preset.tokens;
                      return (
                        <Pressable
                          key={preset.label}
                          onPress={() => {
                            setEditedAdvanced(true);
                            setRestoredToDefault(false);
                            setMaxOutputInput(String(preset.tokens));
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
                      setEditedAdvanced(true);
                      setRestoredToDefault(false);
                      setMaxOutputInput(v);
                    }}
                    placeholder="自定义最大输出 Token"
                    placeholderTextColor={theme.colors.textTertiary}
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.colors.controlBg,
                        borderColor: theme.colors.separator,
                        color: theme.colors.text,
                        marginTop: spacing.sm,
                      },
                    ]}
                    testID="tune-max-output-input"
                    value={maxOutputInput}
                  />
                </View>

                {/* 单价编辑 (USD / 1M) */}
                <View
                  style={[
                    styles.field,
                    { borderBottomColor: theme.colors.separator },
                  ]}
                >
                  <Text
                    style={[
                      styles.fieldLabel,
                      { color: theme.colors.textTertiary, marginBottom: spacing.xs },
                    ]}
                  >
                    单价（USD / 1M，选填）
                  </Text>
                  <View style={styles.priceGrid}>
                    <View style={styles.priceCol}>
                      <Text
                        style={[
                          styles.priceLabel,
                          { color: theme.colors.textSecondary },
                        ]}
                      >
                        输入
                      </Text>
                      <TextInput
                        keyboardType="decimal-pad"
                        onChangeText={(v) => {
                          setEditedAdvanced(true);
                          setRestoredToDefault(false);
                          setPriceChanged(true);
                          setInputPriceStr(v);
                        }}
                        placeholder="0"
                        placeholderTextColor={theme.colors.textTertiary}
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.colors.controlBg,
                            borderColor: theme.colors.separator,
                            color: theme.colors.text,
                          },
                        ]}
                        testID="tune-price-input"
                        value={inputPriceStr}
                      />
                    </View>
                    <View style={styles.priceCol}>
                      <Text
                        style={[
                          styles.priceLabel,
                          { color: theme.colors.textSecondary },
                        ]}
                      >
                        输出
                      </Text>
                      <TextInput
                        keyboardType="decimal-pad"
                        onChangeText={(v) => {
                          setEditedAdvanced(true);
                          setRestoredToDefault(false);
                          setPriceChanged(true);
                          setOutputPriceStr(v);
                        }}
                        placeholder="0"
                        placeholderTextColor={theme.colors.textTertiary}
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.colors.controlBg,
                            borderColor: theme.colors.separator,
                            color: theme.colors.text,
                          },
                        ]}
                        testID="tune-price-output"
                        value={outputPriceStr}
                      />
                    </View>
                    <View style={styles.priceCol}>
                      <Text
                        style={[
                          styles.priceLabel,
                          { color: theme.colors.textSecondary },
                        ]}
                      >
                        缓存
                      </Text>
                      <TextInput
                        keyboardType="decimal-pad"
                        onChangeText={(v) => {
                          setEditedAdvanced(true);
                          setRestoredToDefault(false);
                          setPriceChanged(true);
                          setCachePriceStr(v);
                        }}
                        placeholder="可选"
                        placeholderTextColor={theme.colors.textTertiary}
                        style={[
                          styles.input,
                          {
                            backgroundColor: theme.colors.controlBg,
                            borderColor: theme.colors.separator,
                            color: theme.colors.text,
                          },
                        ]}
                        testID="tune-price-cache"
                        value={cachePriceStr}
                      />
                    </View>
                  </View>
                </View>

                {/* 支持图片输入 */}
                <View
                  style={[
                    styles.switchRow,
                    { borderBottomColor: theme.colors.separator },
                  ]}
                >
                  <View style={styles.switchTextWrap}>
                    <Text style={[styles.rowTitle, { color: theme.colors.text }]}>
                      视觉识图（支持图片输入）
                    </Text>
                    <Text
                      style={[
                        styles.rowSub,
                        { color: theme.colors.textTertiary },
                      ]}
                    >
                      开启后聊天页允许向该模型发送图片
                    </Text>
                  </View>
                  <Switch
                    accessibilityLabel="支持图片输入（识图）"
                    onValueChange={(v) => {
                      setEditedAdvanced(true);
                      setRestoredToDefault(false);
                      setSupportsImages(v);
                    }}
                    testID="tune-vision-switch"
                    thumbColor="#FFFFFF"
                    trackColor={{ false: '#D1D1D6', true: visual.accent }}
                    value={supportsImages}
                  />
                </View>

                {/* 支持思考 / 推理深度 */}
                <View
                  style={[
                    styles.switchRow,
                    !thinkEnabled && { borderBottomWidth: 0 },
                    { borderBottomColor: theme.colors.separator },
                  ]}
                >
                  <View style={styles.switchTextWrap}>
                    <Text style={[styles.rowTitle, { color: theme.colors.text }]}>
                      深度推理 / 思考档位
                    </Text>
                    <Text
                      style={[
                        styles.rowSub,
                        { color: theme.colors.textTertiary },
                      ]}
                    >
                      开启并选档位后，聊天页推理条自动出现切换
                    </Text>
                  </View>
                  <Switch
                    accessibilityLabel="支持思考 / 推理深度"
                    onValueChange={(v) => {
                      setEditedAdvanced(true);
                      setRestoredToDefault(false);
                      setThinkEnabled(v);
                    }}
                    testID="tune-think-switch"
                    thumbColor="#FFFFFF"
                    trackColor={{ false: '#D1D1D6', true: visual.accent }}
                    value={thinkEnabled}
                  />
                </View>

                {thinkEnabled ? (
                  <View
                    style={[
                      styles.field,
                      {
                        backgroundColor: theme.colors.bgSecondary,
                        borderBottomWidth: 0,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.fieldLabel,
                        { color: theme.colors.textTertiary, marginBottom: spacing.sm },
                      ]}
                    >
                      可选思考档位
                    </Text>
                    <View style={styles.chips}>
                      {MODEL_REASONING_TIERS.map((tier) => {
                        const active = tiers.includes(tier.value);
                        return (
                          <Pressable
                            key={tier.value}
                            onPress={() => toggleTier(tier.value)}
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
                            testID={`tune-tier-${tier.value}`}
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
                              {tier.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}

            {errorMsg !== null ? (
              <Text style={[styles.errorText, { color: theme.colors.danger }]}>
                {errorMsg}
              </Text>
            ) : null}

            <View style={styles.actions}>
              <Pressable
                accessibilityState={{ disabled: saving || modelIdError !== null }}
                disabled={saving || modelIdError !== null}
                onPress={() => void handleSave()}
                style={[
                  styles.primaryBtn,
                  { backgroundColor: visual.primaryBg },
                  (saving || modelIdError !== null) && { opacity: 0.45 },
                ]}
                testID="tune-save-model-btn"
              >
                <Text style={[styles.primaryBtnText, { color: visual.primaryText }]}>
                  {saving ? '保存中…' : '应用微调'}
                </Text>
              </Pressable>

              {onDelete !== undefined ? (
                <Button
                  onPress={() => onDelete(model)}
                  testID="tune-delete-model-btn"
                  title="移除该模型"
                  variant="danger"
                />
              ) : null}
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: radii.large,
    borderTopRightRadius: radii.large,
    maxHeight: '88%',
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
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  title: {
    ...typography.body,
    fontWeight: '700',
  },
  closeText: {
    ...typography.subheadline,
    fontWeight: '500',
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: spacing.md,
    overflow: 'hidden',
  },
  summaryCard: {
    padding: spacing.md,
  },
  summaryTopRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  summaryMain: {
    flex: 1,
    minWidth: 0,
  },
  summaryModelName: {
    ...typography.subheadline,
    fontWeight: '700',
  },
  summaryMeta: {
    ...typography.caption,
    marginTop: 4,
  },
  statusBadge: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  statusDot: {
    borderRadius: 999,
    height: 6,
    width: 6,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  summaryCapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
  capPill: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  capText: {
    fontSize: 11,
    fontWeight: '600',
  },
  summaryBtnRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingTop: spacing.sm,
  },
  summaryActionBtn: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    flex: 1,
    paddingVertical: 8,
  },
  summaryActionText: {
    fontSize: 13,
    fontWeight: '600',
  },
  field: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  fieldLabelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  fieldLabel: {
    ...typography.caption,
    fontWeight: '600',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  tealVal: {
    ...typography.caption,
    fontWeight: '700',
  },
  input: {
    borderRadius: radii.small,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: 14,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  monoInput: {
    fontFamily: 'monospace',
    fontSize: 13,
  },
  inlineError: {
    ...typography.caption,
    fontWeight: '500',
    marginTop: spacing.xs,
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
    paddingVertical: 6,
  },
  chipText: {
    ...typography.caption,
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
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  switchTextWrap: {
    flex: 1,
    marginRight: spacing.md,
  },
  rowTitle: {
    ...typography.subheadline,
    fontWeight: '600',
  },
  rowSub: {
    ...typography.caption,
    marginTop: 2,
  },
  errorText: {
    ...typography.footnote,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  actions: {
    gap: spacing.sm,
  },
  primaryBtn: {
    alignItems: 'center',
    borderRadius: 999,
    justifyContent: 'center',
    paddingVertical: 13,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
});
