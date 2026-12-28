import { describe, expect, it, jest } from '@jest/globals';
import {
  decodeProviderShareToken,
  encodeProviderShareToken,
  isValidSharePin,
} from '@/services/providers/providerShareToken';
import {
  deriveDefaultProviderName,
  normalizeProviderBaseUrl,
} from '@/services/providers/providerValidator';
import { testProviderConnection } from '@/services/providers/providerConnectionTester';
import type { ProviderConfig } from '@/types/provider';
import type { SecureKeyStore } from '@/services/security/apiKeyStore';
import type { BudgetGuard } from '@/services/budget/budgetGuard';

describe('Provider Share Token, URL Normalization & Zero-Token Probe', () => {
  it('exports and imports provider config without API key', () => {
    const token = encodeProviderShareToken({
      name: 'OpenCode Go',
      apiType: 'openai',
      serviceType: 'subscription',
      presetKey: 'opencode_go',
      baseUrl: 'https://opencode.ai/inference/go/openai/v1',
      chatCompletionsPath: '/chat/completions',
      modelsPath: '/models',
      models: [
        {
          apiModelId: 'gpt-5',
          displayName: 'GPT-5',
          contextWindowTokens: 128000,
          maxOutputTokens: 16384,
        },
      ],
      includeApiKey: false,
    });

    const decoded = decodeProviderShareToken(token);
    expect(decoded.name).toBe('OpenCode Go');
    expect(decoded.apiType).toBe('openai');
    expect(decoded.hasKey).toBe(false);
    expect(decoded.requiresPin).toBe(false);
    expect(decoded.apiKey).toBeNull();
    expect(decoded.models).toHaveLength(1);
    expect(decoded.models[0]?.apiModelId).toBe('gpt-5');
  });

  it('encrypts API key with 4-6 digit PIN and rejects wrong PIN', () => {
    expect(isValidSharePin('8821')).toBe(true);
    expect(isValidSharePin('123')).toBe(false);
    expect(isValidSharePin('abcd')).toBe(false);

    const secretKey = 'sk-test-only-0000-not-real';
    const token = encodeProviderShareToken({
      name: 'Anthropic Claude',
      apiType: 'anthropic',
      serviceType: 'pay_as_you_go',
      presetKey: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      chatCompletionsPath: '/v1/messages',
      modelsPath: '/models',
      models: [],
      includeApiKey: true,
      apiKey: secretKey,
      pin: '8821',
    });

    expect(token).not.toContain(secretKey);

    const previewOnly = decodeProviderShareToken(token);
    expect(previewOnly.hasKey).toBe(true);
    expect(previewOnly.requiresPin).toBe(true);
    expect(previewOnly.apiKey).toBeNull();

    const decrypted = decodeProviderShareToken(token, '8821');
    expect(decrypted.apiKey).toBe(secretKey);
    expect(decrypted.apiType).toBe('anthropic');

    expect(() => decodeProviderShareToken(token, '9999')).toThrow('提取码（PIN）错误');
    expect(() => decodeProviderShareToken('invalid-token')).toThrow('口令格式无效');
  });

  it('normalizes Base URL and derives default provider name', () => {
    expect(normalizeProviderBaseUrl('  https://api.example.com/v1/  ')).toEqual({
      normalized: 'https://api.example.com/v1',
      deduplicated: false,
      preserveExact: false,
    });
    expect(normalizeProviderBaseUrl('https://api.example.com/v1/chat/completions')).toEqual({
      normalized: 'https://api.example.com/v1',
      deduplicated: true,
      preserveExact: false,
    });
    expect(normalizeProviderBaseUrl('https://api.example.com/custom#')).toEqual({
      normalized: 'https://api.example.com/custom',
      deduplicated: false,
      preserveExact: true,
    });
    expect(deriveDefaultProviderName('https://api.deepseek.com/v1')).toBe('api.deepseek.com');
  });

  it('prefers zero-token models endpoint probe before real chat request', async () => {
    const provider: ProviderConfig = {
      id: 'prv_test',
      name: 'Test',
      vendorPreset: 'openai',
      protocol: 'openai_chat',
      baseUrl: 'https://api.example.com/v1',
      chatCompletionsPath: '/chat/completions',
      modelsPath: '/models',
      enabled: true,
      serviceType: 'pay_as_you_go',
      presetKey: 'openai',
      allowInsecureHttp: false,
      supportsStream: true,
      supportsUsage: true,
      supportsStreamUsage: true,
      supportsModelsEndpoint: true,
      health: { status: 'unknown', checkedAt: null, latencyMs: null, errorCode: null },
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    };

    const keyStore = {
      hasApiKey: async () => true,
      readApiKey: async () => 'sk-test-0000',
    } as unknown as SecureKeyStore;
    const reserveMock = jest.fn();
    const budget = { reserve: reserveMock } as unknown as BudgetGuard;
    const recordProviderHealth = jest.fn(async () => {});

    const res = await testProviderConnection({
      provider,
      fxRate: null,
      keyStore,
      budget,
      providerRepo: { recordProviderHealth },
      mode: 'models_first',
      fetchModelsImpl: async () => ({ ok: true, modelIds: ['gpt-4o'], latencyMs: 42 }),
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.costMicroCny).toBe(0);
      expect(res.latencyMs).toBe(42);
    }
    expect(reserveMock).not.toHaveBeenCalled();
    expect(recordProviderHealth).toHaveBeenCalled();
  });
});
