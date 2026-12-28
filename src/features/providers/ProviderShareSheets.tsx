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
import * as Clipboard from 'expo-clipboard';
import { Banner, Button, SegmentedControl } from '@/components/ui';
import type { SegmentedControlOption } from '@/components/ui/SegmentedControl';
import { radii, spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import {
  decodeProviderShareToken,
  encodeProviderShareToken,
  findConflictingProvider,
  isValidSharePin,
  resolveUniqueProviderName,
  type DecodedProviderShare,
  type ShareApiType,
} from '@/services/providers/providerShareToken';
import { normalizeProviderBaseUrl } from '@/services/providers/providerValidator';
import { getSecureKeyStore } from '@/services/security/apiKeyStore';
import { useProviderStore } from '@/stores/providerStore';
import type { Id } from '@/types/jarvis-contracts';
import type { ModelConfig, ProviderConfig, ServiceType } from '@/types/provider';
import { getSecureStorageName } from '@/utils/platformStorageLabel';
import { PROVIDER_TEAL } from './ModelTuneSheet';

export type ImportConflictStrategy = 'copy' | 'overwrite';

const CONFLICT_OPTIONS: readonly SegmentedControlOption<ImportConflictStrategy>[] = [
  { value: 'copy', label: '新建副本（默认）' },
  { value: 'overwrite', label: '覆盖已有' },
];

export interface ShareExportSheetProps {
  visible: boolean;
  provider: ProviderConfig | null;
  providerName: string;
  apiProtocol: ShareApiType;
  serviceType: ServiceType;
  presetKey: string | null;
  baseUrl: string;
  chatPath: string;
  modelsPath: string;
  models: readonly ModelConfig[];
  onClose: () => void;
}

export function ShareExportSheet({
  visible,
  provider,
  providerName,
  apiProtocol,
  serviceType,
  presetKey,
  baseUrl,
  chatPath,
  modelsPath,
  models,
  onClose,
}: ShareExportSheetProps) {
  const theme = useColorTheme();
  const [includeKey, setIncludeKey] = useState(false);
  const [pin, setPin] = useState('');
  const [tokenOut, setTokenOut] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      return;
    }
    setIncludeKey(false);
    setPin('');
    setTokenOut('');
    setNotice(null);
  }, [visible]);

  if (provider === null) {
    return null;
  }

  const handleGenerate = async () => {
    setNotice(null);
    try {
      let apiKey: string | null = null;
      if (includeKey) {
        if (!isValidSharePin(pin)) {
          setNotice('包含 API Key 时，必须设置 4–6 位数字提取码（PIN）。');
          return;
        }
        const keyStore = await getSecureKeyStore();
        apiKey = await keyStore.readApiKey(provider.id);
        if (!apiKey || apiKey.trim().length === 0) {
          setNotice('当前尚未保存 API Key，无法导出含密钥的口令。');
          return;
        }
      }
      const token = encodeProviderShareToken({
        name: providerName.trim() || provider.name,
        apiType: apiProtocol,
        serviceType,
        presetKey,
        baseUrl: normalizeProviderBaseUrl(baseUrl).normalized || provider.baseUrl,
        chatCompletionsPath: chatPath.trim() || provider.chatCompletionsPath,
        modelsPath: modelsPath.trim() || provider.modelsPath,
        models: models.map((m) => ({
          apiModelId: m.apiModelId,
          displayName: m.displayName,
          contextWindowTokens: m.contextWindowTokens,
          maxOutputTokens: m.maxOutputTokens,
        })),
        includeApiKey: includeKey,
        apiKey,
        pin,
      });
      setTokenOut(token);
      await Clipboard.setStringAsync(token).catch(() => {});
      setNotice(
        includeKey
          ? '已生成并复制加密口令，请仅私发给信任的人，并单独告知提取码 PIN。'
          : '已生成并复制安全配置口令（不含 API Key）。',
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '生成分享口令失败');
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
          style={[styles.sheet, { backgroundColor: theme.colors.bgGrouped }]}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.colors.text }]}>
              分享配置口令
            </Text>
            <Pressable hitSlop={8} onPress={onClose}>
              <Text
                style={[styles.closeText, { color: theme.colors.textSecondary }]}
              >
                关闭
              </Text>
            </Pressable>
          </View>

          <ScrollView keyboardShouldPersistTaps="handled">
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
                  styles.switchRow,
                  { borderBottomColor: theme.colors.separator },
                ]}
              >
                <View style={styles.switchTextWrap}>
                  <Text style={[styles.rowTitle, { color: theme.colors.text }]}>
                    包含 API Key
                  </Text>
                  <Text
                    style={[
                      styles.rowSub,
                      { color: theme.colors.textTertiary },
                    ]}
                  >
                    默认关闭，仅分享地址、协议与模型列表
                  </Text>
                </View>
                <Switch
                  accessibilityLabel="包含 API Key"
                  onValueChange={(next) => {
                    setIncludeKey(next);
                    setTokenOut('');
                    setNotice(null);
                  }}
                  testID="share-include-key-switch"
                  thumbColor="#FFFFFF"
                  trackColor={{ false: '#D1D1D6', true: PROVIDER_TEAL }}
                  value={includeKey}
                />
              </View>

              {includeKey ? (
                <View style={styles.pinBox}>
                  <Banner
                    message="仅私发给信任的人，勿发公开群！请设置 4–6 位数字提取码加密 API Key："
                    title="密钥外传提醒"
                    variant="warning"
                  />
                  <TextInput
                    keyboardType="number-pad"
                    maxLength={6}
                    onChangeText={setPin}
                    placeholder="输入 4–6 位数字 PIN（例如 260111）"
                    placeholderTextColor={theme.colors.textTertiary}
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.colors.controlBg,
                        borderColor: theme.colors.separator,
                        color: theme.colors.text,
                      },
                    ]}
                    testID="share-pin-input"
                    value={pin}
                  />
                </View>
              ) : null}

              {notice !== null ? (
                <View style={styles.noticeWrap}>
                  <Banner message={notice} title="分享状态" variant="info" />
                </View>
              ) : null}

              {tokenOut.length > 0 ? (
                <View style={styles.field}>
                  <Text
                    style={[
                      styles.fieldLabel,
                      { color: theme.colors.textTertiary },
                    ]}
                  >
                    生成口令
                  </Text>
                  <TextInput
                    editable={false}
                    multiline
                    selectTextOnFocus
                    style={[
                      styles.codeBox,
                      {
                        backgroundColor: '#18181B',
                        color: '#E4E4E7',
                      },
                    ]}
                    testID="share-token-output"
                    value={tokenOut}
                  />
                </View>
              ) : null}
            </View>

            <Button
              onPress={() => void handleGenerate()}
              title="生成并复制口令"
            />
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/**
 * 执行口令导入：默认新建副本防误覆盖，支持显式选择覆盖已有同名渠道。
 * 解密后的 API Key 仅通过 createProvider / updateProvider 写入 SecureStore，不落入 SQLite/日志。
 */
