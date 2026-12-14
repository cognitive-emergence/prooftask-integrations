// @ts-check
'use strict';
/**
 * ProofTask Agent API requests and webhook signature checks shared by the n8n and Zapier connectors.
 * The two copies (n8n-nodes-prooftask/nodes/shared and zapier/lib) are kept byte-identical by a repository test.
 * No dependencies: Node built-ins only.
 *
 * ProofTask matches and records. These requests prepare and send a saved delivery job, read job, project and
 * event state, and verify signed event notifications. None of them accepts work, decides an outcome or moves money.
 */
const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');

const API_PATH = '/api/agents/v1';
const DEFAULT_BASE_URL = 'https://prooftask.com';
/** Event types a subscription can request (WebhookCreate.eventTypes in the Agent API). */
const EVENT_TYPES = Object.freeze(['acceptance.decided', 'agreement.confirmed', 'automation.handoff_requested', 'automation.resumed', 'changes.requested',
  'check.completed', 'check.failed', 'check.pending_human', 'delivery.submitted', 'record.changed', 'record.evidence_updated', 'record.issued', 'result.state_changed']);
const SIGNATURE_HEADER = 'prooftask-signature';
const TIMESTAMP_HEADER = 'prooftask-timestamp';
const EVENT_ID_HEADER = 'prooftask-event-id';
const DELIVERY_ID_HEADER = 'prooftask-delivery-id';
const SUBSCRIPTION_HEADER = 'prooftask-subscription-id';
/** The documented freshness window for prooftask-timestamp. */
const TOLERANCE_MS = 300000;
/** Subscriptions last at most 30 days; ask for slightly less so clock skew never makes the request invalid. */
const SUBSCRIPTION_DAYS = 29;
const MAX_EVENT_BYTES = 8192;
const NOTE = 'A verified notification shows what ProofTask recorded when it was sent. Read the current job or project before updating your workflow.';

const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const PROJECT_ID = /^delivery_[a-f0-9-]{36}$/;
const JOB_ID = /^job_[a-f0-9]{64}$/;
const SUBSCRIPTION_ID = /^wh_[a-f0-9-]{36}$/;
const WORKFLOW_REFERENCE = /^[a-zA-Z0-9:_-]{1,200}$/;
const DELIVERY_CURSOR = /^whc1_whd_[a-f0-9]{64}$/;

/** @param {string} message */
const invalid = message => new Error(message);
/** @param {unknown} value @param {RegExp} pattern @param {string} label */
function exact(value, pattern, label) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!pattern.test(text)) throw invalid('Enter the exact ' + label + '.');
  return text;
}
/** @param {unknown} value */
const text = value => typeof value === 'string' ? value.trim() : '';

/**
 * A bare origin such as https://prooftask.com. Plain http is accepted only for a loopback host (local testing).
 * @param {unknown} value
 */
function baseUrl(value) {
  const raw = text(value) || DEFAULT_BASE_URL;
  let url;
  try { url = new URL(raw); } catch { throw invalid('The ProofTask base URL is not a URL.'); }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) throw invalid('Use a bare base URL such as https://prooftask.com.');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw invalid('The ProofTask base URL must use https.');
  return url.origin;
}

/** @param {unknown} value */
function jsonValue(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { throw invalid('Materials must be valid JSON.'); }
}

/** @param {unknown} value */
function idList(value) {
  const list = Array.isArray(value) ? value : text(value).split(/[\s,]+/);
  return list.map(item => text(item)).filter(Boolean);
}

/** @param {number} now */
const expiryFrom = now => new Date(now + SUBSCRIPTION_DAYS * 86400000).toISOString();

/**
 * @typedef {{ method: 'GET' | 'POST', path: string, query?: Record<string, string>, body?: Record<string, unknown> }} ApiRequest
 * @typedef {Record<string, any>} Input
 */

/**
 * Builds one Agent API request. Paths are relative to the base URL. Throws before any request when input is incomplete.
 * @param {string} operation
 * @param {Input} input
 * @param {{ now?: number }} [options]
 * @returns {ApiRequest}
 */
