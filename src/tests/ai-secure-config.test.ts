import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deleteCustomProvider, loadCustomModelSettings, loadCustomProviders, loadModelConfig, saveCustomProvider, saveModelConfig, loadProviderKey, saveProviderKey } from '@/components/ai/aiUtils';

interface Bridge {
  secureGet?: (key: string) => string | null;
  secureSet?: (key: string, value: string) => boolean;
  secureRemove?: (key: string) => void;
}

function installBridge() {
  const store = new Map<string, string>();
  const bridge: Bridge = {
    secureGet: key => store.get(key) ?? null,
    secureSet: (key, value) => { store.set(key, value); return true; },
    secureRemove: key => store.delete(key),
  };
  Object.defineProperty(window, 'AndroidBridge', { value: bridge, configurable: true, writable: true });
  return store;
}

describe('AI model config secure storage', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    Object.defineProperty(window, 'AndroidBridge', { value: undefined, configurable: true, writable: true });
    localStorage.clear();
  });

  it('migrates the model config and per-provider key out of localStorage', () => {
    const store = installBridge();
    localStorage.setItem('ai_assistant_model_config', JSON.stringify({
      type: 'deepseek', model: 'deepseek-chat', api_key: 'legacy-key',
    }));
    localStorage.setItem('ai_api_key_deepseek', 'legacy-key');

    const config = loadModelConfig();
    expect(config.api_key).toBe('legacy-key');
    expect(localStorage.getItem('ai_assistant_model_config')).toBeNull();
    expect(store.get('ai_assistant_model_config')).toContain('legacy-key');
    expect(loadProviderKey('deepseek')).toBe('legacy-key');
    expect(localStorage.getItem('ai_api_key_deepseek')).toBeNull();
  });

  it('writes new keys and config through secure storage', () => {
    const store = installBridge();
    saveProviderKey('openai', 'sk-openai');
    expect(loadProviderKey('openai')).toBe('sk-openai');
    expect(localStorage.getItem('ai_api_key_openai')).toBeNull();

    saveModelConfig({ type: 'openai', model: 'gpt-4o-mini', api_key: 'sk-openai' });
    expect(loadModelConfig().api_key).toBe('sk-openai');
    expect(localStorage.getItem('ai_assistant_model_config')).toBeNull();
    expect(store.get('ai_assistant_model_config')).toContain('sk-openai');
  });

  it('keeps the endpoint, model and key of an existing custom provider when changing the default', () => {
    const store = installBridge();
    localStorage.setItem('ai_assistant_model_config', JSON.stringify({
      type: 'custom', endpoint: 'https://custom.example/v1', model: 'my-model', api_key: 'sk-custom',
    }));

    saveModelConfig({ type: 'openai', model: 'gpt-4o-mini', api_key: 'sk-openai' });
    expect(loadModelConfig().type).toBe('openai');
    expect(loadCustomModelSettings(loadModelConfig())).toEqual({
      endpoint: 'https://custom.example/v1', model: 'my-model',
    });
    expect(loadProviderKey('custom')).toBe('sk-custom');
    expect(store.get('ai_assistant_custom_model_settings')).toBeUndefined();
    expect(localStorage.getItem('ai_assistant_custom_model_settings')).toBeNull();
  });

  it('migrates the inactive legacy custom interface and does not restore it after deletion', () => {
    const store = installBridge();
    store.set('ai_assistant_model_config', JSON.stringify({
      type: 'openai', model: 'gpt-4o-mini', api_key: 'active-key',
    }));
    store.set('ai_assistant_custom_model_settings', JSON.stringify({
      endpoint: 'https://legacy.example/v1/models', model: 'legacy-model', manualModels: ['manual-legacy'],
    }));
    store.set('ai_api_key_custom', 'legacy-key');
    const [legacy] = loadCustomProviders();
    expect(legacy).toMatchObject({
      endpoint: 'https://legacy.example/v1', model: 'legacy-model', api_key: 'legacy-key', manualModels: ['manual-legacy'],
    });

    saveCustomProvider({ type: 'custom', endpoint: 'https://new.example/v1', model: 'new-model', api_key: 'new-key' }, 'New API');
    expect(loadModelConfig()).toMatchObject({ type: 'openai', api_key: 'active-key' });
    expect(localStorage.getItem('ai_assistant_model_config')).toBeNull();
    deleteCustomProvider(legacy.id);
    expect(loadCustomProviders()).toMatchObject([{ name: 'New API', api_key: 'new-key' }]);
    expect(store.get('ai_assistant_model_config')).not.toContain('legacy-key');
    expect(store.get('ai_api_key_custom')).toBeUndefined();
  });
});
