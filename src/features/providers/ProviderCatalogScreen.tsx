import { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { router, Stack } from 'expo-router';
import {
  Banner,
  Button,
  GroupedSection,
  Row,
  Screen,
  SegmentedControl,
} from '@/components/ui';
import type { SegmentedControlOption } from '@/components/ui/SegmentedControl';
import { spacing, typography } from '@/constants/theme';
import { useColorTheme } from '@/hooks/useColorTheme';
import {
  PROVIDER_CATALOG,
  serviceTypeLabel,
  type ProviderCatalogEntry,
} from '@/services/providers/providerCatalog';
import {
  decodeProviderShareToken,
  findConflictingProvider,
  type DecodedProviderShare,
} from '@/services/providers/providerShareToken';
import { useProviderStore } from '@/stores/providerStore';
import {
  executeShareImport,
  type ImportConflictStrategy,
} from './ProviderShareSheets';
import {
  recognizeProviderUrl,
  type RecognitionResult,
} from '@/services/providers/urlRecognizer';
import { FormTextField } from './components';
import { fuzzySearch } from '@/utils/fuzzySearch';

type CatalogTab = 'presets' | 'import';

const CATALOG_TABS: readonly SegmentedControlOption<CatalogTab>[] = [
  { value: 'presets', label: '预设厂商' },
  { value: 'import', label: '口令导入' },
];

const CONFLICT_STRATEGY_OPTIONS: readonly SegmentedControlOption<ImportConflictStrategy>[] = [
  { value: 'copy', label: '新建副本（默认）' },
  { value: 'overwrite', label: '覆盖已有' },
];

let pendingShareImport: DecodedProviderShare | null = null;

export function consumePendingShareImport(): DecodedProviderShare | null {
  const val = pendingShareImport;
  pendingShareImport = null;
  return val;
}

/**
 * 添加服务商（T1.6.2）：预设优先 + 口令导入。
 */

function modelCountLabel(entry: ProviderCatalogEntry): string {
  if (entry.models.length === 0) {
    return entry.baseUrl !== null ? '已预填端点' : '手动填写地址';
  }
  return `${entry.models.length} 个预设模型`;
}

function openCreate(entry: ProviderCatalogEntry, baseUrl?: string): void {
  const query = new URLSearchParams({ preset: entry.key });
  if (baseUrl !== undefined && baseUrl.length > 0) {
    query.set('baseUrl', baseUrl);
  }
  router.push(`/providers/create?${query.toString()}`);
}

export function ProviderCatalogScreen() {
  const theme = useColorTheme();
  const [activeTab, setActiveTab] = useState<CatalogTab>('presets');
  const [urlInput, setUrlInput] = useState('');
  const [query, setQuery] = useState('');
  const [recognition, setRecognition] = useState<RecognitionResult | null>(null);
  const [shareTokenInput, setShareTokenInput] = useState('');
  const [sharePinInput, setSharePinInput] = useState('');
  const [shareError, setShareError] = useState<string | null>(null);
  const [decodedPreview, setDecodedPreview] = useState<DecodedProviderShare | null>(null);
  const [conflictStrategy, setConflictStrategy] =
    useState<ImportConflictStrategy>('copy');
  const providers = useProviderStore((state) => state.providers);
  const createProvider = useProviderStore((state) => state.createProvider);
  const updateProvider = useProviderStore((state) => state.updateProvider);
  const importModelIds = useProviderStore((state) => state.importModelIds);

  const handleParseShareToken = () => {
    setShareError(null);
    try {
      const decoded = decodeProviderShareToken(shareTokenInput, sharePinInput);
      setDecodedPreview(decoded);
      if (decoded.requiresPin && decoded.apiKey === null) {
        setShareError('该口令包含加密的 API Key，请输入 4–6 位数字提取码后再次点击解析。');
      }
    } catch (err) {
      setDecodedPreview(null);
      setShareError(err instanceof Error ? err.message : '口令解析失败');
    }
  };

  const handleConfirmShareImport = async () => {
    if (!decodedPreview) return;
    if (decodedPreview.requiresPin && decodedPreview.apiKey === null) {
      setShareError('请先输入正确的提取码并解析出 API Key。');
      return;
    }
    if (providers.length === 0) {
      pendingShareImport = decodedPreview;
      router.push('/providers/create?importToken=1');
      return;
    }
    const result = await executeShareImport({
      decoded: decodedPreview,
      conflictStrategy,
      existingProviders: providers,
      createProvider,
      updateProvider,
      importModelIds,
    });
    if (result !== null) {
      router.replace(`/providers/${result.providerId}`);
    } else {
      pendingShareImport = decodedPreview;
      router.push('/providers/create?importToken=1');
    }
  };

  const searchedEntries = useMemo(() => {
    const matches = fuzzySearch(PROVIDER_CATALOG, query, (entry) => [
      entry.displayName,
      entry.vendorLabel,
      entry.key,
      ...entry.aliases,
      ...entry.models.flatMap((model) => [
        model.displayName,
        model.modelId,
        ...model.aliases,
      ]),
    ]).map((result) => result.item);
    return matches.length > 0 ? matches : [...PROVIDER_CATALOG];
  }, [query]);
  const searchedGroups = useMemo(() => ({
    subscription: searchedEntries.filter((entry) => entry.serviceType === 'subscription'),
    payAsYouGo: searchedEntries.filter((entry) => entry.serviceType === 'pay_as_you_go'),
    custom: searchedEntries.filter((entry) => entry.serviceType === 'custom'),
  }), [searchedEntries]);

  const runRecognition = () => {
    if (urlInput.trim().length === 0) {
      setRecognition(null);
      return;
    }
    setRecognition(recognizeProviderUrl(urlInput));
  };

  const renderEntryRow = (entry: ProviderCatalogEntry) => (
    <Row
      key={entry.key}
      onPress={() => openCreate(entry)}
      title={entry.displayName}
      value={modelCountLabel(entry)}
    />
  );

  return (
    <>
      <Stack.Screen options={{ title: '添加服务商' }} />
      <Screen
        subtitle="选择预设或粘贴分享口令，填好 Key 即可使用。"
        title="添加服务商"
      >
        <View style={styles.tabWrap}>
          <SegmentedControl
            onChange={setActiveTab}
            options={CATALOG_TABS}
            value={activeTab}
          />
        </View>

        {activeTab === 'import' ? (
          <GroupedSection
            footer="支持不含 Key 的配置口令，或含 Key + 4–6 位提取码（PIN）的加密口令。"
            title="口令导入"
          >
            <View style={styles.importBox}>
              <TextInput
                multiline
                onChangeText={(v) => {
                  setShareTokenInput(v);
                  setShareError(null);
                }}
                placeholder="粘贴 jarvisai://provider/import?config=..."
                placeholderTextColor={theme.colors.textTertiary}
                style={[
                  styles.tokenInput,
                  {
                    backgroundColor: theme.colors.controlBg,
                    borderColor: theme.colors.separator,
                    color: theme.colors.text,
                  },
                ]}
                testID="share-import-token-input"
                value={shareTokenInput}
              />
              <FormTextField
                keyboardType="number-pad"
                label="提取码 PIN（若口令含加密 Key）"
                onChangeText={setSharePinInput}
                placeholder="4–6 位数字提取码，无 Key 口令可留空"
                value={sharePinInput}
              />
              {shareError !== null ? (
                <Banner message={shareError} title="无法解析" variant="warning" />
              ) : null}
              {decodedPreview !== null ? (
                <Banner
                  message={`${decodedPreview.name} · ${decodedPreview.baseUrl} · ${decodedPreview.models.length} 个模型 · ${
                    decodedPreview.hasKey
                      ? decodedPreview.apiKey !== null
                        ? '已解密 API Key'
                        : '含加密 Key（待输入提取码）'
                      : '不含 Key'
                  }`}
                  title="口令预览"
                  variant="info"
                />
              ) : null}
              {decodedPreview !== null &&
              findConflictingProvider(decodedPreview.name, providers) !== null ? (
                <View style={styles.conflictBox}>
                  <Text
                    style={[
                      styles.suggestionLabel,
                      { color: theme.colors.textSecondary, paddingHorizontal: 0 },
                    ]}
                  >
                    同名渠道处理
                  </Text>
                  <SegmentedControl
                    onChange={setConflictStrategy}
                    options={CONFLICT_STRATEGY_OPTIONS}
                    value={conflictStrategy}
                  />
                </View>
              ) : null}
              <View style={styles.buttonRow}>
                <Button
                  disabled={shareTokenInput.trim().length === 0}
                  onPress={handleParseShareToken}
                  title="解析口令"
                  variant="secondary"
                />
                {decodedPreview !== null &&
                (!decodedPreview.requiresPin || decodedPreview.apiKey !== null) ? (
                  <Button
                    onPress={() => void handleConfirmShareImport()}
                    title="填入配置并导入"
                  />
                ) : null}
              </View>
            </View>
          </GroupedSection>
        ) : (
          <>
        <GroupedSection title="搜索厂商">
          <FormTextField
            label="厂商名称"
            onChangeText={setQuery}
            placeholder="搜索厂商或模型"
            value={query}
          />
          {query.trim().length > 0 && searchedEntries.length === 0 ? (
            <View style={styles.resultBlock}>
              <Text style={[styles.suggestionLabel, { color: theme.colors.textSecondary }]}>
                没有匹配的厂商，可使用下方自定义服务商。
              </Text>
            </View>
          ) : null}
        </GroupedSection>

        <GroupedSection
          footer="输入官方 API 地址可自动匹配预设；本机/代理地址会按自定义处理。"
          title="按 API 地址识别"
        >
          <FormTextField
            keyboardType="url"
            label="API Base URL"
            onChangeText={setUrlInput}
            placeholder="https://api.deepseek.com"
            value={urlInput}
          />
          <View style={styles.buttonRow}>
            <Button
              disabled={urlInput.trim().length === 0}
              onPress={runRecognition}
              title="识别服务商"
              variant="secondary"
            />
          </View>
          {recognition === null && query.trim().length > 0 ? (
            <View style={styles.resultBlock}>
              <Text style={[styles.suggestionLabel, { color: theme.colors.textSecondary }]}>匹配厂商</Text>
              {searchedEntries.slice(0, 4).map((entry) => (
                <Row
                  key={`match-${entry.key}`}
                  onPress={() => openCreate(entry)}
                  title={entry.displayName}
                  value={serviceTypeLabel(entry.serviceType)}
                />
              ))}
            </View>
          ) : null}
          {recognition !== null ? (
            <View style={styles.resultBlock}>
              <Banner
                message={recognition.notes.join(' ')}
                title={
                  recognition.status === 'recognized'
                    ? '已识别'
                    : recognition.status === 'possible'
                      ? '可能识别'
                      : '未识别'
                }
                variant={
                  recognition.status === 'recognized'
                    ? 'success'
                    : recognition.status === 'possible'
                      ? 'warning'
                      : 'info'
                }
              />
              {recognition.candidates.map((item) => (
                <Row
                  key={item.presetKey}
                  onPress={() => {
                    const entry = PROVIDER_CATALOG.find(
                      (candidate) => candidate.key === item.presetKey,
                    );
                    if (entry !== undefined) {
                      openCreate(entry, recognition.normalizedUrl);
                    }
                  }}
                  title={`使用「${item.displayName}」`}
                  value={item.reason}
                />
              ))}
            </View>
          ) : null}
        </GroupedSection>

        <GroupedSection
          footer="订阅型服务按订阅计费，不写入 Token 按量账本。"
          title={`订阅服务（${searchedGroups.subscription.length}）`}
        >
          {searchedGroups.subscription.map(renderEntryRow)}
        </GroupedSection>

        <GroupedSection
          footer="按量付费服务共用开发预算与 Token 流水。"
          title={`按量付费（${searchedGroups.payAsYouGo.length}）`}
        >
          {searchedGroups.payAsYouGo.map(renderEntryRow)}
        </GroupedSection>

        <GroupedSection title={`自定义（${searchedGroups.custom.length}）`}>
          {searchedGroups.custom.map(renderEntryRow)}
        </GroupedSection>
          </>
        )}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  tabWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
  },
  importBox: {
    gap: spacing.sm,
    padding: spacing.lg,
  },
  tokenInput: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    fontFamily: 'monospace',
    fontSize: 12,
    minHeight: 72,
    padding: spacing.md,
    textAlignVertical: 'top',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  resultBlock: {
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  suggestionLabel: {
    ...typography.footnote,
    fontWeight: '600',
    paddingHorizontal: spacing.lg,
  },
  footerNote: {
    ...typography.footnote,
    paddingHorizontal: spacing.page,
    paddingVertical: spacing.md,
  },
  conflictBox: {
    gap: spacing.xs,
  },
});
