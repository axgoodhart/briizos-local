/**
 * JS model factory.
 *
 * Model profiles (what exists, limits, prices, retirement) are written by
 * electron/model-catalog.js; nothing about a model is typed by hand here.
 * Every provider is reached through the in-process gateway (./gateway.js):
 *   - claude → @langchain/anthropic, native Messages shape
 *   - openai → @langchain/openai, Responses or Chat Completions as the catalog says
 *   - gemini / ollama → @langchain/openai in OpenAI shape; the gateway translates
 */

const crypto = require('crypto');
const { ChatAnthropic } = require('@langchain/anthropic');
const { ChatOpenAI } = require('@langchain/openai');
const { mergeConfigs } = require('@langchain/core/runnables');
const { IterableReadableStream } = require('@langchain/core/utils/stream');
const { logger } = require('../logger');
const {
  activeProviderHttpAudit,
  auditedProviderFetch,
  runInProviderHttpAudit,
  withProviderHttpAudit,
} = require('./provider-http-audit');
const { createStandaloneAudit } = require('./model-audit');
const { GATEWAY_BASE_URL, GATEWAY_PROVIDERS, RETRY_ATTEMPTS, REQUEST_TIMEOUT_MS, gatewayHeaders } = require('./gateway');
const { adapterFor } = require('../built-in-models');
const modelCatalog = require('../model-catalog');
const { usesResponses, normalizeChatConfig, configureResponses } = require('./chat-config');

const DEFAULT_MODEL = 'claude-sonnet-4-6'; // only while the profile table is still empty

// ==== REASONING EFFORT ====
const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const REASONING_LABELS = new Map([
  ['fast', 'none'], ['no reasoning', 'none'], ['fast / no reasoning', 'none'], ['none', 'none'],
  ['light', 'low'], ['low', 'low'], ['medium', 'medium'], ['high', 'high'],
  ['extra high', 'xhigh'], ['extra-high', 'xhigh'], ['xhigh', 'xhigh'], ['max', 'max'],
]);

// ==== CLAUDE THINKING ====
const CLAUDE_ADAPTIVE_FROM = 4.6;      // adaptive thinking (no token budget) from this version
const CLAUDE_FIXED_SAMPLING_FROM = 5.5; // temperature / top_p rejected from this version
const DEFAULT_THINKING_BUDGET = 4096;

let localDataService = null;
const successorNoticesShown = new Set();

// Capability → field inside the single 'ai_routing' settings object. A
// null/absent value means "follow the app default model profile".
const ROUTING_FIELDS = {
  'execubriiz-live': 'execubriizLive',
  'execubriiz-deep': 'execubriizDeep',
  background: 'background',
};

