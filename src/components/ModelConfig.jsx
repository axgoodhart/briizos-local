import { useLayoutEffect, useRef, useState } from 'react';
import logger from '../lib/logger';

const BUILT_INS = [
  { name: 'Brief answers', prompt: 'Lead with the answer. Use short, concrete sentences. Include only the context I need to act.' },
  { name: 'Research partner', prompt: 'Separate evidence from inference. Cite primary sources when available, identify gaps in the evidence and say what would change your conclusion.' },
  { name: 'Design critique', prompt: 'Review the work from the perspective of someone using it. Identify the most consequential friction first. Give specific changes that preserve the original design intent.' },
  { name: 'Writing editor', prompt: 'Keep my voice and meaning. Tighten the language, replace vague claims with specifics, and flag any facts that need confirmation. Return the edited version first.' },
  { name: 'Step-by-step tutor', prompt: 'Explain one idea at a time in plain language. Work through one concrete example with me and check my understanding before moving on.' },
];
const LABELS = {
  default: 'Standard', auto: 'Auto', fast: 'Fast', json_object: 'JSON object',
  mcp: 'MCP server', file: 'File search', web: 'Web search', image: 'Image generation',
  search: 'Tool search', code: 'Code interpreter', video: 'Video perception', hostedShell: 'Hosted Shell',
  functions: 'Function', custom: 'Custom tool', patch: 'Apply patch', shell: 'Local Shell',
};
const RESOURCES = {
  mcp: ['serverUrl', 'Read-only MCP server', 'https://…', value => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
    } catch { return false; }
  }],
  file: ['storeId', 'OpenAI vector store ID', 'vs_…', value => /^vs_[\w-]+$/.test(value)],
  video: ['videoId', 'OpenAI video file ID', 'file-…', value => /^file-[\w-]+$/.test(value)],
};
const LOCAL = ['functions', 'custom', 'patch', 'shell'];

function Switch({ checked, disabled, title, onChange, children }) {
  return (
    <button type="button" className="mc-switch" role="switch" aria-checked={checked}
      disabled={disabled} title={title} onClick={() => onChange(!checked)}>
      <span>{children}</span><i aria-hidden="true" />
    </button>
  );
}

function Choice({ label, options, value, onChange, tier = false }) {
  const selected = options.includes(value) ? value : options[0];
  return (
    <label className={tier ? 'mc-choice mc-tier' : 'mc-choice'}
      title={tier ? 'Fast processing can cost more.' : options.length < 2 ? 'Fixed by this model' : undefined}>
      <span>{label}</span>
      <span className="mc-field">
        {tier && <span className="mc-symbol" aria-hidden="true">􀋥</span>}
        <select aria-label={label} disabled={options.length < 2} value={selected ?? ''}
          onChange={event => onChange(event.target.value)}>
          {!options.length && <option value="">—</option>}
          {options.map(option => <option key={option} value={option}>{LABELS[option] || option}</option>)}
        </select>
        {!tier && <span className="mc-symbol" aria-hidden="true">􀆏</span>}
      </span>
    </label>
  );
}

