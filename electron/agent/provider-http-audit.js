/**
 * Provider transport audit context.
 *
 * LangGraph agents are cached and can serve concurrent turns, so a callback
 * stored directly on a model instance would mix unrelated conversations.
 * AsyncLocalStorage keeps the transport capture attached to the turn whose
 * async iterator is currently advancing.
 *
 * Every provider SDK is given auditedProviderFetch. Requests addressed to the
 * gateway placeholder host are handed to the in-process gateway; anything else
 * goes to the network directly.
 */

const crypto = require('crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { sanitizeForAudit } = require('./audit');
const { dispatch, isGatewayUrl } = require('./gateway');

const providerHttpAudit = new AsyncLocalStorage();
const nativeFetch = globalThis.fetch;
const MODEL_REQUEST_PATH = /\/(chat\/completions|responses|messages)$/;

function stopWithoutRetry(message, code) {
  const error = new Error(message);
  error.code = code;
  error.status = 400;
  error.statusCode = 400;
  return error;
}

// The audit run (chat turn or standalone call) that is still open; null once its turn has ended.
function activeProviderHttpAudit() {
  const context = providerHttpAudit.getStore();
  return context && context.lifecycle?.open !== false ? context : null;
}

function runInProviderHttpAudit(context, task) {
  return providerHttpAudit.run(context, task);
}

function selectedResponseHeaders(value) {
  if (!value) return {};
  try {
    const headers = new Headers(value);
    const result = {};
    for (const key of [
      'x-request-id',
      'request-id',
      'openai-processing-ms',
      'x-ratelimit-limit-requests',
      'x-ratelimit-remaining-requests',
      'x-ratelimit-reset-requests',
      'x-ratelimit-limit-tokens',
      'x-ratelimit-remaining-tokens',
      'x-ratelimit-reset-tokens',
      'anthropic-ratelimit-requests-remaining',
      'anthropic-ratelimit-tokens-remaining',
    ]) {
      const headerValue = headers.get(key);
      if (headerValue != null) result[key] = headerValue;
    }
    return result;
  } catch {
    return { selected_headers_unreadable: true };
  }
}

function endpointDetails(input, init) {
  try {
    const requestObject = typeof Request !== 'undefined' && input instanceof Request
      ? input
      : null;
    const url = new URL(requestObject?.url || String(input));
    return {
      method: String(init?.method || requestObject?.method || 'GET').toUpperCase(),
      origin: url.origin,
      path: url.pathname,
    };
  } catch {
    return {
      method: String(init?.method || 'GET').toUpperCase(),
      origin: null,
      path: String(input),
    };
  }
}

async function describeBody(body) {
  if (body == null) {
    return {
      body_type: null,
      byte_length: 0,
      serialized_body_redacted: null,
      parsed_json_body: null,
      original_body_sha256: null,
    };
  }

  let serializedBody = null;
  let bodyType = body?.constructor?.name || typeof body;
  let base64Body = null;

  if (typeof body === 'string') {
    serializedBody = body;
    bodyType = 'string';
  } else if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    serializedBody = body.toString();
    bodyType = 'URLSearchParams';
  } else if (typeof Buffer !== 'undefined' && Buffer.isBuffer(body)) {
    base64Body = body.toString('base64');
    bodyType = 'Buffer';
  } else if (ArrayBuffer.isView(body)) {
    base64Body = Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString('base64');
  } else if (body instanceof ArrayBuffer) {
    base64Body = Buffer.from(body).toString('base64');
  } else if (typeof Blob !== 'undefined' && body instanceof Blob) {
    serializedBody = await body.text();
    bodyType = 'Blob';
  } else if (typeof FormData !== 'undefined' && body instanceof FormData) {
    return {
      body_type: 'FormData',
      byte_length: null,
      serialized_body_redacted: null,
      parsed_json_body: null,
      form_fields: [...body.entries()].map(([key, value]) => ({
        key,
        value: typeof value === 'string'
          ? value
          : {
            type: value?.constructor?.name || 'File',
            name: value?.name || null,
            size: value?.size ?? null,
            mime_type: value?.type || null,
          },
      })),
      note: 'The runtime creates the multipart boundary during fetch, so field values are retained but the generated boundary bytes are not available at this hook.',
    };
  } else {
    serializedBody = String(body);
  }

  let parsedJsonBody = null;
  if (serializedBody != null) {
    try {
      parsedJsonBody = JSON.parse(serializedBody);
    } catch {
      parsedJsonBody = null;
    }
  }

  const byteLength = serializedBody != null
    ? Buffer.byteLength(serializedBody, 'utf8')
    : base64Body != null
      ? Buffer.from(base64Body, 'base64').byteLength
      : null;
  const originalBodySha256 = serializedBody != null
    ? crypto.createHash('sha256').update(serializedBody).digest('hex')
    : base64Body != null
      ? crypto.createHash('sha256').update(Buffer.from(base64Body, 'base64')).digest('hex')
      : null;
  const redactedParsedJsonBody = parsedJsonBody == null
    ? null
    : sanitizeForAudit(parsedJsonBody);
  const redactedSerializedBody = redactedParsedJsonBody == null
    ? serializedBody == null
      ? null
      : sanitizeForAudit(serializedBody)
    : JSON.stringify(redactedParsedJsonBody);

  return {
    body_type: bodyType,
    byte_length: byteLength,
    original_body_sha256: originalBodySha256,
    serialized_body_redacted: redactedSerializedBody,
    parsed_json_body: redactedParsedJsonBody,
    base64_body: base64Body,
  };
}

