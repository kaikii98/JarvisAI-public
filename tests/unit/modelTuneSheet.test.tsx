import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { migrate } from '@/services/database/migrate';
import { SqliteProviderRepository } from '@/services/repositories/sqliteProviderRepository';
import { setProviderRepository } from '@/services/repositories/providerRepositoryProvider';
import { useProviderStore } from '@/stores/providerStore';
import { NodeSqlDb } from '../db/nodeSqlDb';
import {
  extractModelReasoningTiers,
  formatTokenCountShort,
  mapTiersToChatEfforts,
  ModelTuneSheet,
} from '@/features/providers/ModelTuneSheet';
import { ModelReasoningBar } from '@/components/chat/ModelReasoningBar';
import type { ModelConfig } from '@/types/provider';

const SAFE_AREA_METRICS = {
  frame: { height: 852, width: 393, x: 0, y: 0 },
  insets: { bottom: 34, left: 0, right: 0, top: 59 },
};

let db: NodeSqlDb;
let repository: SqliteProviderRepository;

describe('L3 单模型微调与推理条联动', () => {
  beforeEach(async () => {
    db = new NodeSqlDb(':memory:');
    await migrate(db);
    repository = new SqliteProviderRepository(db);
    setProviderRepository(repository);
    useProviderStore.getState().resetStoreForTest();
  });

  afterEach(async () => {
    cleanup();
    setProviderRepository(null);
    useProviderStore.getState().resetStoreForTest();
    await db.closeAsync();
  });

  it('persists tuned model parameters and maps tiers to ModelReasoningBar', async () => {
    const provider = await repository.createProvider({
      name: 'Tune Provider',
      vendorPreset: 'openai',
      baseUrl: 'https://api.example.com/v1',
      chatCompletionsPath: '/chat/completions',
      modelsPath: '/models',
      enabled: true,
      allowInsecureHttp: false,
    });
    const model = await repository.createModel({
      providerId: provider.id,
      apiModelId: 'claude-sonnet-4-5',
      displayName: 'claude-sonnet-4-5',
      roleTag: null,
      enabled: true,
      contextWindowTokens: 32768,
      maxOutputTokens: 8192,
      maxTokensField: 'max_tokens',
      thinkingMode: 'omit',
      supportsTemperature: true,
      supportsImages: false,
      firstReplyDelayMs: 60000,
      idleTimeoutMs: 45000,
    });
    await useProviderStore.getState().hydrate(true);

    let savedModel: ModelConfig | null = null;
    const view = await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <ModelTuneSheet
          model={model}
          onClose={jest.fn()}
          onSave={async (updated) => {
            const ok = await useProviderStore.getState().saveModel(updated, null);
            savedModel = updated;
            return ok;
          }}
          visible
        />
      </SafeAreaProvider>,
    );

    await fireEvent.changeText(
      view.getByTestId('tune-display-name-input'),
      'Claude Sonnet 4.5 (微调)',
    );
    await fireEvent.press(view.getByText('256K'));
    await fireEvent.press(view.getAllByText('32K')[1]!);
    await fireEvent(view.getByTestId('tune-vision-switch'), 'valueChange', true);
    await fireEvent(view.getByTestId('tune-think-switch'), 'valueChange', true);
    await fireEvent.press(view.getByTestId('tune-tier-low')); // 取消 low，保留 none/medium/high
    await fireEvent.press(view.getByText('应用微调'));

    await waitFor(() => {
      expect(savedModel).not.toBeNull();
    });

    const reloaded = await repository.getModel(model.id);
    expect(reloaded?.displayName).toBe('Claude Sonnet 4.5 (微调)');
    expect(reloaded?.contextWindowTokens).toBe(262144);
    expect(reloaded?.maxOutputTokens).toBe(32768);
    expect(reloaded?.supportsImages).toBe(true);
    expect(reloaded?.thinkingMode).toBe('enabled');

    const tiers = extractModelReasoningTiers(reloaded);
    expect(tiers).toEqual(['none', 'medium', 'high']);
    expect(formatTokenCountShort(reloaded!.contextWindowTokens)).toBe('256K');

    const efforts = mapTiersToChatEfforts(tiers);
    expect(efforts).toEqual(['default', 'medium', 'high']);

    const bar = await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <ModelReasoningBar
          availableEfforts={efforts}
          modelName={reloaded!.displayName}
          onChangeReasoningEffort={jest.fn()}
          onOpenModelPicker={jest.fn()}
          reasoningEffort="medium"
        />
      </SafeAreaProvider>,
    );
    expect(bar.getByTestId('reasoning-option-default')).toBeTruthy();
    expect(bar.queryByTestId('reasoning-option-low')).toBeNull();
    expect(bar.getByTestId('reasoning-option-medium')).toBeTruthy();
    expect(bar.getByTestId('reasoning-option-high')).toBeTruthy();
  });
});