// Read the app-level routing override for a capability. Chat is intentionally
// excluded: it persists its choice as the legacy 'selected_model' setting.
function getRoutingModel(capabilityId) {
  const field = ROUTING_FIELDS[capabilityId];
  if (!field || !localDataService) return null;
  const value = localDataService.getSetting?.('ai_routing')?.value?.[field];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

// The installed @langchain/openai only sends `reasoning` for model names it
// recognises and silently drops it otherwise. Re-add it for any model the
// catalog marks as a reasoning model.
function keepReasoningParams(delegate) {
  if (!delegate || typeof delegate._getReasoningParams !== 'function') return;
  const original = delegate._getReasoningParams.bind(delegate);
  delegate._getReasoningParams = (options) => {
    const base = original(options);
    if (base !== undefined) return base;
    let reasoning;
    if (delegate.reasoning !== undefined) reasoning = { ...delegate.reasoning };
    if (options?.reasoning !== undefined) reasoning = { ...reasoning, ...options.reasoning };
    if (options?.reasoningEffort !== undefined && reasoning?.effort === undefined) {
      reasoning = { ...reasoning, effort: options.reasoningEffort };
    }
    return reasoning;
  };
}

// ==== LEARNED QUIRKS ====
// Per-model facts the provider taught us at runtime (e.g. which thinking format it accepts).
function getQuirk(model) {
  return localDataService?.getSetting?.('model_quirks')?.value?.[model] || {};
}
function rememberQuirk(model, patch) {
  if (!localDataService?.setSetting) return;
  const current = localDataService.getSetting?.('model_quirks')?.value || {};
  localDataService.setSetting('model_quirks', { ...current, [model]: { ...(current[model] || {}), ...patch, learnedAt: Date.now() } });
}

function learnFromProviderError(model, error) {
  const request = model?.briizosAudit?.request;
  if (request?.provider !== 'claude') return error;
  const status = error?.status ?? error?.statusCode ?? error?.cause?.status;
  const text = `${error?.message || ''} ${JSON.stringify(error?.error || error?.cause?.error || '')}`.toLowerCase();
  const current = request.effectiveParameters?.thinking?.type;
  if (Number(status) !== 400 || !/thinking/.test(text) || !current) return error;
  const next = current === 'adaptive' ? 'budget' : 'adaptive';
  rememberQuirk(request.model, { thinking: next });
  logger.warn('agent.models', `${request.model} rejected the "${current}" thinking format. briizOS will use the "${next}" format for this model from now on.`, {
    model: request.model, providerMessage: error.message, nextStep: 'Send the message again.',
  });
  error.message = `${request.model} did not accept the thinking setting (${error.message}). briizOS switched to the other format for this model; send the message again.`;
  return error;
}

// ==== MODEL CALL AUDIT ====
// Every call joins the open chat turn's audit, or opens its own standalone audited run.

function correlatedOptions(options, invocationRef) {
  const correlationCallback = {
    name: 'briizos-model-wire-correlation',
    awaitHandlers: true,
    handleChatModelStart: (_llm, _messages, runId) => {
      invocationRef.runId = runId || null;
    },
  };
  return mergeConfigs(options || {}, { callbacks: [correlationCallback] });
}

// The OpenAI SDK reports any failed fetch as "Connection error."; surface the real reason.
function explainTransportError(error) {
  if (!error?.cause || error.message !== 'Connection error.') return error;
  if (String(error.cause.code || '').startsWith('AI_')) return error.cause;
  const reasons = [];
  for (let cause = error.cause; cause && reasons.length < 4; cause = cause.cause) {
    if (cause.message) reasons.push(cause.code ? `${cause.message} (${cause.code})` : cause.message);
  }
  error.message = `The request did not reach the provider: ${reasons.join(' · ') || 'no network detail was reported'}.`;
  return error;
}

function openStandaloneRun(model, input, options, invocationRef) {
  const invocationId = options?.runId || crypto.randomUUID(); // LangChain reuses it, so wire events share the model_request id
  const audit = createStandaloneAudit({
    service: localDataService,
    purpose: model.briizosAudit?.purpose,
    request: model.briizosAudit?.request || { model: model.model || null },
    invocationId,
    invocationRef,
  });
  audit.start(input);
  return { ...audit, options: correlatedOptions({ ...options, runId: invocationId }, invocationRef) };
}

async function auditedInvoke(model, input, options, call) {
  const invocationRef = { runId: null };
  const turn = activeProviderHttpAudit();
  if (turn) {
    try {
      return await runInProviderHttpAudit({ ...turn, invocationRef }, () => call(correlatedOptions(options, invocationRef)));
    } catch (error) {
      throw learnFromProviderError(model, explainTransportError(error));
    }
  }
  const run = openStandaloneRun(model, input, options, invocationRef);
  let result;
  try {
    result = await runInProviderHttpAudit(run.context, () => call(run.options));
  } catch (error) {
    throw run.fail(learnFromProviderError(model, explainTransportError(error)));
  }
  run.succeed(result);
  return result;
}

async function auditedStream(model, input, options, call) {
  const invocationRef = { runId: null };
  const turn = activeProviderHttpAudit();
  const run = turn ? null : openStandaloneRun(model, input, options, invocationRef);
  const context = turn ? { ...turn, invocationRef } : run.context;
  const callOptions = run ? run.options : correlatedOptions(options, invocationRef);
  async function* chunks() {
    let message = null;
    let completed = false;
    let failed = false;
    try {
      for await (const chunk of await call(callOptions)) {
        message = message ? message.concat(chunk) : chunk;
        yield chunk;
      }
      completed = true;
    } catch (error) {
      failed = true;
      const reported = learnFromProviderError(model, explainTransportError(error));
      throw run ? run.fail(reported) : reported;
    } finally {
      if (run && !completed && !failed) run.stop(message);
    }
    if (run) run.succeed(message);
  }
  return IterableReadableStream.fromAsyncGenerator(withProviderHttpAudit(context, chunks));
}

function audited(Base) {
  const name = `Audited${Base.name}`;
  return {
    [name]: class extends Base {
      invoke(input, options) {
        return auditedInvoke(this, input, options, (callOptions) => super.invoke(input, callOptions));
      }

      stream(input, options) {
        return auditedStream(this, input, options, (callOptions) => super.stream(input, callOptions));
      }
    },
  }[name];
}

class AuditedChatOpenAI extends audited(ChatOpenAI) {
  constructor({ briizosReasoningModel = false, briizosTools, ...fields }) {
    super(fields);
    this.briizosReasoningModel = briizosReasoningModel;
    this.briizosTools = briizosTools;
    if (briizosTools) {
      const complete = this.responses.completionWithRetry.bind(this.responses);
      this.responses.completionWithRetry = (request, options) => complete(configureResponses(request, briizosTools), options);
    }
    if (briizosReasoningModel) {
      keepReasoningParams(this.responses);
      keepReasoningParams(this.completions);
    }
  }

  // ChatOpenAI.bindTools() calls withConfig(); keep this subclass and its audit label.
  withConfig(config) {
    const model = new AuditedChatOpenAI({ ...this.fields, briizosReasoningModel: this.briizosReasoningModel, briizosTools: this.briizosTools });
    model.briizosAudit = this.briizosAudit;
    model.defaultOptions = {
      ...this.defaultOptions,
      ...config,
    };
    return model;
  }
}

const AuditedChatAnthropic = audited(ChatAnthropic);

function setLocalDataService(service) {
  localDataService = service;
}

function detectProvider(name) {
  const m = String(name || '').toLowerCase();
  if (m.includes('openai_codex') || m.includes('codex-subscription') || m === 'codex') return 'codex';
  if (m.includes('ollama')) return 'ollama';
  if (m.includes('anthropic') || m.includes('claude')) return 'claude';
  if (m.includes('langchain_openai') || m.includes('gpt') || /\bo\d/.test(m) || m.includes('openai')) return 'openai';
  if (m.includes('langchain_google_genai') || m.includes('google') || m.includes('gemini')) return 'gemini';
  return 'unknown';
}

function providerForEntry(entry) {
  return detectProvider(`${entry?.use || ''} ${entry?.model || ''} ${entry?.name || ''}`);
}

function getConfiguredModels() {
  return localDataService?.listModelProfiles?.() || [];
}

function findProfile(models, name) {
  return models.find((m) => m.name === name || m.model === name || m.display_name === name) || null;
}

// A retired model with a listed replacement resolves to that replacement, so a
// retirement never silently breaks a saved choice.
function followSuccessor(models, entry) {
  let current = entry;
  for (let hops = 0; current?.retired && current.successor && hops < 3; hops += 1) {
    const next = findProfile(models, current.successor);
    if (!next || next.name === current.name) break;
    if (!successorNoticesShown.has(current.name)) {
      successorNoticesShown.add(current.name);
      logger.warn('agent.models', `${current.display_name || current.name} was retired by its provider on ${current.deprecationDate}; requests use ${next.display_name || next.name} instead.`, {
        retired: current.name, replacement: next.name, nextStep: 'Pick a model in Settings → Models to make the choice explicit.',
      });
    }
    current = next;
  }
  return current;
}

function resolveModelConfig(requestedName) {
  const models = getConfiguredModels();
  const requested = requestedName ? String(requestedName) : null;
  const selectedName = localDataService?.getSetting?.('selected_model')?.value;
  let entry = requested
    ? findProfile(models, requested)
    : findProfile(models, selectedName)
      || models.find((model) => model.isDefault)
      || models[0];

  if (!entry) {
    if (requested) throw new Error(`Unknown configured model: ${requested}`);
    return {
      name: requested || DEFAULT_MODEL,
      model: requested || DEFAULT_MODEL,
      provider: detectProvider(requested || DEFAULT_MODEL),
      maxTokens: null,
      supportsThinking: false,
      thinking: null,
      raw: null,
    };
  }
  entry = followSuccessor(models, entry);

  return {
    name: entry.name || entry.model || DEFAULT_MODEL,
    model: entry.model || entry.name || DEFAULT_MODEL,
    provider: entry.provider || providerForEntry(entry),
    maxTokens: Number.isFinite(entry.maxTokens) ? entry.maxTokens : null,
    supportsThinking: !!entry.supportsThinking,
    supportsXhighEffort: !!entry.supportsXhighEffort,
    supportsMaxEffort: !!entry.supportsMaxEffort,
    detailsKnown: entry.detailsKnown !== false,
    endpoints: Array.isArray(entry.endpoints) ? entry.endpoints : null,
    thinking: entry.thinking || null,
    raw: entry,
  };
}

// ==== PROVIDER CREDENTIAL SOURCES ====
const PROVIDER_ENV_VARS = { claude: ['ANTHROPIC_API_KEY'], openai: ['OPENAI_API_KEY'], gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] };

