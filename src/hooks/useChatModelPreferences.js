import { useState, useEffect } from 'react';
import logger from '../lib/logger';

const KEY = 'chat_model_preferences';
const EMPTY = { models: {}, shared: null, templates: [] };

// Lives with ChatSettings, so temporary preferences survive panel changes and
// follow the same selected model into a Briizy conversation.
export function useChatModelPreferences() {
  const [saved, setSaved] = useState(EMPTY);
  const [temporary, setTemporary] = useState({});
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const record = await window.api?.localData?.settings?.get(KEY);
        if (!active) return;
        setSaved(record?.value || EMPTY);
        logger.info('chat.config', 'Loaded chat model preferences from this computer.');
      } catch (error) {
        if (!active) return;
        setLoadError(error.message);
        logger.error('chat.config', 'Chat model preferences could not be read. Existing preferences are protected from changes.', { error: error.message });
      } finally {
        if (active) setReady(true);
      }
    }
    load();
    return () => { active = false; };
  }, []);

  function forModel(name) {
    if (Object.hasOwn(temporary, name)) return { scope: 'session', config: temporary[name] };
    if (Object.hasOwn(saved.models, name)) return { scope: 'model', config: saved.models[name] };
    if (saved.shared) return { scope: 'shared', config: saved.shared };
    return { scope: 'session', config: null };
  }

  async function saveTemplates(templates) {
    if (!ready || loadError) throw new Error(loadError || 'Chat preferences are still loading.');
    const next = { ...saved, templates };
    await window.api.localData.settings.set(KEY, next);
    setSaved(next);
    logger.info('chat.config', templates.length > saved.templates.length
      ? 'Saved the current prompt as a named template on this computer.'
      : 'Removed the selected prompt template from this computer.');
  }

  async function apply(name, scope, config) {
    if (!ready || loadError) throw new Error(loadError || 'Chat preferences are still loading.');
    const next = { ...saved, models: { ...saved.models } };
    const session = { ...temporary };
    delete session[name];
    delete next.models[name];
    if (scope === 'model') next.models[name] = config;
    if (scope === 'shared') next.shared = config;
    if (scope === 'session') {
      if (forModel(name).scope === 'shared') next.shared = null;
      session[name] = config;
    }
    const persist = JSON.stringify(next) !== JSON.stringify(saved);
    if (persist) await window.api.localData.settings.set(KEY, next);
    setSaved(next);
    setTemporary(scope === 'shared' ? {} : session);
    logger.info('chat.config', scope === 'shared'
      ? 'Saved shared chat preferences. Individually saved models keep their settings.'
      : scope === 'model' ? 'Saved chat preferences for this model.' : 'Applied chat preferences for this session.',
    { model: name, scope, savedToDisk: persist, promptLength: config?.prompt?.length || 0 });
  }

  return { forModel, apply, saveTemplates, templates: saved.templates, ready, loadError };
}
