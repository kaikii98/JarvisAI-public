import { useEffect, useState } from 'react';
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
import type { ReasoningEffort } from '@/types/chat';
import type { ModelConfig } from '@/types/provider';

export const PROVIDER_TEAL = '#0F766E';
export const PROVIDER_TEAL_SOFT = '#E6F4F1';

export const CONTEXT_PRESETS: readonly { label: string; tokens: number }[] = [
  { label: '32K', tokens: 32768 },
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
    return '32K';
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
  /** 当前服务商下已有模型 ID 列表（用于改 ID 时的重复校验）。 */
  existingModelIds?: readonly string[];
  onClose: () => void;
  onSave: (updated: ModelConfig) => Promise<boolean> | boolean;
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

export function ModelTuneSheet({
  visible,
  model,
  existingModelIds = [],
  onClose,
  onSave,
  onDelete,
}: ModelTuneSheetProps) {
  const theme = useColorTheme();
  const [apiModelId, setApiModelId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [contextInput, setContextInput] = useState('131072');
  const [maxOutputInput, setMaxOutputInput] = useState('16384');
  const [supportsImages, setSupportsImages] = useState(false);
  const [thinkEnabled, setThinkEnabled] = useState(false);
  const [tiers, setTiers] = useState<string[]>(['none', 'low', 'medium', 'high']);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible || model === null) {
      return;
    }
    setApiModelId(model.apiModelId);
    setDisplayName(model.displayName === model.apiModelId ? '' : model.displayName);
    setContextInput(String(model.contextWindowTokens || 32768));
    setMaxOutputInput(String(model.maxOutputTokens || 4096));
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
    setErrorMsg(null);
  }, [visible, model]);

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

  const toggleTier = (tier: string) => {
    setTiers((prev) =>
      prev.includes(tier) ? prev.filter((item) => item !== tier) : [...prev, tier],
    );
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
      isUserModified: true,
      metadataSource: model.metadataSource ?? 'user',
    };
    const ok = await onSave(updated);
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
            { backgroundColor: theme.colors.bgGrouped },
          ]}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.colors.text }]}>
              单模型微调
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
            <View
              style={[
                styles.card,
                {
                  backgroundColor: theme.colors.card,
                  borderColor: theme.colors.cardBorder,
                },
              ]}
            >
              {/* 模型 ID（可编辑，支持改旧预设 ID） */}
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

              {/* 显示名称 */}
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
                    显示名称
                  </Text>
                </View>
                <TextInput
                  onChangeText={setDisplayName}
                  placeholder="留空使用模型 ID"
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
                  <Text style={[styles.tealVal, { color: PROVIDER_TEAL }]}>
                    {formatTokenCountShort(parsedCtx)}
                  </Text>
                </View>
                <View style={styles.chips}>
                  {CONTEXT_PRESETS.map((preset) => {
                    const active = parsedCtx === preset.tokens;
                    return (
                      <Pressable
                        key={preset.label}
                        onPress={() => setContextInput(String(preset.tokens))}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active
                              ? PROVIDER_TEAL_SOFT
                              : theme.colors.controlBg,
                            borderColor: active
                              ? PROVIDER_TEAL
                              : theme.colors.separator,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            {
                              color: active
                                ? PROVIDER_TEAL
                                : theme.colors.textSecondary,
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
                  onChangeText={setContextInput}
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
                  <Text style={[styles.tealVal, { color: PROVIDER_TEAL }]}>
                    {formatTokenCountShort(parsedOut)}
                  </Text>
                </View>
                <View style={styles.chips}>
                  {MAX_OUTPUT_PRESETS.map((preset) => {
                    const active = parsedOut === preset.tokens;
                    return (
                      <Pressable
                        key={preset.label}
                        onPress={() => setMaxOutputInput(String(preset.tokens))}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active
                              ? PROVIDER_TEAL_SOFT
                              : theme.colors.controlBg,
                            borderColor: active
                              ? PROVIDER_TEAL
                              : theme.colors.separator,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            {
                              color: active
                                ? PROVIDER_TEAL
                                : theme.colors.textSecondary,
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
                  onChangeText={setMaxOutputInput}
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

              {/* 支持图片输入 */}
              <View
                style={[
                  styles.switchRow,
                  { borderBottomColor: theme.colors.separator },
                ]}
              >
                <View style={styles.switchTextWrap}>
                  <Text style={[styles.rowTitle, { color: theme.colors.text }]}>
                    支持图片输入（识图）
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
                  onValueChange={setSupportsImages}
                  testID="tune-vision-switch"
                  thumbColor="#FFFFFF"
                  trackColor={{ false: '#D1D1D6', true: PROVIDER_TEAL }}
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
                    支持思考 / 推理深度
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
                  onValueChange={setThinkEnabled}
                  testID="tune-think-switch"
                  thumbColor="#FFFFFF"
                  trackColor={{ false: '#D1D1D6', true: PROVIDER_TEAL }}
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
                                ? PROVIDER_TEAL_SOFT
                                : theme.colors.card,
                              borderColor: active
                                ? PROVIDER_TEAL
                                : theme.colors.separator,
                            },
                          ]}
                          testID={`tune-tier-${tier.value}`}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              {
                                color: active
                                  ? PROVIDER_TEAL
                                  : theme.colors.textSecondary,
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

            {errorMsg !== null ? (
              <Text style={[styles.errorText, { color: theme.colors.danger }]}>
                {errorMsg}
              </Text>
            ) : null}

            <View style={styles.actions}>
              <Button
                disabled={saving || modelIdError !== null}
                onPress={() => void handleSave()}
                testID="tune-save-model-btn"
                title={saving ? '保存中…' : '应用微调'}
              />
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
    maxHeight: '86%',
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
    borderRadius: radii.medium,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: spacing.md,
    overflow: 'hidden',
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
  modelIdHint: {
    ...typography.caption,
    flexShrink: 1,
    marginLeft: spacing.sm,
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
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  chipText: {
    ...typography.caption,
    fontSize: 12,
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
});