export async function executeShareImport(opts: {
  decoded: DecodedProviderShare;
  conflictStrategy: ImportConflictStrategy;
  existingProviders: readonly ProviderConfig[];
  createProvider: (
    input: {
      name: string;
      vendorPreset: 'openai' | 'custom';
      baseUrl: string;
      chatCompletionsPath: string;
      modelsPath: string;
      enabled: boolean;
      allowInsecureHttp: boolean;
      serviceType: ServiceType;
      presetKey: string | null;
    },
    apiKey: string | null,
  ) => Promise<Id | null>;
  updateProvider: (
    input: {
      id: Id;
      name: string;
      vendorPreset: 'openai' | 'custom';
      baseUrl: string;
      chatCompletionsPath: string;
      modelsPath: string;
      enabled: boolean;
      allowInsecureHttp: boolean;
      serviceType: ServiceType;
    },
    replacementKey: string | null,
  ) => Promise<boolean>;
  importModelIds: (providerId: Id, modelIds: readonly string[]) => Promise<number>;
}): Promise<{ providerId: Id; finalName: string; mode: 'created' | 'overwritten' } | null> {
  const { decoded, conflictStrategy, existingProviders } = opts;
  const conflict = findConflictingProvider(decoded.name, existingProviders);
  const vendorPreset: 'openai' | 'custom' =
    decoded.apiType === 'openai' ? 'openai' : 'custom';
  const normalizedUrl =
    normalizeProviderBaseUrl(decoded.baseUrl).normalized || decoded.baseUrl.trim();
  const allowInsecureHttp = normalizedUrl.toLowerCase().startsWith('http://');
  const nextApiKey =
    decoded.apiKey !== null && decoded.apiKey.trim().length > 0
      ? decoded.apiKey.trim()
      : null;

  if (conflict !== null && conflictStrategy === 'overwrite') {
    const ok = await opts.updateProvider(
      {
        id: conflict.id,
        name: conflict.name,
        vendorPreset,
        baseUrl: normalizedUrl,
        chatCompletionsPath: decoded.chatCompletionsPath || '/chat/completions',
        modelsPath: decoded.modelsPath || '/models',
        enabled: true,
        allowInsecureHttp,
        serviceType: decoded.serviceType,
      },
      nextApiKey,
    );
    if (!ok) {
      return null;
    }
    if (decoded.models.length > 0) {
      await opts.importModelIds(
        conflict.id,
        decoded.models.map((m) => m.apiModelId),
      );
    }
    return { providerId: conflict.id, finalName: conflict.name, mode: 'overwritten' };
  }

  const finalName = resolveUniqueProviderName(
    decoded.name,
    existingProviders.map((p) => p.name),
  );
  const createdId = await opts.createProvider(
    {
      name: finalName,
      vendorPreset,
      baseUrl: normalizedUrl,
      chatCompletionsPath: decoded.chatCompletionsPath || '/chat/completions',
      modelsPath: decoded.modelsPath || '/models',
      enabled: true,
      allowInsecureHttp,
      serviceType: decoded.serviceType,
      presetKey: decoded.presetKey,
    },
    nextApiKey,
  );
  if (createdId === null) {
    return null;
  }
  if (decoded.models.length > 0) {
    await opts.importModelIds(
      createdId,
      decoded.models.map((m) => m.apiModelId),
    );
  }
  return { providerId: createdId, finalName, mode: 'created' };
}

