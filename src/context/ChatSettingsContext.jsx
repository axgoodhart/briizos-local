// Legacy chat request settings (per-provider params, prompt) plus the still-active chat background
// settings. Model names are not kept here; the main process catalog owns them.
import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import logger from '../lib/logger';
import { useChatModelPreferences } from '../hooks/useChatModelPreferences';

const ChatSettingsContext = createContext(null);

// Model names come from the main process catalog (window.api.getModels); only user-added names live here.
const DEFAULT_MODELS = {};

const DEFAULT_STATE = {
  provider: 'openai',
  providers: {
    openai: { model: 'gpt-5.4', prompt: '', params: { top_p: 1, temperature: 0.7, max_tokens: 4096 }, customModels: [] },
    gemini: { model: 'gemini-2.5-flash', prompt: '', params: { top_p: 1, temperature: 1.0, max_tokens: 4096 }, customModels: [] },
    claude: { model: 'claude-sonnet-4-5-20250929', prompt: '', params: { top_p: 1, temperature: 1.0, max_tokens: 4096 }, customModels: [] },
  },
  snapshots: [],
  chatBackground: '',
  chatBgBlur: 0,
  // Per-theme chat backgrounds: { themeName: { background, blur } }
  themeChatBackgrounds: {},
};

export function ChatSettingsProvider({ children }) {
  const modelPreferences = useChatModelPreferences();
  const [state, setState] = useState(DEFAULT_STATE);
  const [isHydrated, setIsHydrated] = useState(false);

  const syncTimeoutRef = useRef(null);

  // Persist to the local authority after initial hydration.
  useEffect(() => {
    if (!isHydrated) return undefined;

    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    syncTimeoutRef.current = setTimeout(() => {
      window.api?.localData?.settings?.set('chat_config', state)
        ?.catch(err => logger.error('config', 'Local chat settings save failed', err?.message));
    }, 2000);

    return () => {
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    };
  }, [state, isHydrated]);

  // Clean-slate load from briizos.db only.
  useEffect(() => {
    // Bridge is only present in the Electron renderer; if absent, hydrate with
    // defaults so the app still renders instead of crashing at mount.
    const pending = window.api?.localData?.settings?.get('chat_config');
    if (!pending) {
      setIsHydrated(true);
      return;
    }
    pending.then((saved) => {
      if (saved?.value) setState({ ...DEFAULT_STATE, ...saved.value });
    }).catch(err => logger.error('config', 'Local chat settings load failed', err?.message))
      .finally(() => setIsHydrated(true));
  }, []);

  const setProvider = useCallback((provider) => {
    setState(prev => ({ ...prev, provider }));
  }, []);

  const currentSettings = state.providers[state.provider] || DEFAULT_STATE.providers.openai;

  const updateModel = useCallback((model) => {
    setState(prev => ({
      ...prev,
      providers: {
        ...prev.providers,
        [prev.provider]: { ...prev.providers[prev.provider], model },
      },
    }));
  }, []);

  const updateParams = useCallback((params) => {
    setState(prev => ({
      ...prev,
      providers: {
        ...prev.providers,
        [prev.provider]: {
          ...prev.providers[prev.provider],
          params: { ...prev.providers[prev.provider].params, ...params },
        },
      },
    }));
  }, []);

  const updatePrompt = useCallback((prompt) => {
    setState(prev => ({
      ...prev,
      providers: {
        ...prev.providers,
        [prev.provider]: { ...prev.providers[prev.provider], prompt },
      },
    }));
  }, []);

  const addCustomModel = useCallback((model) => {
    setState(prev => {
      const prov = prev.providers[prev.provider];
      if (prov.customModels.includes(model)) return prev;
      return {
        ...prev,
        providers: {
          ...prev.providers,
          [prev.provider]: { ...prov, customModels: [...prov.customModels, model] },
        },
      };
    });
  }, []);

  const getAllModels = useCallback((provider) => {
    const p = provider || state.provider;
    const defaults = DEFAULT_MODELS[p] || [];
    const custom = state.providers[p]?.customModels || [];
    return [...defaults, ...custom];
  }, [state]);

  const saveSnapshot = useCallback((name) => {
    setState(prev => ({
      ...prev,
      snapshots: [...prev.snapshots, { name, timestamp: Date.now(), state: { ...prev, snapshots: [] } }],
    }));
  }, []);

  const loadSnapshot = useCallback((index) => {
    setState(prev => {
      const snap = prev.snapshots[index];
      if (!snap) return prev;
      return { ...snap.state, snapshots: prev.snapshots };
    });
  }, []);

  const deleteSnapshot = useCallback((index) => {
    setState(prev => ({
      ...prev,
      snapshots: prev.snapshots.filter((_, i) => i !== index),
    }));
  }, []);

  const setChatBackground = useCallback((chatBackground) => {
    setState(prev => ({ ...prev, chatBackground }));
  }, []);

  const setChatBgBlur = useCallback((chatBgBlur) => {
    setState(prev => ({ ...prev, chatBgBlur }));
  }, []);

  const setThemeChatBackground = useCallback((theme, background, blur) => {
    setState(prev => {
      const existing = prev.themeChatBackgrounds || {};
      return {
        ...prev,
        themeChatBackgrounds: {
          ...existing,
          [theme]: { background, blur: blur ?? (existing[theme]?.blur ?? 0) },
        },
      };
    });
  }, []);

  const getThemeChatBackground = useCallback((theme) => {
    return state.themeChatBackgrounds?.[theme] || { background: '', blur: 0 };
  }, [state.themeChatBackgrounds]);

  const value = {
    modelPreferences,
    provider: state.provider,
    setProvider,
    currentSettings,
    updateModel,
    updateParams,
    updatePrompt,
    addCustomModel,
    getAllModels,
    saveSnapshot,
    loadSnapshot,
    deleteSnapshot,
    snapshots: state.snapshots,
    DEFAULT_MODELS,
    chatBackground: state.chatBackground || '',
    setChatBackground,
    chatBgBlur: state.chatBgBlur || 0,
    setChatBgBlur,
    setThemeChatBackground,
    getThemeChatBackground,
  };

  return (
    <ChatSettingsContext.Provider value={value}>
      {children}
    </ChatSettingsContext.Provider>
  );
}

export function useChatSettings() {
  const context = useContext(ChatSettingsContext);
  if (!context) throw new Error('useChatSettings must be used within ChatSettingsProvider');
  return context;
}