function buildRequest(operation, input, options = {}) {
  const now = options.now ?? Date.now();
  switch (operation) {
    case 'agent.get': return { method: 'GET', path: API_PATH + '/me' };
    case 'job.prepare': {
      // The saved-job envelope of POST /jobs. Keep requestId with your own job so a retry prepares the same job.
      const materials = jsonValue(input.materials);
      if (!Array.isArray(materials) || materials.length < 1) throw invalid('Map at least one material item per agreed criterion.');
      return { method: 'POST', path: API_PATH + '/jobs', body: {
        requestId: exact(input.requestId, UUID_V4, 'request ID (a UUID v4 saved with your job)'),
        projectId: exact(input.projectId, PROJECT_ID, 'project ID'),
        workflowReference: exact(input.workflowReference, WORKFLOW_REFERENCE, 'workflow reference (letters, digits, colon, underscore or hyphen)'),
        summary: text(input.summary),
        materials,
      } };
    }
    case 'job.submit':
      if (input.confirmed !== true && input.confirmed !== 'true') throw invalid('Sending a saved job needs an explicit confirmation in this step.');
      return { method: 'POST', path: API_PATH + '/jobs/' + encodeURIComponent(exact(input.jobId, JOB_ID, 'job ID')) + '/submit', body: { confirmed: true } };
    case 'job.get': return { method: 'GET', path: API_PATH + '/jobs/' + encodeURIComponent(exact(input.jobId, JOB_ID, 'job ID')) };
    case 'job.listForProject': return { method: 'GET', path: API_PATH + '/jobs', query: { projectId: exact(input.projectId, PROJECT_ID, 'project ID') } };
    case 'project.get': return { method: 'GET', path: API_PATH + '/projects/' + encodeURIComponent(exact(input.projectId, PROJECT_ID, 'project ID')) };
    case 'event.listDeliveries': {
      const after = text(input.after);
      if (after && !DELIVERY_CURSOR.test(after)) throw invalid('Enter the exact cursor returned as next.');
      return { method: 'GET', path: API_PATH + '/webhooks/' + encodeURIComponent(exact(input.subscriptionId, SUBSCRIPTION_ID, 'subscription ID')) + '/deliveries', ...(after ? { query: { after } } : {}) };
    }
    case 'event.verify':
      return { method: 'POST', path: API_PATH + '/webhooks/' + encodeURIComponent(exact(input.subscriptionId, SUBSCRIPTION_ID, 'subscription ID')) + '/verify',
        body: { rawBody: String(input.rawBody ?? ''), timestamp: String(input.timestamp ?? ''), signature: String(input.signature ?? '') } };
    case 'webhook.list': return { method: 'GET', path: API_PATH + '/webhooks' };
    case 'webhook.create': {
      const projectIds = idList(input.projectIds), eventTypes = idList(input.eventTypes);
      if (!eventTypes.length || eventTypes.some(type => !EVENT_TYPES.includes(type))) throw invalid('Choose one or more ProofTask event types.');
      for (const id of projectIds) exact(id, PROJECT_ID, 'project ID');
      const target = text(input.target);
      if (!/^https:\/\//.test(target)) throw invalid('The webhook URL must use https.');
      return { method: 'POST', path: API_PATH + '/webhooks', body: {
        requestId: input.requestId ? exact(input.requestId, UUID_V4, 'request ID') : randomUUID(), target,
        ...(projectIds.length ? { scope: 'PROJECTS', projectIds } : { scope: 'WORKSPACE', coversFutureProjects: true }),
        eventTypes: [...new Set(eventTypes)], expiresAt: expiryFrom(now), confirmed: true,
      } };
    }
    case 'webhook.renew':
      return { method: 'POST', path: API_PATH + '/webhooks/' + encodeURIComponent(exact(input.subscriptionId, SUBSCRIPTION_ID, 'subscription ID')) + '/renew',
        body: { requestId: input.requestId ? exact(input.requestId, UUID_V4, 'request ID') : randomUUID(), expectedExpiresAt: text(input.expectedExpiresAt), expiresAt: expiryFrom(now), confirmed: true } };
    case 'webhook.revoke':
      return { method: 'POST', path: API_PATH + '/webhooks/' + encodeURIComponent(exact(input.subscriptionId, SUBSCRIPTION_ID, 'subscription ID')) + '/revoke', body: {} };
    default: throw invalid('Unknown ProofTask operation: ' + operation);
  }
}

/**
 * The full URL of a request.
 * @param {string} origin
 * @param {ApiRequest} request
 */
function requestUrl(origin, request) {
  const url = new URL(request.path, baseUrl(origin) + '/');
  for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value);
  return url.toString();
}

/**
 * One readable error for a non-2xx Agent API response (the API answers with { error, message?, nextAction? }).
 * @param {number} status
 * @param {any} body
 */
function apiError(status, body) {
  const code = body && typeof body === 'object' && typeof body.error === 'string' ? body.error : 'HTTP_' + status;
  const detail = body && typeof body === 'object' ? [body.message, body.nextAction && 'Next: ' + body.nextAction].filter(item => typeof item === 'string' && item).join(' ') : '';
  const error = /** @type {Error & { status?: number, code?: string, body?: unknown }} */ (new Error('ProofTask ' + status + ' ' + code + (detail ? ': ' + detail : '')));
  error.status = status; error.code = code; error.body = body;
  return error;
}

/**
 * Case-insensitive header lookup over Node, n8n and Zapier header objects (Zapier prefixes request headers with "Http-").
 * @param {Record<string, unknown> | undefined} headers
 * @param {string} name
 * @returns {string | undefined}
 */
function header(headers, name) {
  const wanted = [name, 'http-' + name, 'http_' + name.replace(/-/g, '_')];
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (!wanted.includes(key.toLowerCase())) continue;
    const single = Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value;
    return typeof single === 'string' ? single : undefined;
  }
  return undefined;
}

