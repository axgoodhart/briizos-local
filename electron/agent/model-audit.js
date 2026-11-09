// One audit ledger for every model call; calls outside a chat turn get their own standalone run.

const crypto = require('crypto');
const { logger } = require('../logger');
const { collectTokenUsage, sanitizeForAudit, serializeError } = require('./audit');
const { withCost, logCost } = require('../model-catalog');

// ==== STANDALONE RUN ====
const STANDALONE_THREAD_ID = 'background'; // AI Visibility groups non-chat calls here
const STANDALONE_TURN_KIND = 'background';
const DEFAULT_PURPOSE = 'Background model call';

function writeAiAuditEvent(service, event) {
  if (!service?.appendAiTurnAuditEvent) {
    logger.error(
      'agent.audit',
      'The AI request/response record could not be saved because local AI audit storage is unavailable.',
      { threadId: event.threadId, turnId: event.turnId, eventType: event.eventType },
    );
    return null;
  }
  try {
    return service.appendAiTurnAuditEvent({
      ...event,
      effectiveConfig: sanitizeForAudit(event.effectiveConfig || {}),
      permissionPolicy: event.permissionPolicy == null ? null : sanitizeForAudit(event.permissionPolicy),
      request: event.request == null ? null : sanitizeForAudit(event.request),
      response: event.response == null ? null : sanitizeForAudit(event.response),
      error: event.error == null ? null : sanitizeForAudit(event.error),
      tokenUsage: event.tokenUsage == null ? null : sanitizeForAudit(event.tokenUsage),
    });
  } catch (error) {
    logger.error(
      'agent.audit',
      'The AI request/response record could not be written to the local database.',
      {
        threadId: event.threadId,
        turnId: event.turnId,
        invocationId: event.invocationId || null,
        eventType: event.eventType,
        databaseError: error?.message,
      },
    );
    return null;
  }
}

// Status 400 keeps LangChain and the OpenAI SDK from retrying a local storage failure.
function requiredWriteError(message, eventType, stage) {
  const error = new Error(message);
  error.code = 'AI_AUDIT_REQUIRED_WRITE_FAILED';
  error.auditEventType = eventType;
  error.auditStage = stage;
  error.status = 400;
  error.statusCode = 400;
  return error;
}

const BEFORE_PROVIDER = { stage: 'before_provider', message: 'The AI request record could not be saved, so briizOS stopped this call before it left this machine.' };
const AFTER_PROVIDER = { stage: 'after_provider', message: 'The provider answered, but briizOS could not save the outcome record, so this call is not being reported as successful.' };

function messageEnvelope(message) {
  if (message == null || typeof message !== 'object') return { value: message ?? null };
  return {
    type: message._getType?.() || message.constructor?.name || null,
    id: message.id || null,
    content: message.content ?? null,
    tool_calls: message.tool_calls || [],
    invalid_tool_calls: message.invalid_tool_calls || [],
    additional_kwargs: message.additional_kwargs || {},
    response_metadata: message.response_metadata || {},
    usage_metadata: message.usage_metadata || null,
  };
}

function inputEnvelope(input) {
  if (Array.isArray(input)) return input.map((entry) => (typeof entry === 'object' && entry ? messageEnvelope(entry) : entry));
  return typeof input === 'object' && input ? messageEnvelope(input) : input;
}