function PromptTemplates({ templates, prompt, onChange, onPick, onBack, busy }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const list = useRef(null);
  const taken = [...templates, ...BUILT_INS].some(item => item.name.toLowerCase() === name.trim().toLowerCase());
  async function update(next) {
    setError('');
    try {
      await onChange(next);
      return true;
    } catch (err) {
      logger.error('chat.config', 'The template library could not be updated. The current prompt is unchanged.', { error: err.message });
      setError('Couldn’t save templates. Try again.');
      return false;
    }
  }
  async function save(event) {
    event.preventDefault();
    if (busy || taken || !name.trim() || !prompt.trim()) return;
    if (await update([{ name: name.trim(), prompt }, ...templates])) {
      setName('');
      requestAnimationFrame(() => {
        if (!list.current) return;
        list.current.scrollTop = 0;
        list.current.querySelector('button')?.focus({ preventScroll: true });
      });
    }
  }
  function remove(item) {
    if (!window.confirm(`Delete the prompt template “${item.name}”?`)) return;
    update(templates.filter(entry => entry !== item));
  }
  return (
    <div className="mc-templates">
      <button className="mc-action template-exit" disabled={busy} onClick={onBack}>Back to prompt</button>
      {prompt.trim() && (
        <form className="mc-save-template" onSubmit={save}>
          <input placeholder="Name current prompt" aria-label="Name current prompt" maxLength={80}
            readOnly={busy} value={name} onChange={e => setName(e.target.value)} />
          <button type="submit" disabled={busy || !name.trim() || taken}>Save</button>
          {taken && <small role="status">Choose another name.</small>}
        </form>
      )}
      {error && <small role="alert">{error}</small>}
      <div ref={list} className="mc-template-list" role="region" aria-label="Prompt templates" tabIndex={0}>
        {[...templates, ...BUILT_INS].map((item, index) => (
          <div key={item.name} className="mc-template">
            <button disabled={busy} title={item.prompt} onClick={() => onPick(item.prompt)}>
              <strong>{item.name}</strong><small>{item.prompt}</small>
            </button>
            {index < templates.length && <button disabled={busy} className="mc-symbol" aria-label={`Delete ${item.name}`} onClick={() => remove(item)}>􀈑</button>}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ModelConfig({ profile, preferences, onClose }) {
  const { name, chatOptions: options } = profile;
  const initial = useRef(preferences.forModel(name)).current;
  const [scope, setScope] = useState(initial.scope);
  const [draft, setDraft] = useState(initial.config || {});
  const [savingTemplates, setSavingTemplates] = useState(false);
  const [chooser, setChooser] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [previous, setPrevious] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef(null);
  const editor = useRef(null);
  const prompt = draft.prompt || '';
  const jsonOnly = profile.provider === 'gemini' && draft.format === 'json_object';
  const localEnabled = key => !!options.tools[key] && !jsonOnly && draft[key] !== false;
  const noFunctions = !LOCAL.some(localEnabled);
  const selected = key => options[key].includes(draft[key]) ? draft[key] : options.defaults[key];
  const enabled = key => LOCAL.includes(key) ? localEnabled(key)
    : !!options.tools[key] && !!draft[key] && !(key === 'search' && noFunctions);

useLayoutEffect(() => {
  const node = dialog.current;
  const panel = node.closest('.chat-container');

  const position = () => {
    const rect = panel.getBoundingClientRect();
    node.style.setProperty('--mc-x', (rect.left + rect.width / 2) + 'px');
    node.style.setProperty('--mc-y', (rect.top + rect.height / 2) + 'px');
  };

  position();

  const observer = new ResizeObserver(position);
  observer.observe(panel);
  window.addEventListener('resize', position);

  node.showModal();
    node.style.setProperty('width', 'var(--mc-width)');
  node.style.setProperty('opacity', 1);

  return () => {
    observer.disconnect();
    window.removeEventListener('resize', position);
    node.close();
  };
}, []);

  function change(key, value) {
    setDraft(current => ({ ...current, [key]: value }));
    setError('');
    if (value === true && RESOURCES[key]) {
      const [field] = RESOURCES[key];
      requestAnimationFrame(() => dialog.current?.querySelector('[name="' + field + '"]')?.focus());
    }
  }

  function replacePrompt(text) {
    setPrevious(prompt);
    change('prompt', text);
    setChooser(false);
    requestAnimationFrame(() => editor.current?.focus());
  }

  async function generate() {
    if (!prompt.trim()) {
      setError('Describe the behavior you want first.');
      editor.current?.focus();
      return;
    }
    setGenerating(true);
    setError('');
    logger.info('chat.config', 'Sending the prompt description to Background helpers.', { model: name });
    try {
      const text = await window.api.generateChatPrompt(prompt);
      if (!dialog.current) {
        logger.info('chat.config', 'The prompt editor closed before generation completed. The result was discarded.');
        return;
      }
      replacePrompt(text);
      logger.info('chat.config', 'A new prompt is ready in the editor. Undo restores the previous wording.');
    } catch (err) {
      setError(err.message);
      logger.error('chat.config', 'The prompt could not be generated. Your draft is unchanged.', { error: err.message });
    } finally {
      setGenerating(false);
    }
  }

  async function saveTemplates(next) {
    setSavingTemplates(true);
    try {
      await preferences.saveTemplates(next);
    } finally {
      setSavingTemplates(false);
    }
  }

function dismiss() {
    dialog.current.style.setProperty('width', 0);
  dialog.current.style.setProperty('opacity', 0);
  window.setTimeout(onClose, 250);
}

  async function close(all = false) {
    if (saving || savingTemplates) return;
    if (!all && chooser) { setChooser(false); return; }
    if (!all && expanded) { setExpanded(false); return; }
    if (generating && !window.confirm('Close and ignore the incoming prompt?')) return;
    const changed = scope !== initial.scope || JSON.stringify(draft) !== JSON.stringify(initial.config || {});
    if (!changed) { dismiss(); return; }
    const config = { ...draft };
    for (const [key, [field, label, example, valid]] of Object.entries(RESOURCES)) {
      if (!draft[key]) {
        delete config[field];
        continue;
      }
      if (!enabled(key)) continue;
      const value = (draft[field] || '').trim();
      if (!valid(value)) {
        setExpanded(false);
        setChooser(false);
        setError(`Enter a valid ${label} (${example}) or turn off ${LABELS[key]}.`);
        dialog.current.querySelector(`[name="${field}"]`)?.focus();
        return;
      }
      config[field] = value;
    }
    setSaving(true);
    try {
      await preferences.apply(name, scope, config);
      dismiss();
    } catch (err) {
      logger.error('chat.config', 'The model settings could not be saved. Your edits are still open.', { model: name, error: err.message });
      setError(err.message);
      setSaving(false);
    }
  }

  function tool(key) {
    const disabled = !options.tools[key] || (key === 'search' && noFunctions) || (LOCAL.includes(key) && jsonOnly);
    const reason = !options.tools[key] ? 'Unavailable with this model'
      : key === 'search' && noFunctions ? 'Enable a local tool to use search'
      : LOCAL.includes(key) && jsonOnly ? 'Choose text to use local tools with Gemini' : options.tools[key];
    return (
      <div className="mc-tool" key={key} title={reason}>
        <Switch checked={enabled(key)} disabled={disabled} onChange={value => change(key, value)}>
          {LABELS[key]}{key === 'search' && <span className="mc-symbol" aria-hidden="true"> 􀅴</span>}
        </Switch>
      </div>
    );
  }

  return (
    <dialog ref={dialog} className="model-config" aria-labelledby="mc-model-name"
      onCancel={event => { event.preventDefault(); close(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); close(true); }
      }}
      onClick={event => { if (event.target === dialog.current) close(true); }}>
      <div className="mc-frame" inert={saving ? '' : undefined}>
        <header className="mc-header">
          <h2 id="mc-model-name" title={profile.display_name}>{(profile.display_name || name).replace(/^GPT-/, 'GPT ')}</h2>
          <div className="mc-scopes">
            <Switch checked={scope === 'model'} title="Keep these preferences for this model after restart"
              onChange={on => setScope(on ? 'model' : 'session')}>keep for this model</Switch>
            <Switch checked={scope === 'shared'} title="Use compatible settings across chat models. Individual settings take precedence."
              onChange={on => setScope(on ? 'shared' : 'session')}>for all models<br /><em>(where possible)</em></Switch>
          </div>
          <button className="mc-close mc-symbol" title="Apply and close (Esc)" aria-label="Apply and close" onClick={() => close(true)}>􀆄</button>
        </header>
        <div className={expanded ? 'mc-body mc-expanded' : 'mc-body'}>
          {!expanded && <div className="mc-settings">
                      <section className="mc-prompt">
            <h3 className='mc-config-head'>{chooser ? 'Templates' : 'Prompt'}</h3>
            {chooser ? <PromptTemplates templates={preferences.templates} prompt={prompt} onChange={saveTemplates} busy={savingTemplates}
              onBack={() => setChooser(false)} onPick={text => {
                replacePrompt(text);
                logger.info('chat.config', 'Applied a prompt template in the editor.');
              }} /> : <>
              <div className="mc-editor">
                <textarea ref={editor} aria-label="Model prompt" placeholder="Describe desired model behavior (style)"
                  readOnly={generating} value={prompt} onChange={event => change('prompt', event.target.value)} />
                <button className="mc-symbol" aria-label={expanded ? 'Collapse prompt' : 'Expand prompt'}
                  onClick={() => { setExpanded(!expanded); editor.current?.focus(); }}>{expanded ? '􀅋' : '􀅊'}</button>
              </div>
              <div className="mc-action-btns">
              <button className="mc-action" disabled={generating} onClick={() => setChooser(true)}>Templates</button>
              <button className="mc-action gen" title="Turn your description into instructions using Background helpers"
                disabled={generating} onClick={generate}><span className="mc-symbol" aria-hidden="true">􀜍</span> {generating ? 'Generating…' : 'Generate prompt'}</button>
                </div>
              {previous !== null && <button className="mc-action" disabled={generating}
                onClick={() => { change('prompt', previous); setPrevious(null); }}>Undo replacement</button>}
            </>}
          </section>

            <Choice tier label="Service tier" options={options.serviceTier} value={selected('serviceTier')} onChange={v => change('serviceTier', v)} />
            <Choice label="Text format" options={options.format} value={selected('format')} onChange={v => change('format', v)} />
            <Choice label="Reasoning mode" options={options.mode} value={selected('mode')} onChange={v => change('mode', v)} />
            <Choice label="Reasoning effort" options={options.effort} value={selected('effort')} onChange={v => change('effort', v)} />
            <Choice label="Verbosity" options={options.verbosity} value={selected('verbosity')} onChange={v => change('verbosity', v)} />
            <div className="mc-tools">
              <div><h3>Remote</h3>{['mcp','file','web','image','search','code'].map(tool)}</div>
              <div>{tool('video')}{tool('hostedShell')}<h3>Local</h3>{LOCAL.map(tool)}</div>
            </div>
            {Object.entries(RESOURCES).map(([key, [field, label, placeholder]]) => enabled(key) && (
              <label key={key} className="mc-resource">{label}
                <input name={field} placeholder={placeholder} value={draft[field] || ''} onChange={e => change(field, e.target.value)} />
              </label>
            ))}
          </div>}
        </div>
        {(error || preferences.loadError) && <div className="mc-error" role="alert">
          <span>{error || preferences.loadError}</span>
          <button onClick={() => { if (window.confirm('Close without applying these changes?')) dismiss(); }}>Discard</button>
        </div>}
      </div>
    </dialog>
  );
}
