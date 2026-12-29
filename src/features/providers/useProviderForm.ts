import { useEffect, useMemo, useRef, useState } from 'react';
import { router } from 'expo-router';
import {
  getCatalogEntry,
  presetPriceToNewPrice,
  type PresetModel,
  type ProviderCatalogEntry,
} from '@/services/providers/providerCatalog';
import {
  resolvedPriceToNewPrice,
  resolveModelDefaults,
} from '@/services/providers/modelDefaultsResolver';
import {
  fetchProviderModels,
  type ModelFetchResult,
} from '@/services/providers/providerModelFetcher';
import type { ShareModelSummary } from '@/services/providers/providerShareToken';
import {
  deriveDefaultProviderName,
  isValidHttpUrl,
  normalizeProviderBaseUrl,
  validateProviderConfig,
} from '@/services/providers/providerValidator';
import { useProviderStore } from '@/stores/providerStore';
import type { Id } from '@/types/jarvis-contracts';
import type {
  ModelConfig,
  NewPriceInput,
  ProviderConfig,
  ServiceType,
  VendorPreset,
} from '@/types/provider';
import { consumePendingShareImport } from './ProviderCatalogScreen';

export type ApiProtocol = 'openai' | 'anthropic' | 'gemini';

/** 按逗号（中英文）、顿号或换行批量解析模型 ID，自动 trim、去空、去重。 */
export function parseBatchModelIds(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,，、\r\n]+/)) {
    const trimmed = part.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function clonePresetToDraftModel(
  preset: PresetModel,
  index: number,
): ModelConfig {
  const now = Date.now();
  return {
    id: `draft_preset_${index}_${preset.modelId}`,
    providerId: 'new',
    apiModelId: preset.modelId,
    displayName: preset.displayName,
    roleTag: null,
    enabled: true,
    contextWindowTokens: preset.contextWindowTokens,
    maxOutputTokens: Math.min(preset.maxOutputTokens, 393216),
    maxTokensField: 'max_tokens',
    thinkingMode: preset.reasoning ? 'enabled' : 'omit',
    supportsTemperature: !preset.reasoning,
    supportsImages: preset.supportsImages,
    supportsTools: preset.supportsTools,
    reasoningOptions: preset.reasoning
      ? [{ type: 'toggle' as const }]
      : null,
    defaultThinkingLevel: null,
    metadataSource: 'preset_catalog',
    metadataUpdatedAt: null,
    metadataVerifiedAt: null,
    contextStatus: null,
    reasoningStatus: null,
    isUserModified: false,
    metadataNote: `目录预设（${preset.source}），未在本机实测`,
    firstReplyDelayMs: 60000,
    idleTimeoutMs: 45000,
    createdAt: now + index,
    updatedAt: now + index,
  };
}

export function inferProtocolFromProvider(
  provider: Pick<ProviderConfig, 'baseUrl' | 'chatCompletionsPath'>,
): ApiProtocol {
  if (provider.chatCompletionsPath.includes('messages')) {
    return 'anthropic';
  }
  if (
    provider.baseUrl
      .toLowerCase()
      .includes('generativelanguage.googleapis.com')
  ) {
    return 'gemini';
  }
  return 'openai';
}

export function detectProtocolFromUrl(url: string): ApiProtocol | null {
  const lower = url.toLowerCase();
  if (lower.includes('anthropic.com')) {
    return 'anthropic';
  }
  if (lower.includes('generativelanguage.googleapis.com')) {
    return 'gemini';
  }
  return null;
}

export interface UseProviderFormOptions {
  routeId: string;
  presetParamKey: string | null;
  paramBaseUrl: string | null;
  importTokenFlag: boolean;
}

export function useProviderForm({
  routeId,
  presetParamKey,
  paramBaseUrl,
  importTokenFlag,
}: UseProviderFormOptions) {
  const isCreate = routeId === 'new';
  const catalogEntry: ProviderCatalogEntry | null = useMemo(
    () => getCatalogEntry(presetParamKey),
    [presetParamKey],
  );

  const provider = useProviderStore((state) =>
    state.providers.find((item) => item.id === routeId),
  );
  const storedSessionHeader = useProviderStore(
    (state) => state.sessionHeaders[routeId] ?? '',
  );
  const createProviderAction = useProviderStore((state) => state.createProvider);
  const updateProviderAction = useProviderStore((state) => state.updateProvider);
  const saveModelAction = useProviderStore((state) => state.saveModel);
  const setProviderSessionHeader = useProviderStore(
    (state) => state.setProviderSessionHeader,
  );

  const [name, setName] = useState('');
  const [apiProtocol, setApiProtocol] = useState<ApiProtocol>('openai');
  const [vendorPreset, setVendorPreset] = useState<VendorPreset>('openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [chatPath, setChatPath] = useState('/chat/completions');
  const [modelsPath, setModelsPath] = useState('/models');
  const [serviceType, setServiceType] = useState<ServiceType>('pay_as_you_go');
  const [presetKey, setPresetKey] = useState<string | null>(null);
  const [sessionHeader, setSessionHeader] = useState('');
  const [allowInsecureHttp, setAllowInsecureHttp] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  /** 创建态深拷贝的模型草稿列表：支持修改预设模型 ID、删除旧预设模型、批量添加新模型。 */
  const [draftPresetModels, setDraftPresetModels] = useState<ModelConfig[]>([]);
  /** 记录草稿 model.id → 原始预设对象，用于在落库时保留价格信息，同时绝不污染静态常量。 */
  const sourcePresetByDraftIdRef = useRef<Map<string, PresetModel>>(new Map());
  /** 记录草稿 model.id → 价格输入（包含手动添加、自动匹配预设、以及单模型微调修改的价格）。 */
  const draftPricesByIdRef = useRef<Map<string, NewPriceInput | null>>(new Map());
  const [importedModels, setImportedModels] = useState<ShareModelSummary[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [protocolLockedByUser, setProtocolLockedByUser] = useState(false);
  const protocolManuallySelectedRef = useRef(false);

  // 口令导入：从内存一次性读取解析结果（密钥不落 URL 或 SQLite）
  useEffect(() => {
    if (!isCreate || !importTokenFlag) {
      return;
    }
    const imported = consumePendingShareImport();
    if (imported === null) {
      return;
    }
    setName(imported.name);
    setApiProtocol(imported.apiType);
    protocolManuallySelectedRef.current = false;
    setProtocolLockedByUser(false);
    setServiceType(imported.serviceType);
    setPresetKey(imported.presetKey);
    setBaseUrl(imported.baseUrl);
    setChatPath(imported.chatCompletionsPath);
    setModelsPath(imported.modelsPath);
    setImportedModels(imported.models);
    if (imported.apiKey !== null && imported.apiKey.length > 0) {
      setApiKeyInput(imported.apiKey);
    }
  }, [isCreate, importTokenFlag]);

  // 创建页：深拷贝目录预设，确保用户改动不会污染 providerCatalog.ts 静态常量
  useEffect(() => {
    if (!isCreate || catalogEntry === null) {
      return;
    }
    const resolvedProtocol: ApiProtocol =
      catalogEntry.apiType ??
      (catalogEntry.key === 'anthropic'
        ? 'anthropic'
        : catalogEntry.key === 'gemini'
          ? 'gemini'
          : 'openai');
    setName(catalogEntry.displayName);
    setApiProtocol(resolvedProtocol);
    protocolManuallySelectedRef.current = false;
    setProtocolLockedByUser(false);
    setVendorPreset(catalogEntry.vendorPreset);
    setBaseUrl(paramBaseUrl ?? catalogEntry.baseUrl ?? 'https://');
    setChatPath(catalogEntry.chatCompletionsPath);
    setModelsPath(catalogEntry.modelsPath ?? '/models');
    setServiceType(catalogEntry.serviceType);
    setPresetKey(catalogEntry.key);
    setSessionHeader(
      catalogEntry.key === 'opencode_go' ? 'x-opencode-session' : '',
    );
    const sourceMap = new Map<string, PresetModel>();
    const priceMap = new Map<string, NewPriceInput | null>();
    const cloned = catalogEntry.models.map((presetModel, idx) => {
      const draft = clonePresetToDraftModel(presetModel, idx);
      sourceMap.set(draft.id, { ...presetModel });
      priceMap.set(draft.id, presetPriceToNewPrice('', presetModel));
      return draft;
    });
    sourcePresetByDraftIdRef.current = sourceMap;
    draftPricesByIdRef.current = priceMap;
    setDraftPresetModels(cloned);
    if (paramBaseUrl === null && catalogEntry.baseUrl === null) {
      setShowAdvanced(true);
    }
  }, [isCreate, catalogEntry, paramBaseUrl]);

  // 编辑页：从已保存 Provider 预填
  useEffect(() => {
    if (isCreate || provider === undefined) {
      return;
    }
    setName(provider.name);
    setVendorPreset(provider.vendorPreset);
    setBaseUrl(provider.baseUrl);
    setChatPath(provider.chatCompletionsPath);
    setModelsPath(provider.modelsPath);
    setAllowInsecureHttp(provider.allowInsecureHttp);
    setServiceType(provider.serviceType);
    setPresetKey(provider.presetKey);
    setApiProtocol(inferProtocolFromProvider(provider));
    protocolManuallySelectedRef.current = false;
    setProtocolLockedByUser(false);
    setSessionHeader(
      storedSessionHeader ||
        (provider.presetKey === 'opencode_go' ? 'x-opencode-session' : ''),
    );
  }, [isCreate, provider, storedSessionHeader]);

  const handleSelectProtocol = (protocol: ApiProtocol) => {
    protocolManuallySelectedRef.current = true;
    setProtocolLockedByUser(true);
    setApiProtocol(protocol);
    if (protocol === 'anthropic') {
      setVendorPreset('custom');
      setChatPath('/v1/messages');
    } else if (protocol === 'gemini') {
      setVendorPreset('custom');
      setChatPath('/chat/completions');
    } else {
      setVendorPreset('openai');
      setChatPath('/chat/completions');
    }
  };

  const handleBaseUrlChange = (nextUrl: string) => {
    setBaseUrl(nextUrl);
    if (!protocolManuallySelectedRef.current) {
      const detected = detectProtocolFromUrl(nextUrl);
      if (detected !== null) {
        setApiProtocol(detected);
        if (detected === 'anthropic') {
          setVendorPreset('custom');
          setChatPath('/v1/messages');
        } else if (detected === 'gemini') {
          setVendorPreset('custom');
          setChatPath('/chat/completions');
        }
      }
    }
  };

  const urlNorm = useMemo(() => normalizeProviderBaseUrl(baseUrl), [baseUrl]);

  const selectedPresetModelIds = useMemo(
    () => draftPresetModels.filter((m) => m.enabled).map((m) => m.apiModelId),
    [draftPresetModels],
  );

  const togglePresetModel = (modelIdOrDraftId: string) => {
    setDraftPresetModels((current) =>
      current.map((item) =>
        item.id === modelIdOrDraftId || item.apiModelId === modelIdOrDraftId
          ? { ...item, enabled: !item.enabled }
          : item,
      ),
    );
  };

  const updateDraftPresetModel = (
    updated: ModelConfig,
    priceInput?: NewPriceInput | null,
  ) => {
    if (priceInput !== undefined) {
      draftPricesByIdRef.current.set(updated.id, priceInput);
    }
    setDraftPresetModels((current) =>
      current.map((item) => (item.id === updated.id ? updated : item)),
    );
  };

  const removeDraftPresetModel = (draftId: string) => {
    sourcePresetByDraftIdRef.current.delete(draftId);
    draftPricesByIdRef.current.delete(draftId);
    setDraftPresetModels((current) =>
      current.filter((item) => item.id !== draftId),
    );
  };

  const getDraftPrice = (draftId: string): NewPriceInput | null => {
    return draftPricesByIdRef.current.get(draftId) ?? null;
  };

  const addDraftCustomModel = (payload: {
    apiModelId: string;
    displayName: string;
    contextWindowTokens: number;
    maxOutputTokens: number;
    supportsImages: boolean;
    reasoning: boolean;
    priceInput: NewPriceInput | null;
    isUserModified: boolean;
    metadataSource: string;
  }): boolean => {
    const id = payload.apiModelId.trim();
    if (id.length === 0) {
      return false;
    }
    if (draftPresetModels.some((item) => item.apiModelId.trim() === id)) {
      return false;
    }
    const now = Date.now();
    const draftId = `draft_manual_${now}_${id}`;
    draftPricesByIdRef.current.set(draftId, payload.priceInput);
    setDraftPresetModels((current) => [
      ...current,
      {
        id: draftId,
        providerId: 'new',
        apiModelId: id,
        displayName: payload.displayName.trim() || id,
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
        defaultThinkingLevel: null,
        metadataSource: payload.metadataSource,
        metadataUpdatedAt: null,
        metadataVerifiedAt: null,
        contextStatus: null,
        reasoningStatus: null,
        isUserModified: payload.isUserModified,
        metadataNote: null,
        firstReplyDelayMs: 60000,
        idleTimeoutMs: 45000,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    return true;
  };

  const addDraftPresetModels = (
    rawIds: string,
    optionalDisplayName?: string,
  ): number => {
    const parsedIds = parseBatchModelIds(rawIds);
    if (parsedIds.length === 0) {
      return 0;
    }
    const existingIds = new Set(
      draftPresetModels.map((item) => item.apiModelId.trim()),
    );
    const additions: ModelConfig[] = [];
    const now = Date.now();
    for (let i = 0; i < parsedIds.length; i++) {
      const id = parsedIds[i]!;
      if (existingIds.has(id)) {
        continue;
      }
      existingIds.add(id);
      const defaults = resolveModelDefaults(id);
      const hasCustomName =
        parsedIds.length === 1 &&
        optionalDisplayName !== undefined &&
        optionalDisplayName.trim().length > 0;
      const displayName = hasCustomName
        ? optionalDisplayName.trim()
        : defaults.matched
          ? defaults.displayName
          : id;
      const draftId = `draft_manual_${now}_${i}_${id}`;
      draftPricesByIdRef.current.set(
        draftId,
        resolvedPriceToNewPrice('', defaults),
      );
      additions.push({
        id: draftId,
        providerId: 'new',
        apiModelId: id,
        displayName,
        roleTag: null,
        enabled: true,
        contextWindowTokens: defaults.contextWindowTokens,
        maxOutputTokens: defaults.maxOutputTokens,
        maxTokensField: 'max_tokens',
        thinkingMode: defaults.reasoning ? 'enabled' : 'omit',
        supportsTemperature: !defaults.reasoning,
        supportsImages: defaults.supportsImages,
        supportsTools: defaults.supportsTools,
        reasoningOptions: defaults.reasoningOptions,
        defaultThinkingLevel: null,
        metadataSource: defaults.matched ? 'preset_default' : 'fallback_default',
        metadataUpdatedAt: null,
        metadataVerifiedAt: null,
        contextStatus: null,
        reasoningStatus: null,
        isUserModified: false,
        metadataNote: null,
        firstReplyDelayMs: 60000,
        idleTimeoutMs: 45000,
        createdAt: now + i,
        updatedAt: now + i,
      });
    }
    if (additions.length > 0) {
      setDraftPresetModels((current) => [...current, ...additions]);
    }
    return additions.length;
  };

  const fetchDraftModels = async (): Promise<ModelFetchResult> => {
    const normalizedUrl = normalizeProviderBaseUrl(baseUrl).normalized;
    const urlCheck = isValidHttpUrl(normalizedUrl);
    if (!urlCheck.ok) {
      return {
        ok: false,
        phase: 'unsupported',
        message: urlCheck.reason,
        httpStatus: null,
        providerCode: null,
      };
    }
    const key = apiKeyInput.trim();
    if (key.length === 0) {
      return {
        ok: false,
        phase: 'no_key',
        message: '请先填写 API Key，再拉取可用模型。',
        httpStatus: null,
        providerCode: null,
      };
    }
    const tempProvider: ProviderConfig = {
      id: 'draft',
      name: name.trim() || deriveDefaultProviderName(normalizedUrl) || 'draft',
      vendorPreset,
      protocol: 'openai_chat',
      baseUrl: normalizedUrl,
      chatCompletionsPath: chatPath.trim() || '/chat/completions',
      modelsPath: modelsPath.trim() || '/models',
      enabled: true,
      serviceType,
      presetKey,
      allowInsecureHttp,
      supportsStream: true,
      supportsUsage: true,
      supportsStreamUsage: false,
      supportsModelsEndpoint: true,
      health: {
        status: 'unknown',
        checkedAt: null,
        latencyMs: null,
        errorCode: null,
      },
      sortOrder: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    return fetchProviderModels(tempProvider, key);
  };

  const persistProvider = async (): Promise<Id | null> => {
    setFormError(null);
    const normalizedUrl = normalizeProviderBaseUrl(baseUrl).normalized;
    const effectiveName =
      name.trim().length === 0
        ? deriveDefaultProviderName(normalizedUrl)
        : name.trim();
    const draft = {
      name: effectiveName,
      baseUrl: normalizedUrl,
      chatCompletionsPath: chatPath.trim() || '/chat/completions',
      allowInsecureHttp,
    };
    const issues = validateProviderConfig(draft);
    if (issues.length > 0) {
      setFormError(issues.map((issue) => issue.message).join(' '));
      return null;
    }
    if (isCreate && apiKeyInput.trim().length === 0) {
      setFormError('请填写 API Key。');
      return null;
    }

    if (isCreate) {
      const createdId = await createProviderAction(
        {
          name: draft.name,
          vendorPreset,
          baseUrl: draft.baseUrl,
          chatCompletionsPath: draft.chatCompletionsPath,
          modelsPath: modelsPath.trim() || '/models',
          enabled: true,
          allowInsecureHttp,
          serviceType,
          presetKey,
        },
        apiKeyInput.trim().length > 0 ? apiKeyInput.trim() : null,
      );
      if (createdId === null) {
        return null;
      }
      if (sessionHeader.trim().length > 0) {
        await setProviderSessionHeader(createdId, sessionHeader.trim());
      }
      // 创建态保存用户编辑后的模型草稿（包含修改过 ID 的预设模型、批量添加的模型；已删除的旧预设不会落库）
      if (draftPresetModels.length > 0) {
        for (const item of draftPresetModels) {
          if (!item.enabled) {
            continue;
          }
          const sourcePreset = sourcePresetByDraftIdRef.current.get(item.id);
          const priceInput =
            draftPricesByIdRef.current.get(item.id) ??
            (sourcePreset !== undefined
              ? presetPriceToNewPrice('', sourcePreset)
              : null);
          await saveModelAction(
            {
              providerId: createdId,
              apiModelId: item.apiModelId,
              displayName: item.displayName,
              roleTag: item.roleTag,
              enabled: true,
              contextWindowTokens: item.contextWindowTokens,
              maxOutputTokens: item.maxOutputTokens,
              maxTokensField: item.maxTokensField,
              thinkingMode: item.thinkingMode,
              supportsTemperature: item.supportsTemperature,
              supportsImages: item.supportsImages,
              supportsTools: item.supportsTools,
              reasoningOptions: item.reasoningOptions,
              defaultThinkingLevel: item.defaultThinkingLevel,
              metadataSource: item.isUserModified ? 'user' : item.metadataSource,
              metadataNote: item.metadataNote,
              isUserModified: item.isUserModified,
              firstReplyDelayMs: item.firstReplyDelayMs,
              idleTimeoutMs: item.idleTimeoutMs,
            },
            priceInput,
          );
        }
      } else if (importedModels.length > 0) {
        for (const item of importedModels) {
          await saveModelAction(
            {
              providerId: createdId,
              apiModelId: item.apiModelId,
              displayName: item.displayName,
              roleTag: null,
              enabled: true,
              contextWindowTokens: item.contextWindowTokens,
              maxOutputTokens: item.maxOutputTokens,
              maxTokensField: 'max_tokens',
              thinkingMode: 'omit',
              supportsTemperature: true,
              firstReplyDelayMs: 60000,
              idleTimeoutMs: 45000,
            },
            null,
          );
        }
      }
      router.replace(`/providers/${createdId}`);
      return createdId;
    }

    const nextKey = apiKeyInput.trim().length === 0 ? null : apiKeyInput.trim();
    const updateOk = await updateProviderAction(
      {
        id: routeId,
        name: draft.name,
        vendorPreset,
        baseUrl: draft.baseUrl,
        chatCompletionsPath: draft.chatCompletionsPath,
        modelsPath: modelsPath.trim() || '/models',
        enabled: provider?.enabled ?? true,
        allowInsecureHttp,
        serviceType,
      },
      nextKey,
    );
    if (!updateOk) {
      return null;
    }
    await setProviderSessionHeader(routeId, sessionHeader.trim() || null);
    if (nextKey !== null) {
      setApiKeyInput('');
    }
    return routeId;
  };

  return {
    isCreate,
    catalogEntry,
    provider,
    name,
    setName,
    apiProtocol,
    handleSelectProtocol,
    protocolLockedByUser,
    vendorPreset,
    baseUrl,
    handleBaseUrlChange,
    urlNorm,
    chatPath,
    setChatPath,
    modelsPath,
    setModelsPath,
    serviceType,
    setServiceType,
    presetKey,
    sessionHeader,
    setSessionHeader,
    allowInsecureHttp,
    setAllowInsecureHttp,
    apiKeyInput,
    setApiKeyInput,
    draftPresetModels,
    selectedPresetModelIds,
    togglePresetModel,
    updateDraftPresetModel,
    removeDraftPresetModel,
    addDraftPresetModels,
    addDraftCustomModel,
    getDraftPrice,
    fetchDraftModels,
    showAdvanced,
    setShowAdvanced,
    formError,
    setFormError,
    persistProvider,
  };
}