function createStandaloneAudit({ service, purpose, request = {}, invocationId, invocationRef }) {
  const turnId = crypto.randomUUID();
  const label = String(purpose || DEFAULT_PURPOSE).slice(0, 200);
  const effectiveConfig = {
    provider: request.provider || null,
    model: request.model || null,
    profile_name: request.profileName || null,
    adapter: request.adapter || null,
    adapter_constructor_options: request.constructorOptions || null,
    model_parameters: request.effectiveParameters || null,
    model_capabilities: request.modelCapabilities || null,
    run_scope: 'Standalone model call made outside a chat turn.',
  };
  const base = {
    threadId: STANDALONE_THREAD_ID,
    turnId,
    turnKind: STANDALONE_TURN_KIND,
    turnLabel: label,
    provider: request.provider || null,
    model: request.model || null,
    modality: STANDALONE_TURN_KIND,
    effectiveConfig,
    permissionPolicy: null,
  };
  const startedAt = Date.now();
  let modelRequest = null;

  const record = (event, required = null) => {
    const saved = writeAiAuditEvent(service, { ...base, invocationId: null, ...event });
    if (!saved && required) throw requiredWriteError(required.message, event.eventType, required.stage);
    return saved;
  };
  const wireInvocationId = () => invocationRef?.runId || invocationId;

  const context = {
    lifecycle: { open: true },
    invocationRef,
    onRequest: (wireRequest) => {
      const model = wireRequest.body?.parsed_json_body?.model || base.model;
      record({ invocationId: wireInvocationId(), model, eventType: 'provider_http_request', outcome: 'dispatching', request: wireRequest }, BEFORE_PROVIDER);
      return {
        requestReference: {
          wire_request_id: wireRequest.wire_request_id,
          endpoint_path: wireRequest.endpoint_path,
          body_byte_length: wireRequest.body?.byte_length ?? null,
          original_body_sha256: wireRequest.body?.original_body_sha256 || null,
        },
      };
    },
    onResponse: (wireResponse, wireContext = {}) => {
      record({
        invocationId: wireInvocationId(),
        eventType: 'provider_http_response',
        outcome: wireResponse.ok ? 'response_headers_received' : 'http_error_response_received',
        request: wireContext.requestReference || { wire_request_id: wireResponse.wire_request_id },
        response: wireResponse,
      });
    },
    onNetworkError: (wireRequest, error, wireContext = {}) => {
      record({
        invocationId: wireInvocationId(),
        eventType: 'provider_http_error',
        outcome: 'network_failed',
        request: wireContext.requestReference || wireRequest,
        error: serializeError(error),
      });
    },
  };

  const close = () => { context.lifecycle.open = false; };

  return {
    context,
    start(input) {
      modelRequest = { purpose: label, provider_input: inputEnvelope(input), effective_model_request: effectiveConfig };
      record({ eventType: 'turn_started', outcome: 'started', request: { purpose: label } }, BEFORE_PROVIDER);
      try {
        record({ invocationId, eventType: 'model_request', outcome: 'requested', request: modelRequest }, BEFORE_PROVIDER);
      } catch (error) {
        close();
        record({ eventType: 'turn_error', outcome: 'blocked_by_audit_storage', error: serializeError(error) }); // keeps the run from reading as active
        throw error;
      }
    },
    succeed(output) {
      close();
      const response = messageEnvelope(output);
      const tokenUsage = withCost(collectTokenUsage(response), base.model);
      record({ invocationId, eventType: 'model_response', outcome: 'succeeded', request: modelRequest, response, tokenUsage }, AFTER_PROVIDER);
      logCost(tokenUsage, { provider: base.provider, model: base.model, purpose: label });
      record({ eventType: 'turn_completed', outcome: 'succeeded', response: { latency_ms: Date.now() - startedAt } }, AFTER_PROVIDER);
    },
    stop(partial) {
      close();
      const response = { partial_output: partial ? messageEnvelope(partial) : null, note: 'The caller stopped reading the streamed reply before it finished.' };
      record({ invocationId, eventType: 'model_incomplete', outcome: 'stopped_by_caller', request: modelRequest, response });
      record({ eventType: 'turn_completed', outcome: 'stopped_by_caller', response: { latency_ms: Date.now() - startedAt } });
    },
    fail(error) {
      close();
      const details = serializeError(error);
      record({ invocationId, eventType: 'model_error', outcome: 'failed', request: modelRequest, error: details });
      record({ eventType: 'turn_error', outcome: 'failed', response: { latency_ms: Date.now() - startedAt }, error: details });
      return error;
    },
  };
}

module.exports = {
  createStandaloneAudit,
  writeAiAuditEvent,
};