// A key saved in Settings → Models wins; environment variables are the fallback. Ollama needs none.
function resolveProviderCredential(provider) {
  if (provider === 'ollama') return { key: 'ollama', source: 'not-needed', variable: null };
  const variables = PROVIDER_ENV_VARS[provider];
  if (!variables) return { key: '', source: null, variable: null };
  const saved = localDataService?.getProviderApiKey?.(provider) || '';
  if (saved) return { key: saved, source: 'saved', variable: null };
  const variable = variables.find((name) => process.env[name]) || null;
  return variable ? { key: process.env[variable], source: 'environment', variable } : { key: '', source: null, variable: null };
}

function getApiKey(provider) {
  return resolveProviderCredential(provider).key;
}

function claudeVersion(modelName) {
  const match = /claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d+))?/i.exec(String(modelName || ''));
  if (!match) return null;
  return Number(match[1]) + (match[2] ? Number(match[2]) / 10 : 0);
}

function claudeThinking(resolved, thinkingEnabled, outputTokens) {
  if (!thinkingEnabled || !resolved.supportsThinking) return null;
  const learned = getQuirk(resolved.model).thinking;
  const version = claudeVersion(resolved.model);
  const adaptive = learned ? learned === 'adaptive' : (version == null || version >= CLAUDE_ADAPTIVE_FROM);
  if (adaptive) return { type: 'adaptive' };
  const configured = resolved.thinking?.budget_tokens || DEFAULT_THINKING_BUDGET;
  const budget = outputTokens == null ? configured : Math.min(configured, Math.max(1024, outputTokens - 1024));
  return { type: 'enabled', budget_tokens: budget };
}

