/**
 * Self-updating model catalog.
 *
 * Which models exist comes from each provider's own list endpoint (and the local
 * Ollama server). What each model can do, costs, and when it retires comes from
 * the community LiteLLM catalog. The merge is written into model_profiles so the
 * rest of briizOS keeps reading one table; nothing here is typed by hand.
 */

const fs = require('fs');
const path = require('path');

// ==== CATALOG SOURCES ====
const CATALOG_URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const CATALOG_MAX_AGE_MS = 24 * 60 * 60 * 1000;   // re-download the catalog once a day
const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;   // re-ask providers for their lists every 6 hours
const STARTUP_DELAY_MS = 2500;                     // let the window open before the first refresh
const LIVE_LIST_TIMEOUT_MS = 15000;
const NEW_MODEL_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const OLLAMA_DEFAULT_HOST = 'http://localhost:11434';
const ANTHROPIC_VERSION = '2023-06-01';

// ==== PROVIDERS ====
// catalogProvider / prefix: how LiteLLM names the provider and keys its models.
const PROVIDERS = {
  openai: { label: 'OpenAI', catalogProvider: 'openai', prefix: '' },
  claude: { label: 'Anthropic', catalogProvider: 'anthropic', prefix: '' },
  gemini: { label: 'Google Gemini', catalogProvider: 'gemini', prefix: 'gemini/' },
  ollama: { label: 'Ollama', catalogProvider: 'ollama', prefix: 'ollama/' },
};
const CHAT_MODES = new Set(['chat', 'responses']);
// Only for ids the catalog has not learned yet: obvious non-chat families.
const NOT_CHAT = /(embed|embedding|tts|whisper|transcri|audio|realtime|image|dall-e|sora|moderation|search-preview|computer-use|codex|instruct|imagen|veo|lyria|robotics|aqa|-live|native-audio|deep-research|rerank)/i;

let service = null;
let logger = null;
let cacheDir = null;
let onChanged = null;
let timer = null;
let startupTimer = null;
let catalogIndex = null;      // { byKey: Map<catalogKey, raw>, fetchedAt, source }
let entriesByName = new Map(); // last synced entries
let ollamaConnected = false;
let refreshing = null;
let lastState = null;

function initialize(options) {
  service = options.service;
  logger = options.logger || console;
  cacheDir = options.cacheDir;
  onChanged = typeof options.onChanged === 'function' ? options.onChanged : null;
  fs.mkdirSync(cacheDir, { recursive: true });
  lastState = readJson(appMetaPath('state')) || null;
  for (const entry of readJson(appMetaPath('entries')) || []) entriesByName.set(entry.name, entry);
}

function start() {
  stop();
  startupTimer = setTimeout(() => { refresh({ reason: 'briizOS opened' }).catch(() => {}); }, STARTUP_DELAY_MS);
  timer = setInterval(() => { refresh({ reason: 'scheduled refresh' }).catch(() => {}); }, REFRESH_INTERVAL_MS);
}

function stop() {
  if (startupTimer) clearTimeout(startupTimer);
  if (timer) clearInterval(timer);
  startupTimer = null;
  timer = null;
}

// ==== FILE CACHE ====
function appMetaPath(name) { return path.join(cacheDir, `${name}.json`); }
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value), 'utf8');
}

