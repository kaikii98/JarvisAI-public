import { useEffect, useMemo, useRef, useState } from 'react';
import { router } from 'expo-router';
import {
  getCatalogEntry,
  type ProviderCatalogEntry,
} from '@/services/providers/providerCatalog';
import type { ShareModelSummary } from '@/services/providers/providerShareToken';
import {
  deriveDefaultProviderName,
  normalizeProviderBaseUrl,
  validateProviderConfig,
} from '@/services/providers/providerValidator';
import { useProviderStore } from '@/stores/providerStore';
import type { Id } from '@/types/jarvis-contracts';
import type {
  ProviderConfig,
  ServiceType,
  VendorPreset,
} from '@/types/provider';
import { consumePendingShareImport } from './ProviderCatalogScreen';

export type ApiProtocol = 'openai' | 'anthropic' | 'gemini';

export function inferProtocolFromProvider(
  provider: Pick<ProviderConfig, 'baseUrl' | 'chatCompletionsPath'>,
): ApiProtocol {
  if (provider.chatCompletionsPath.includes('messages')) {
    return 'anthropic';
  }
  if (provider.baseUrl.toLowerCase().includes('generativelanguage.googleapis.com')) {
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
  const importCatalogModelsAction = useProviderStore(
    (state) => state.importCatalogModels,
  );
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
  const [selectedPresetModelIds, setSelectedPresetModelIds] = useState<string[]>([]);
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

  // 创建页：按目录预设铺底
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
    setSelectedPresetModelIds(
      catalogEntry.models.map((presetModel) => presetModel.modelId),
    );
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

  const togglePresetModel = (modelId: string) => {
    setSelectedPresetModelIds((current) =>
      current.includes(modelId)
        ? current.filter((item) => item !== modelId)
        : [...current, modelId],
    );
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
      if (
        presetKey !== null &&
        selectedPresetModelIds.length > 0 &&
        catalogEntry !== null
      ) {
        await importCatalogModelsAction(
          createdId,
          presetKey,
          selectedPresetModelIds,
        );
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
    selectedPresetModelIds,
    togglePresetModel,
    showAdvanced,
    setShowAdvanced,
    formError,
    setFormError,
    persistProvider,
  };
}