export interface ShareImportSheetProps {
  visible: boolean;
  onClose: () => void;
  onImported: (providerId: Id, finalName: string, mode: 'created' | 'overwritten') => void;
}

export function ShareImportSheet({
  visible,
  onClose,
  onImported,
}: ShareImportSheetProps) {
  const theme = useColorTheme();
  const providers = useProviderStore((state) => state.providers);
  const createProvider = useProviderStore((state) => state.createProvider);
  const updateProvider = useProviderStore((state) => state.updateProvider);
  const importModelIds = useProviderStore((state) => state.importModelIds);

  const [tokenInput, setTokenInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [conflictStrategy, setConflictStrategy] =
    useState<ImportConflictStrategy>('copy');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (!visible) {
      return;
    }
    setTokenInput('');
    setPinInput('');
    setConflictStrategy('copy');
    setErrorMsg(null);
    setImporting(false);
  }, [visible]);

  const inspected = useMemo(() => {
    const trimmed = tokenInput.trim();
    if (trimmed.length === 0) {
      return { decoded: null, parseError: null as string | null };
    }
    try {
      const decoded = decodeProviderShareToken(trimmed, pinInput);
      return { decoded, parseError: null as string | null };
    } catch (err) {
      return {
        decoded: null,
        parseError: err instanceof Error ? err.message : '口令解析失败',
      };
    }
  }, [tokenInput, pinInput]);

  const conflictProvider = useMemo(() => {
    if (inspected.decoded === null) {
      return null;
    }
    return findConflictingProvider(inspected.decoded.name, providers);
  }, [inspected.decoded, providers]);

  const handleImport = async () => {
    const trimmed = tokenInput.trim();
    if (trimmed.length === 0) {
      setErrorMsg('请先粘贴配置口令。');
      return;
    }
    let decoded: DecodedProviderShare;
    try {
      decoded = decodeProviderShareToken(trimmed, pinInput);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '口令解析失败');
      return;
    }
    if (decoded.requiresPin && decoded.apiKey === null) {
      setErrorMsg('检测到加密 API Key，请输入 4–6 位数字提取码（PIN）。');
      return;
    }
    setErrorMsg(null);
    setImporting(true);
    const result = await executeShareImport({
      decoded,
      conflictStrategy,
      existingProviders: providers,
      createProvider,
      updateProvider,
      importModelIds,
    });
    setImporting(false);
    if (result === null) {
      setErrorMsg('导入失败，请检查配置后重试。');
      return;
    }
    onImported(result.providerId, result.finalName, result.mode);
    onClose();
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
          style={[styles.sheet, { backgroundColor: theme.colors.bgGrouped }]}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.colors.text }]}>
              口令导入服务商
            </Text>
            <Pressable hitSlop={8} onPress={onClose}>
              <Text
                style={[styles.closeText, { color: theme.colors.textSecondary }]}
              >
                关闭
              </Text>
            </Pressable>
          </View>

          <ScrollView keyboardShouldPersistTaps="handled">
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
                  配置口令
                </Text>
                <TextInput
                  multiline
                  onChangeText={(v) => {
                    setTokenInput(v);
                    setErrorMsg(null);
                  }}
                  placeholder="粘贴 jarvisai://provider/import?config=... 口令"
                  placeholderTextColor={theme.colors.textTertiary}
                  style={[
                    styles.tokenArea,
                    {
                      backgroundColor: theme.colors.controlBg,
                      borderColor: theme.colors.separator,
                      color: theme.colors.text,
                    },
                  ]}
                  testID="share-sheet-token-input"
                  value={tokenInput}
                />
              </View>

              {inspected.decoded?.requiresPin ? (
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
                      提取码（PIN）
                    </Text>
                    <Text style={[styles.warnHint, { color: theme.colors.warning }]}>
                      检测到加密 API Key
                    </Text>
                  </View>
                  <TextInput
                    keyboardType="number-pad"
                    maxLength={6}
                    onChangeText={(v) => {
                      setPinInput(v);
                      setErrorMsg(null);
                    }}
                    placeholder="输入分享人提供的 4–6 位数字 PIN"
                    placeholderTextColor={theme.colors.textTertiary}
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.colors.controlBg,
                        borderColor: theme.colors.separator,
                        color: theme.colors.text,
                      },
                    ]}
                    testID="share-sheet-pin-input"
                    value={pinInput}
                  />
                </View>
              ) : null}

              {conflictProvider !== null ? (
                <View style={styles.field}>
                  <Text
                    style={[
                      styles.fieldLabel,
                      { color: theme.colors.textTertiary, marginBottom: spacing.xs },
                    ]}
                  >
                    同名渠道处理（已存在「{conflictProvider.name}」）
                  </Text>
                  <SegmentedControl
                    onChange={setConflictStrategy}
                    options={CONFLICT_OPTIONS}
                    value={conflictStrategy}
                  />
                </View>
              ) : null}
            </View>

            {inspected.decoded !== null ? (
              <View style={styles.previewWrap}>
                <Banner
                  message={`${inspected.decoded.name} · ${inspected.decoded.baseUrl} · ${inspected.decoded.models.length} 个模型${
                    inspected.decoded.apiKey !== null
                      ? ` · 密钥将写入 ${getSecureStorageName()}`
                      : inspected.decoded.requiresPin
                        ? ' · 含加密密钥（待输入 PIN）'
                        : ' · 不含密钥'
                  }`}
                  title="口令预览"
                  variant="info"
                />
              </View>
            ) : null}

            {(errorMsg ?? inspected.parseError) !== null ? (
              <View style={styles.previewWrap}>
                <Banner
                  message={errorMsg ?? inspected.parseError ?? ''}
                  title="无法导入"
                  variant="warning"
                />
              </View>
            ) : null}

            <Button
              disabled={importing || tokenInput.trim().length === 0}
              onPress={() => void handleImport()}
              title={importing ? '导入中…' : '解析并导入'}
            />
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
  warnHint: {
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
  tokenArea: {
    borderRadius: radii.small,
    borderWidth: StyleSheet.hairlineWidth,
    fontFamily: 'monospace',
    fontSize: 12,
    minHeight: 74,
    padding: spacing.md,
    textAlignVertical: 'top',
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
  pinBox: {
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  noticeWrap: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
  },
  previewWrap: {
    marginBottom: spacing.md,
  },
  codeBox: {
    borderRadius: radii.small,
    fontFamily: 'monospace',
    fontSize: 11.5,
    marginTop: spacing.xs,
    minHeight: 68,
    padding: spacing.md,
    textAlignVertical: 'top',
  },
});