/**
 * Map a UI label (Light, Extra High, Fast / No reasoning…) to the provider value
 * and check it against what the catalog says this model accepts.
 */
function normalizeReasoningEffort(value, resolved) {
  if (!resolved?.supportsThinking) return null;
  if (value == null || String(value).trim() === '') return null; // provider default
  const label = String(value).trim().toLowerCase().replace(/\s+/g, ' ');
  if (label === 'ultra') {
    throw new Error('Ultra is a separate multi-agent beta mode, not a reasoning effort. Choose Max for a single-agent request.');
  }
  const effort = REASONING_LABELS.get(label) || label;
  const allowed = REASONING_EFFORTS.filter((level) => !resolved.detailsKnown
    || (level !== 'xhigh' || resolved.supportsXhighEffort) && (level !== 'max' || resolved.supportsMaxEffort));
  if (!allowed.includes(effort)) {
    throw new Error(`${resolved.model} does not accept the reasoning effort "${value}". Choose one of: ${allowed.join(', ')}.`);
  }
  return effort;
}

/**
 * Resolve the exact non-secret constructor settings that will reach the
 * provider adapter. Keeping this separate from credential lookup lets the
 * audit ledger explain failed configuration/model resolution without ever
 * receiving an API key.
 */
function resolveChatModelRequest({
  name = null,
  thinkingEnabled = false,
  reasoningEffort = null,
  chatConfig = null,
  temperature = null,
  topP = null,
  maxTokens = null,
} = {}) {
  const resolved = resolveModelConfig(name);
  const modelName = resolved.model;
  const provider = resolved.provider;
  const adapter = adapterFor(provider);
  const chat = normalizeChatConfig(resolved.raw || resolved, chatConfig);
  if (chat?.mode === 'off') thinkingEnabled = false;
  const json = chat?.format === 'json_object';

  const common = { model: modelName, streaming: true };
  const outputTokens = maxTokens == null ? resolved.maxTokens : Math.min(maxTokens, resolved.maxTokens || maxTokens);
  const version = provider === 'claude' ? claudeVersion(modelName) : null;
  const claudeFixedSampling = provider === 'claude' && version != null && version >= CLAUDE_FIXED_SAMPLING_FROM;
  const thinking = provider === 'claude' ? claudeThinking(resolved, thinkingEnabled, outputTokens) : null;
  const openAIReasoningModel = provider === 'openai' && (resolved.supportsThinking || !!chat?.effort);
  const useResponsesApi = usesResponses(resolved);
  const effort = chat?.effort || (provider === 'openai' ? normalizeReasoningEffort(reasoningEffort, resolved) : null);
  // Gemini's defaults are tuned per model; reasoning models and fixed-sampling Claude versions reject these knobs.
  const samplingAllowed = provider !== 'gemini' && !openAIReasoningModel && !claudeFixedSampling && !thinking;
  if (temperature != null && samplingAllowed) common.temperature = temperature;

  let constructorOptions;
  switch (provider) {
    case 'codex': {
      constructorOptions = { streaming: true, subscriptionAuth: true };
      break;
    }
    case 'claude': {
      constructorOptions = { ...common, maxRetries: 0 };
      if (outputTokens != null) constructorOptions.maxTokens = outputTokens;
      if (topP != null && samplingAllowed) constructorOptions.topP = topP;
      if (thinking) constructorOptions.thinking = thinking;
      break;
    }
    case 'openai': {
      constructorOptions = { ...common, maxRetries: 0 };
      if (outputTokens != null) constructorOptions.maxTokens = outputTokens;
      if (topP != null && samplingAllowed) constructorOptions.topP = topP;
      if (useResponsesApi) constructorOptions.useResponsesApi = true;
      if (effort || chat?.mode === 'pro') {
        constructorOptions.reasoning = { ...(effort && { effort }), ...(chat?.mode === 'pro' && { mode: 'pro' }) };
      }
      if (chat?.serviceTier) constructorOptions.service_tier = chat.serviceTier;
      if (useResponsesApi && (json || chat?.verbosity)) {
        constructorOptions.modelKwargs = { text: {
          ...(json && { format: { type: 'json_object' } }),
          ...(chat?.verbosity && { verbosity: chat.verbosity }),
        } };
      } else if (!useResponsesApi && chat?.verbosity) constructorOptions.verbosity = chat.verbosity;
      break;
    }
    case 'gemini':
    case 'ollama':
    default: {
      constructorOptions = { ...common, maxRetries: 0 };
      if (outputTokens != null) constructorOptions.maxTokens = outputTokens;
      if (topP != null && samplingAllowed) constructorOptions.topP = topP;
      break;
    }
  }

  if (!useResponsesApi && (json || (provider === 'gemini' && effort))) {
    constructorOptions.modelKwargs = {
      ...(json && { response_format: { type: 'json_object' } }),
      ...(provider === 'gemini' && effort && { reasoning_effort: effort }),
    };
  }
  const customHost = provider === 'ollama' ? modelCatalog.ollamaHost() : null;
  return {
    provider,
    model: modelName,
    profileName: resolved.name,
    adapter,
    constructorOptions,
    customHost,
    chat,
    effectiveParameters: {
      streaming: true,
      temperature: constructorOptions.temperature ?? null,
      top_p: constructorOptions.topP ?? null,
      max_tokens: outputTokens ?? null,
      provider_max_tokens_parameter: provider === 'claude' ? 'max_tokens' : useResponsesApi ? 'max_output_tokens' : 'max_tokens',
      thinking: constructorOptions.thinking || false,
      reasoning_effort: effort,
      ...(chat && {
        reasoning_mode: chat.mode, service_tier: chat.serviceTier, text_format: chat.format,
        verbosity: chat.verbosity, prompt_characters: chat.prompt.length,
        enabled_options: Object.keys(chat).filter(key => chat[key] === true),
      }),
      provider_reasoning_parameter: effort ? (useResponsesApi ? 'reasoning.effort' : 'reasoning_effort') : null,
      openai_endpoint: provider === 'openai' ? (useResponsesApi ? '/v1/responses' : '/v1/chat/completions') : null,
      gateway: provider === 'codex' ? null : {
        provider: GATEWAY_PROVIDERS[provider] || provider,
        request_shape: provider === 'claude' ? 'anthropic messages' : useResponsesApi ? 'openai responses' : 'openai chat completions',
        retry_attempts: RETRY_ATTEMPTS,
        timeout_ms: REQUEST_TIMEOUT_MS,
        custom_host: customHost,
      },
    },
    modelCapabilities: {
      supports_thinking: resolved.supportsThinking,
      openai_reasoning_model: openAIReasoningModel,
      openai_responses_api: useResponsesApi,
      claude_adaptive_thinking: thinking?.type === 'adaptive',
      details_from_catalog: resolved.detailsKnown,
      retired: !!resolved.raw?.retired,
    },
  };
}

