/**
 * In-process Portkey AI Gateway.
 *
 * The bundled gateway (electron/vendor/portkey-gateway.mjs, built from
 * vendor/portkey-gateway) is a request handler, not a server. Provider SDKs are
 * pointed at a placeholder address and their fetch is handed straight to the
 * gateway's app.fetch in memory: no port, no process. The gateway translates
 * the request for the provider, retries, and times out; its real outbound
 * calls are recorded here so the audit can show every attempt.
 */

const path = require('path');
const { pathToFileURL } = require('url');
const { AsyncLocalStorage } = require('node:async_hooks');

// ==== GATEWAY POLICY ====
const GATEWAY_BASE_URL = 'http://portkey.briizos.local/v1'; // never resolved; requests are dispatched in memory
const RETRY_ATTEMPTS = 2;
const RETRY_STATUS_CODES = [429, 500, 502, 503, 504];
const REQUEST_TIMEOUT_MS = 120000;
const BUNDLE_PATH = path.join(__dirname, '..', 'vendor', 'portkey-gateway.mjs');
const BUILD_STAMP_PATH = path.join(__dirname, '..', 'vendor', 'portkey-gateway.build.json');

// Portkey's provider ids for briizOS providers.
const GATEWAY_PROVIDERS = { claude: 'anthropic', openai: 'openai', gemini: 'google', ollama: 'ollama' };

process.env.PORTKEY_CONSOLE_LOG = 'off'; // briizOS keeps its own record of every call

const outboundWire = new AsyncLocalStorage();
const realFetch = globalThis.fetch;
let appPromise = null;

// Records each real network call the gateway makes while serving one request.
function recordingFetch(input, init) {
  const store = outboundWire.getStore();
  if (!store) return realFetch.call(undefined, input, init);
  const startedAt = Date.now();
  let origin = null;
  let pathname = null;
  try {
    const url = new URL(input instanceof Request ? input.url : String(input));
    origin = url.origin;
    pathname = url.pathname;
  } catch { /* leave unknown */ }
  const attempt = { attempt: store.attempts.length + 1, origin, path: pathname, method: String(init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase(), status: null, ok: null, ms: null, error: null };
  store.attempts.push(attempt);
  return realFetch.call(undefined, input, init).then((response) => {
    attempt.status = response.status;
    attempt.ok = response.ok;
    attempt.ms = Date.now() - startedAt;
    return response;
  }, (error) => {
    attempt.error = error?.message || String(error);
    attempt.ms = Date.now() - startedAt;
    throw error;
  });
}
globalThis.fetch = recordingFetch;

function loadGateway() {
  if (!appPromise) {
    appPromise = import(pathToFileURL(BUNDLE_PATH).href).then((module) => module.app).catch((error) => {
      appPromise = null;
      const missing = /ERR_MODULE_NOT_FOUND|Cannot find module/.test(error?.message || '');
      const wrapped = new Error(missing
        ? 'The AI gateway bundle is missing. Run `npm run gateway:build` (it also runs at npm install) and restart briizOS.'
        : `The AI gateway bundle could not be loaded: ${error?.message}`);
      wrapped.code = 'AI_GATEWAY_UNAVAILABLE';
      wrapped.status = 400; // never retried by the SDKs
      wrapped.statusCode = 400;
      throw wrapped;
    });
  }
  return appPromise;
}

function buildInfo() {
  try { return require(BUILD_STAMP_PATH); } catch { return null; }
}

// Headers the SDK sends on every request so the gateway knows where and how to forward it.
function gatewayHeaders(provider, { customHost = null, retryAttempts = RETRY_ATTEMPTS, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const headers = {
    'x-portkey-provider': GATEWAY_PROVIDERS[provider] || provider,
    'x-portkey-config': JSON.stringify({ retry: { attempts: retryAttempts, on_status_codes: RETRY_STATUS_CODES } }),
    'x-portkey-request-timeout': String(timeoutMs),
    'x-portkey-strict-open-ai-compliance': 'false', // keep provider extras (thinking blocks, usage details)
  };
  if (customHost) headers['x-portkey-custom-host'] = customHost;
  return headers;
}

function gatewaySummary(response, attempts) {
  const header = (name) => response?.headers?.get?.(name) ?? null;
  return {
    provider: header('x-portkey-provider'),
    retry_attempt_count: Number(header('x-portkey-retry-attempt-count') ?? 0),
    cache_status: header('x-portkey-cache-status'),
    last_used_option: header('x-portkey-last-used-option-index'),
    gateway_exception: header('x-portkey-gateway-exception'),
    provider_attempts: attempts,
  };
}

// Hands one SDK request to the in-memory gateway. Returns the response plus what the gateway did.
async function dispatch(input, init) {
  const app = await loadGateway();
  const request = input instanceof Request && !init ? input : new Request(input instanceof Request ? input.url : input, init);
  const store = { attempts: [] };
  const response = await outboundWire.run(store, () => app.fetch(request, process.env));
  return { response, gateway: gatewaySummary(response, store.attempts) };
}

function isGatewayUrl(input) {
  try {
    return new URL(input instanceof Request ? input.url : String(input)).origin === new URL(GATEWAY_BASE_URL).origin;
  } catch {
    return false;
  }
}

module.exports = {
  GATEWAY_BASE_URL, GATEWAY_PROVIDERS, RETRY_ATTEMPTS, RETRY_STATUS_CODES, REQUEST_TIMEOUT_MS,
  dispatch, gatewayHeaders, isGatewayUrl, loadGateway, buildInfo,
};