async function fetchWithTimeout(url, init = {}, timeoutMs = LIVE_LIST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

// ==== LITELLM CATALOG ====
async function loadCatalog(force = false) {
  const file = appMetaPath('litellm-models');
  const cached = readJson(file);
  const cachedAt = cached?.fetchedAt || 0;
  const fresh = cached && Date.now() - cachedAt < CATALOG_MAX_AGE_MS;
  if (fresh && !force && catalogIndex?.fetchedAt === cachedAt) return catalogIndex;
  if (fresh && !force) return indexCatalog(cached.models, cachedAt, 'cache');
  try {
    const response = await fetchWithTimeout(CATALOG_URL, {}, 45000);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const models = await response.json();
    delete models.sample_spec;
    const fetchedAt = Date.now();
    writeJson(file, { fetchedAt, url: CATALOG_URL, models });
    logger.info('models.catalog', 'The model capability catalog was downloaded.', {
      source: CATALOG_URL, models: Object.keys(models).length, nextDownload: new Date(fetchedAt + CATALOG_MAX_AGE_MS).toISOString(),
    });
    return indexCatalog(models, fetchedAt, 'network');
  } catch (error) {
    if (cached) {
      logger.warn('models.catalog', 'The model capability catalog could not be downloaded; the copy saved earlier is being used.', {
        reason: error.message, savedAt: new Date(cachedAt).toISOString(), nextStep: 'No action needed. The next refresh tries again.',
      });
      return indexCatalog(cached.models, cachedAt, 'stale-cache');
    }
    logger.warn('models.catalog', 'The model capability catalog is unavailable and no earlier copy exists. Model lists still load; limits, prices and retirement dates show as unknown until it downloads.', { reason: error.message });
    return indexCatalog({}, 0, 'unavailable');
  }
}

function indexCatalog(models, fetchedAt, source) {
  const byKey = new Map(Object.entries(models || {}));
  catalogIndex = { byKey, fetchedAt, source, count: byKey.size };
  return catalogIndex;
}

function catalogEntryFor(provider, id) {
  if (!catalogIndex) return null;
  const { prefix, catalogProvider } = PROVIDERS[provider];
  const candidates = [prefix + id, id, prefix + id.replace(/-\d{8}$/, ''), id.replace(/-\d{8}$/, '')];
  for (const key of candidates) {
    const raw = catalogIndex.byKey.get(key);
    if (raw && (!raw.litellm_provider || raw.litellm_provider === catalogProvider)) return raw;
  }
  return null;
}

function stripPrefix(provider, key) {
  const prefix = PROVIDERS[provider].prefix;
  return key && prefix && key.startsWith(prefix) ? key.slice(prefix.length) : key;
}

// ==== LIVE PROVIDER LISTS ====
async function listOpenAI(apiKey) {
  const response = await fetchWithTimeout('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!response.ok) throw new Error(await providerErrorText(response));
  const body = await response.json();
  return (body.data || []).map((m) => ({ id: m.id, createdAt: m.created ? m.created * 1000 : null }));
}

async function listAnthropic(apiKey) {
  const response = await fetchWithTimeout('https://api.anthropic.com/v1/models?limit=1000', { headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION } });
  if (!response.ok) throw new Error(await providerErrorText(response));
  const body = await response.json();
  return (body.data || []).map((m) => ({ id: m.id, displayName: m.display_name || null, createdAt: m.created_at ? Date.parse(m.created_at) : null }));
}

async function listGemini(apiKey) {
  const response = await fetchWithTimeout(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=${encodeURIComponent(apiKey)}`);
  if (!response.ok) throw new Error(await providerErrorText(response));
  const body = await response.json();
  return (body.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => ({
      id: String(m.name || '').replace(/^models\//, ''),
      displayName: m.displayName || null,
      maxInputTokens: m.inputTokenLimit || null,
      maxOutputTokens: m.outputTokenLimit || null,
    }));
}

async function listOllama(host) {
  const response = await fetchWithTimeout(`${host.replace(/\/$/, '')}/api/tags`, {}, 4000);
  if (!response.ok) throw new Error(await providerErrorText(response));
  const body = await response.json();
  return (body.models || []).map((m) => ({
    id: m.name || m.model,
    displayName: m.name || m.model,
    createdAt: m.modified_at ? Date.parse(m.modified_at) : null,
    family: m.details?.family || null,
    parameterSize: m.details?.parameter_size || null,
  }));
}

async function providerErrorText(response) {
  const text = await response.text().catch(() => '');
  let message = text.slice(0, 200);
  try { message = JSON.parse(text)?.error?.message || message; } catch { /* plain text */ }
  return `HTTP ${response.status}${message ? `: ${message}` : ''}`;
}

function credentialFor(provider) {
  if (provider === 'ollama') return null;
  const saved = service?.getProviderApiKey?.(provider) || '';
  if (saved) return saved;
  const variables = { openai: ['OPENAI_API_KEY'], claude: ['ANTHROPIC_API_KEY'], gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] }[provider] || [];
  const variable = variables.find((name) => process.env[name]);
  return variable ? process.env[variable] : null;
}

function ollamaHost() {
  const value = service?.getSetting?.('ollama_host')?.value;
  return typeof value === 'string' && value.trim() ? value.trim() : OLLAMA_DEFAULT_HOST;
}

async function liveList(provider) {
  if (provider === 'ollama') {
    try {
      const models = await listOllama(ollamaHost());
      ollamaConnected = true;
      return { status: 'live', models };
    } catch (error) {
      ollamaConnected = false;
      return { status: 'unreachable', models: [], error: error.name === 'AbortError' ? 'no answer within 4 seconds' : error.message };
    }
  }
  const apiKey = credentialFor(provider);
  if (!apiKey) return { status: 'no-key', models: [] };
  try {
    const models = provider === 'openai' ? await listOpenAI(apiKey)
      : provider === 'claude' ? await listAnthropic(apiKey)
        : await listGemini(apiKey);
    return { status: 'live', models };
  } catch (error) {
    return { status: 'error', models: [], error: error.name === 'AbortError' ? `no answer within ${LIVE_LIST_TIMEOUT_MS / 1000} seconds` : error.message };
  }
}

// ==== MERGE ====
function isChatModel(provider, id, raw) {
  if (raw) return CHAT_MODES.has(raw.mode);
  if (provider === 'ollama' || provider === 'gemini') return !NOT_CHAT.test(id);
  if (provider === 'claude') return /^claude/.test(id) && !NOT_CHAT.test(id);
  return /^(gpt|o\d|chatgpt)/.test(id) && !NOT_CHAT.test(id);
}

function humanize(provider, id) {
  if (provider === 'ollama') return id;
  return id
    .replace(/-\d{8}$/, '')
    .replace(/^claude-(opus|sonnet|haiku)-(\d+)-(\d+)$/, (_, tier, major, minor) => `Claude ${cap(tier)} ${major}.${minor}`)
    .replace(/^claude-(opus|sonnet|haiku)-(\d+)$/, (_, tier, major) => `Claude ${cap(tier)} ${major}`)
    .replace(/^claude-/, 'Claude ')
    .replace(/^gpt-/, 'GPT-')
    .replace(/^gemini-/, 'Gemini ')
    .replace(/-preview$/, ' (preview)')
    .replace(/-(mini|nano|pro|flash|lite|sol|luna|terra)\b/g, (m, word) => ` ${cap(word)}`)
    .replace(/-([a-z])/g, (m, letter) => ` ${letter.toUpperCase()}`);
}
function cap(word) { return word.charAt(0).toUpperCase() + word.slice(1); }

function costOf(raw) {
  if (!raw || raw.input_cost_per_token == null) return null;
  return {
    input: raw.input_cost_per_token,
    output: raw.output_cost_per_token ?? null,
    cacheRead: raw.cache_read_input_token_cost ?? null,
    cacheWrite: raw.cache_creation_input_token_cost ?? null,
  };
}

function buildEntry(provider, live, raw, source, firstSeen, now) {
  const id = live.id;
  const deprecationDate = raw?.deprecation_date || null;
  const retired = !!deprecationDate && Date.parse(deprecationDate) <= now;
  const firstSeenAt = firstSeen.get(id) || now;
  const isNew = (live.createdAt && now - live.createdAt < NEW_MODEL_WINDOW_MS)
    || (firstSeen.initializedAt && firstSeenAt > firstSeen.initializedAt && now - firstSeenAt < NEW_MODEL_WINDOW_MS);
  return {
    name: id,
    provider,
    model: id,
    displayName: live.displayName || humanize(provider, id),
    maxInputTokens: raw?.max_input_tokens ?? live.maxInputTokens ?? null,
    maxOutputTokens: raw?.max_output_tokens ?? live.maxOutputTokens ?? null,
    supportsVision: raw ? !!raw.supports_vision : (provider !== 'ollama' ? null : false),
    supportsReasoning: raw ? !!raw.supports_reasoning : null,
    supportsTools: raw ? raw.supports_function_calling !== false : null,
    supportsXhighEffort: raw?.supports_xhigh_reasoning_effort === true,
    supportsMaxEffort: raw?.supports_max_reasoning_effort === true,
    endpoints: Array.isArray(raw?.supported_endpoints) ? raw.supported_endpoints : null,
    costs: costOf(raw),
    deprecationDate,
    successor: raw?.successor_model ? stripPrefix(provider, raw.successor_model) : null,
    retired,
    isNew: !!isNew,
    firstSeenAt,
    createdAt: live.createdAt || null,
    source,
    detailsKnown: !!raw,
    family: live.family || null,
    parameterSize: live.parameterSize || null,
  };
}

function catalogOnlyModels(provider) {
  if (!catalogIndex) return [];
  const { prefix, catalogProvider } = PROVIDERS[provider];
  const models = [];
  for (const [key, raw] of catalogIndex.byKey) {
    if (raw.litellm_provider !== catalogProvider || !CHAT_MODES.has(raw.mode)) continue;
    if (prefix && !key.startsWith(prefix)) continue;
    if (key.startsWith('ft:')) continue;
    models.push({ id: stripPrefix(provider, key), raw });
  }
  return models;
}

// ==== REFRESH ====
async function refresh({ reason = 'manual', force = false } = {}) {
  if (refreshing) return refreshing;
  refreshing = doRefresh(reason, force).finally(() => { refreshing = null; });
  return refreshing;
}

async function doRefresh(reason, force) {
  const startedAt = Date.now();
  const catalog = await loadCatalog(force);
  const providerIds = Object.keys(PROVIDERS);
  const lists = Object.fromEntries(await Promise.all(providerIds.map(async (provider) => [provider, await liveList(provider)])));

  const firstSeen = new Map(Object.entries(readJson(appMetaPath('first-seen'))?.models || {}));
  firstSeen.initializedAt = readJson(appMetaPath('first-seen'))?.initializedAt || null;
  const now = Date.now();
  const entries = [];
  const providerSummary = {};
  for (const provider of providerIds) {
    const list = lists[provider];
    let models;
    let source;
    if (list.status === 'live') {
      models = list.models.map((live) => ({ live, raw: catalogEntryFor(provider, live.id) })).filter(({ live, raw }) => isChatModel(provider, live.id, raw));
      source = 'live';
    } else if (provider === 'ollama') {
      models = [];
      source = 'none';
    } else {
      models = catalogOnlyModels(provider).filter(({ raw }) => !(raw.deprecation_date && Date.parse(raw.deprecation_date) <= now)).map(({ id, raw }) => ({ live: { id }, raw }));
      source = 'catalog';
    }
    for (const { live, raw } of models) {
      if (!firstSeen.has(live.id)) firstSeen.set(live.id, now);
      entries.push(buildEntry(provider, live, raw, source, firstSeen, now));
    }
    providerSummary[provider] = {
      label: PROVIDERS[provider].label,
      status: list.status,
      source,
      count: models.length,
      error: list.error || null,
      host: provider === 'ollama' ? ollamaHost() : null,
      detailsKnown: models.filter(({ raw }) => !!raw).length,
    };
  }

  const sync = service?.syncCatalogModelProfiles ? service.syncCatalogModelProfiles(entries) : { added: [], updated: 0, removed: [], retired: [] };
  entriesByName = new Map(entries.map((entry) => [entry.name, entry]));
  writeJson(appMetaPath('entries'), entries);
  writeJson(appMetaPath('first-seen'), { initializedAt: firstSeen.initializedAt || now, models: Object.fromEntries(firstSeen) });

  lastState = {
    refreshedAt: now,
    reason,
    durationMs: Date.now() - startedAt,
    catalog: { source: catalog.source, fetchedAt: catalog.fetchedAt || null, count: catalog.count, url: CATALOG_URL },
    providers: providerSummary,
    totals: { models: entries.length, retired: entries.filter((e) => e.retired).length, new: entries.filter((e) => e.isNew).length, detailsUnknown: entries.filter((e) => !e.detailsKnown).length },
    changes: { added: sync.added, removed: sync.removed, retired: sync.retired, updated: sync.updated },
  };
  writeJson(appMetaPath('state'), lastState);

  const problems = Object.entries(providerSummary).filter(([, s]) => s.status === 'error').map(([p, s]) => `${s.label}: ${s.error}`);
  logger.info('models.catalog', `The model list was refreshed (${reason}). ${entries.length} chat models from ${Object.values(providerSummary).filter((s) => s.status === 'live').length} live provider lists.`, {
    providers: Object.fromEntries(Object.entries(providerSummary).map(([p, s]) => [s.label, s.status === 'live' ? `${s.count} models (live list)` : s.status === 'catalog' ? `${s.count} models (catalog only, ${s.error ? `list failed: ${s.error}` : 'no key saved'})` : s.status === 'no-key' ? 'no key saved' : s.status === 'unreachable' ? `not reachable at ${s.host} (${s.error})` : s.status])),
    added: sync.added,
    removed: sync.removed,
    retiredInUse: sync.retired,
    capabilityCatalog: `${catalog.count} entries, ${catalog.source === 'network' ? 'downloaded now' : catalog.source === 'cache' ? 'saved copy from today' : catalog.source === 'stale-cache' ? 'older saved copy' : 'unavailable'}`,
    nextRefresh: new Date(now + REFRESH_INTERVAL_MS).toISOString(),
    nextStep: problems.length ? `Check the key for ${problems.join('; ')} in Settings → Models.` : 'No action required.',
  });
  warnAboutRetiredChoices();
  onChanged?.(lastState);
  return lastState;
}

// Chosen models that have passed their retirement date get a Log Panel warning naming the replacement.
function warnAboutRetiredChoices() {
  if (!service) return;
  const choices = { 'Chat default': service.getSetting?.('selected_model')?.value };
  const routing = service.getSetting?.('ai_routing')?.value || {};
  for (const [field, value] of Object.entries(routing)) if (value) choices[`Routing · ${field}`] = value;
  for (const [where, name] of Object.entries(choices)) {
    const entry = name ? entriesByName.get(name) : null;
    if (!entry?.retired) continue;
    logger.warn('models.catalog', `${where} points at ${entry.displayName}, which ${PROVIDERS[entry.provider].label} retired on ${entry.deprecationDate}.`, {
      model: name,
      replacement: entry.successor || 'none listed',
      effect: entry.successor ? `Requests are sent to ${entry.successor} instead until you choose a model in Settings.` : 'Requests will fail until you choose another model in Settings.',
    });
  }
}

// ==== LOOKUPS ====
function state() {
  return { ...(lastState || { refreshedAt: null, providers: {}, totals: null }), refreshing: !!refreshing, ollamaHost: ollamaHost(), ollamaConnected };
}
function getEntry(name) { return entriesByName.get(name) || null; }
function isOllamaConnected() { return ollamaConnected; }

async function setOllamaHost(host) {
  const value = String(host || '').trim() || OLLAMA_DEFAULT_HOST;
  if (!/^https?:\/\/[^\s/]+(:\d+)?\/?$/.test(value)) throw new Error('Enter the Ollama address like http://localhost:11434');
  service.setSetting('ollama_host', value);
  logger.info('models.catalog', 'The Ollama address was saved. Its model list is being re-read.', { host: value });
  return refresh({ reason: 'Ollama address changed' });
}

// ==== COST ====
// Token counts are reported in several shapes; LangChain's usage_metadata wins, then provider usage blocks.
function normalizeUsage(tokenUsage) {
  const reported = tokenUsage?.providerReported || [];
  const pick = (names) => {
    for (const { path: reportedPath, value } of reported) {
      if (!value || typeof value !== 'object') continue;
      if (!names.some((name) => reportedPath.endsWith(name))) continue;
      return value;
    }
    return null;
  };
  const langchain = pick(['usage_metadata']);
  if (langchain && (langchain.input_tokens != null || langchain.output_tokens != null)) {
    return {
      input: langchain.input_tokens || 0,
      output: langchain.output_tokens || 0,
      cacheRead: langchain.input_token_details?.cache_read || 0,
      cacheWrite: langchain.input_token_details?.cache_creation || 0,
    };
  }
  const usage = pick(['usage', 'tokenUsage', 'token_usage']);
  if (!usage) return null;
  return {
    input: usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokens ?? 0,
    output: usage.output_tokens ?? usage.completion_tokens ?? usage.completionTokens ?? 0,
    cacheRead: usage.cache_read_input_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? usage.input_tokens_details?.cached_tokens ?? 0,
    cacheWrite: usage.cache_creation_input_tokens ?? 0,
  };
}

function estimateCost(name, usage) {
  const entry = getEntry(name);
  if (!entry?.costs || !usage) return null;
  const { input, output, cacheRead, cacheWrite } = entry.costs;
  const billableInput = Math.max(0, usage.input - usage.cacheRead - usage.cacheWrite);
  const usd = billableInput * (input || 0)
    + usage.output * (output || 0)
    + usage.cacheRead * (cacheRead ?? input ?? 0)
    + usage.cacheWrite * (cacheWrite ?? input ?? 0);
  return { usd, pricedBy: 'LiteLLM catalog', perMillion: { input: (input || 0) * 1e6, output: (output || 0) * 1e6 } };
}

// Adds a cost block to an audit tokenUsage record; never throws.
function withCost(tokenUsage, modelName) {
  try {
    const usage = normalizeUsage(tokenUsage);
    const cost = usage ? estimateCost(modelName, usage) : null;
    return {
      ...tokenUsage,
      cost: usage ? {
        input_tokens: usage.input,
        output_tokens: usage.output,
        cache_read_tokens: usage.cacheRead,
        cache_write_tokens: usage.cacheWrite,
        usd: cost ? Number(cost.usd.toFixed(6)) : null,
        priced_by: cost ? cost.pricedBy : null,
        note: cost ? null : getEntry(modelName) ? 'No price is listed for this model, so the cost is unknown.' : 'This model is not in the catalog, so the cost is unknown.',
      } : { note: 'The provider reported no token counts, so no cost could be worked out.' },
    };
  } catch {
    return tokenUsage;
  }
}

function formatUsd(usd) {
  if (usd == null) return 'unknown';
  if (usd === 0) return '$0.00';
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

function logCost(tokenUsage, { provider, model, purpose }) {
  const cost = tokenUsage?.cost;
  if (!cost || cost.input_tokens == null) return;
  logger.info('agent.models', `AI reply finished · ${model} · ${cost.input_tokens.toLocaleString()} in / ${cost.output_tokens.toLocaleString()} out · ${formatUsd(cost.usd)}`, {
    provider, model, purpose: purpose || null,
    tokens: { input: cost.input_tokens, output: cost.output_tokens, cacheRead: cost.cache_read_tokens, cacheWrite: cost.cache_write_tokens },
    costUsd: cost.usd, pricedBy: cost.priced_by || null, note: cost.note || null,
  });
}

module.exports = {
  initialize, start, stop, refresh, state, getEntry, isOllamaConnected, ollamaHost, setOllamaHost,
  normalizeUsage, estimateCost, withCost, logCost, formatUsd, PROVIDERS, CATALOG_URL, OLLAMA_DEFAULT_HOST,
};