/**
 * Create a chat model instance. `options.purpose` labels its audit run when
 * it is called outside a chat turn (shown in AI Visibility).
 */
function createChatModel(options = {}) {
  const request = resolveChatModelRequest(options);
  if (request.provider === 'codex') {
    throw new Error('Codex Subscription turns must use the Codex app-server provider path.');
  }
  if (!GATEWAY_PROVIDERS[request.provider]) {
    throw new Error(`No AI provider is known for ${request.profileName}. Refresh the model list in Settings → Models.`);
  }
  const apiKey = getApiKey(request.provider);
  if (!apiKey) {
    throw new Error(`No encrypted API credential is configured for ${request.provider}`);
  }

  logger.info('agent.models', 'AI request settings were resolved locally. The provider has not accepted or processed the request yet.', {
    profileName: request.profileName,
    modelName: request.model,
    provider: request.provider,
    adapter: request.adapter,
    effectiveParameters: request.effectiveParameters,
    providerContactedByThisStep: false,
  });

  const metadata = {
    briizos_effective_model_config: {
      provider: request.provider,
      model: request.model,
      profile_name: request.profileName,
      adapter: request.adapter,
      parameters: request.effectiveParameters,
      capabilities: request.modelCapabilities,
    },
  };
  const defaultHeaders = gatewayHeaders(request.provider, { customHost: request.customHost });
  let model;
  if (request.provider === 'claude') {
    model = new AuditedChatAnthropic({
      ...request.constructorOptions,
      apiKey,
      metadata,
      clientOptions: { baseURL: GATEWAY_BASE_URL, fetch: auditedProviderFetch, defaultHeaders, maxRetries: 0 },
    });
  } else {
    model = new AuditedChatOpenAI({
      ...request.constructorOptions,
      apiKey,
      metadata,
      briizosReasoningModel: request.modelCapabilities.openai_reasoning_model,
      briizosTools: request.modelCapabilities.openai_responses_api ? request.chat : null,
      configuration: { baseURL: GATEWAY_BASE_URL, fetch: auditedProviderFetch, defaultHeaders, maxRetries: 0 },
    });
  }
  model.briizosAudit = { purpose: options.purpose || null, request };
  return model;
}

module.exports = {
  createChatModel,
  detectProvider,
  resolveChatModelRequest,
  getRoutingModel,
  ROUTING_FIELDS,
  normalizeReasoningEffort,
  DEFAULT_MODEL,
  setLocalDataService,
  resolveProviderCredential,
  PROVIDER_ENV_VARS,
};
