// useModelSelection.js
import { useState, useEffect, useCallback } from 'react';
import logger from '../lib/logger';

const NO_KEYS = { anthropic: false, openai: false, google: false, codex: false, ollama: false };

export function useModelSelection() {
  const [models, setModels] = useState([]);
  const [apiKeyStatus, setApiKeyStatus] = useState(NO_KEYS);
  const [selectedModel, setSelectedModel] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Reads models + key status and keeps the selected model one whose provider has a key.
  const refresh = useCallback(async (reason) => {
    try {
      const [modelList, keyStatus, savedModel] = await Promise.all([
        window.api.getModels(),
        window.api.checkApiKeys(),
        window.api.localData.settings.get('selected_model'),
      ]);
      const list = modelList || [];
      const keys = keyStatus || {};
      setModels(list);
      setApiKeyStatus(keys);
      const stored = savedModel?.value || null;
      const storedProfile = list.find((m) => m.name === stored);
      let next = storedProfile && keys[storedProfile.provider] === true ? stored : null;
      if (!next && list.length) {
        next = list.find((model) => keys[model.provider] === true)?.name || null;
        if (next) await window.api.localData.settings.set('selected_model', next);
      }
      setSelectedModel(next);
      if (reason) {
        logger.info('models', 'Chat re-read which providers have keys.', {
          reason,
          selectedModel: next,
          providersWithKeys: Object.keys(keys).filter((name) => keys[name]),
        });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(null); }, [refresh]);

  // A key saved in Settings → Models, or a Codex sign-in change, refreshes open chats in place.
  useEffect(() => {
    const unsubscribers = [];
    if (typeof window.api?.onProviderKeysChanged === 'function') {
      unsubscribers.push(window.api.onProviderKeysChanged(() => refresh('provider key saved')));
    }
    if (typeof window.api?.onCodexAuthChanged === 'function') {
      unsubscribers.push(window.api.onCodexAuthChanged(() => refresh('codex sign-in changed')));
    }
    if (typeof window.api?.onModelCatalogChanged === 'function') {
      unsubscribers.push(window.api.onModelCatalogChanged(() => refresh('model list refreshed')));
    }
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe?.());
  }, [refresh]);

  // Select a model — persist to briizos.db.
  const selectModel = useCallback((modelName) => {
    setSelectedModel(modelName);
    window.api.localData.settings.set('selected_model', modelName);
  }, []);

  // Group models by provider for display
  const modelsByProvider = models.reduce((acc, model) => {
    const provider = model.provider || 'other';
    if (!acc[provider]) acc[provider] = [];
    acc[provider].push(model);
    return acc;
  }, {});

  // Check if a specific model's provider has API key configured
  const isModelAvailable = useCallback((model) => {
    const provider = model.provider || 'other';
    return apiKeyStatus[provider] === true;
  }, [apiKeyStatus]);

  return {
    models,
    modelsByProvider,
    selectedModel,
    selectModel,
    apiKeyStatus,
    isModelAvailable,
    loading,
    error,
  };
}