/**
 * The signature ProofTask sends: v1= and the lowercase hex HMAC-SHA256 of `timestamp + "." + raw body`, keyed by the subscription secret.
 * @param {string} secret @param {string} timestamp @param {string | Uint8Array} rawBody
 */
function sign(secret, timestamp, rawBody) {
  const body = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : Buffer.from(rawBody);
  return 'v1=' + createHmac('sha256', secret).update(Buffer.concat([Buffer.from(timestamp + '.', 'utf8'), body])).digest('hex');
}

/**
 * The same check as ProofTask's own receiver: a 10-digit Unix-seconds timestamp within five minutes,
 * a v1= signature of 64 lowercase hex characters, compared in constant time over the exact raw bytes.
 * @param {string} secret @param {unknown} timestamp @param {string | Uint8Array} rawBody @param {unknown} signature @param {number} [now]
 */
function signatureValid(secret, timestamp, rawBody, signature, now = Date.now()) {
  if (typeof secret !== 'string' || !secret || typeof timestamp !== 'string' || typeof signature !== 'string') return false;
  if (!/^\d{10}$/.test(timestamp) || Math.abs(now - Number(timestamp) * 1000) > TOLERANCE_MS || !/^v1=[a-f0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signature.slice(3), 'hex'), Buffer.from(sign(secret, timestamp, rawBody).slice(3), 'hex'));
}

/**
 * Checks a received request before anything parses it. Returns the identifiers and parsed body, or the reason to reject it.
 * @param {{ secret: string | undefined, subscriptionId?: string, headers: Record<string, unknown> | undefined, rawBody: string | Uint8Array | undefined, now?: number }} input
 * @returns {{ ok: false, reason: string } | { ok: true, timestamp: string, signature: string, eventId: string | undefined, deliveryId: string | undefined, subscriptionId: string | undefined, isTest: boolean, rawBody: string, body: any }}
 */
function checkSignedRequest(input) {
  if (!input.secret) return { ok: false, reason: 'SUBSCRIPTION_SECRET_MISSING' };
  if (input.rawBody === undefined || input.rawBody === null) return { ok: false, reason: 'RAW_BODY_MISSING' };
  const rawBody = typeof input.rawBody === 'string' ? input.rawBody : Buffer.from(input.rawBody).toString('utf8');
  if (Buffer.byteLength(rawBody) > MAX_EVENT_BYTES) return { ok: false, reason: 'EVENT_TOO_LARGE' };
  const timestamp = header(input.headers, TIMESTAMP_HEADER), signature = header(input.headers, SIGNATURE_HEADER), subscriptionId = header(input.headers, SUBSCRIPTION_HEADER);
  if (!timestamp || !signature) return { ok: false, reason: 'SIGNATURE_HEADERS_MISSING' };
  if (input.subscriptionId && subscriptionId && subscriptionId !== input.subscriptionId) return { ok: false, reason: 'SUBSCRIPTION_MISMATCH' };
  if (!signatureValid(input.secret, timestamp, rawBody, signature, input.now)) return { ok: false, reason: 'SIGNATURE_INVALID' };
  let body;
  try { body = JSON.parse(rawBody); } catch { return { ok: false, reason: 'BODY_INVALID' }; }
  return { ok: true, timestamp, signature, rawBody, body, isTest: body?.type === 'webhook.test',
    eventId: header(input.headers, EVENT_ID_HEADER), deliveryId: header(input.headers, DELIVERY_ID_HEADER), subscriptionId: subscriptionId ?? input.subscriptionId };
}

/**
 * The connector output for a verified event: ProofTask's verify response plus the delivery identifiers.
 * @param {ReturnType<typeof checkSignedRequest> & { ok: true }} checked
 * @param {any} verified the POST /webhooks/{id}/verify response, or null when that call was skipped
 */
function eventOutput(checked, verified) {
  const event = verified?.event ?? checked.body;
  return { id: checked.eventId ?? event?.id, eventId: checked.eventId ?? event?.id ?? null, deliveryId: checked.deliveryId ?? null, subscriptionId: checked.subscriptionId ?? null,
    type: event?.type ?? null, projectId: event?.projectId ?? null, isTest: checked.isTest, signatureVerified: true, confirmedByProofTask: Boolean(verified?.verified),
    event, ...(verified?.currentNextAction ? { currentNextAction: verified.currentNextAction } : {}), note: NOTE };
}

module.exports = { API_PATH, DEFAULT_BASE_URL, EVENT_TYPES, NOTE, SIGNATURE_HEADER, TIMESTAMP_HEADER, EVENT_ID_HEADER, DELIVERY_ID_HEADER, SUBSCRIPTION_HEADER,
  baseUrl, buildRequest, requestUrl, apiError, header, sign, signatureValid, checkSignedRequest, eventOutput };