async function captureRequest(input, init = {}, viaGateway) {
  const endpoint = endpointDetails(input, init);
  return {
    wire_request_id: crypto.randomUUID(),
    capture_boundary: viaGateway
      ? 'custom fetch immediately before the in-process AI gateway'
      : 'custom fetch immediately before network dispatch',
    via_gateway: viaGateway,
    endpoint_origin: endpoint.origin,
    endpoint_path: endpoint.path,
    method: endpoint.method,
    body: await describeBody(init.body),
  };
}

function captureResponse(response, wireRequestId, gateway) {
  return {
    wire_request_id: wireRequestId,
    capture_boundary: gateway
      ? 'custom fetch immediately after the in-process AI gateway returned response headers'
      : 'custom fetch immediately after response headers arrived',
    status: response?.status ?? null,
    status_text: response?.statusText || null,
    ok: response?.ok ?? null,
    redirected: response?.redirected ?? null,
    response_type: response?.type || null,
    selected_headers: selectedResponseHeaders(response?.headers),
    gateway: gateway || null, // which provider was reached, how many retries, every outbound attempt
    body_note: 'The streamed response body is retained by LangChain model stream/completion audit events instead of being consumed at the fetch boundary.',
  };
}

async function send(input, init, viaGateway) {
  if (viaGateway) return dispatch(input, init);
  if (typeof nativeFetch !== 'function') {
    throw new Error('The runtime has no fetch implementation for the AI provider request.');
  }
  return { response: await nativeFetch.call(undefined, input, init), gateway: null };
}

async function auditedProviderFetch(input, init) {
  const endpoint = endpointDetails(input, init);
  const viaGateway = isGatewayUrl(input);
  const isModelRequest = endpoint.method === 'POST' && MODEL_REQUEST_PATH.test(endpoint.path);
  if (!isModelRequest) return (await send(input, init, viaGateway)).response;

  const context = activeProviderHttpAudit();
  if (!context) {
    throw stopWithoutRetry(
      'The AI request had no turn-scoped audit context, so briizOS stopped it before it was sent.',
      'AI_AUDIT_CONTEXT_MISSING',
    );
  }
  if (typeof init?.body !== 'string' && !ArrayBuffer.isView(init?.body)) {
    throw stopWithoutRetry(
      'The provider SDK did not expose a serialized request body, so briizOS stopped the request instead of sending it without a complete audit record.',
      'AI_AUDIT_REQUEST_BODY_UNAVAILABLE',
    );
  }
  const langchainInvocationId = context.invocationRef?.runId || null;
  if (!langchainInvocationId) {
    throw stopWithoutRetry(
      'The AI request could not be correlated to its LangChain model invocation, so briizOS stopped it before it was sent.',
      'AI_AUDIT_INVOCATION_MISSING',
    );
  }

  const request = {
    ...await captureRequest(input, init, viaGateway),
    langchain_invocation_id: langchainInvocationId,
  };
  const requestContext = await context.onRequest?.(request);
  let sent;
  try {
    sent = await send(input, init, viaGateway);
  } catch (error) {
    try {
      await context.onNetworkError?.(request, error, requestContext);
    } catch {
      // Preserve the original transport failure. The required model_error
      // record later in the turn decides whether the outcome is auditable.
    }
    throw error;
  }
  try {
    await context.onResponse?.(captureResponse(sent.response, request.wire_request_id, sent.gateway), requestContext);
  } catch {
    // Never turn a post-dispatch bookkeeping failure into a provider retry.
    // The required model_response/model_error write later fails the turn closed.
  }
  return sent.response;
}

/**
 * Advance every async-generator step inside the supplied turn context. Merely
 * creating an async generator inside AsyncLocalStorage is insufficient because
 * its body does not execute until next() is called.
 */
async function* withProviderHttpAudit(context, iterableFactory) {
  const iterator = providerHttpAudit.run(
    context,
    () => iterableFactory()[Symbol.asyncIterator](),
  );
  let finished = false;
  try {
    while (!finished) {
      const step = await providerHttpAudit.run(context, () => iterator.next());
      finished = !!step.done;
      if (!finished) yield step.value;
    }
  } finally {
    if (!finished && typeof iterator.return === 'function') {
      await providerHttpAudit.run(context, () => iterator.return());
    }
  }
}

module.exports = {
  activeProviderHttpAudit,
  auditedProviderFetch,
  runInProviderHttpAudit,
  withProviderHttpAudit,
};
