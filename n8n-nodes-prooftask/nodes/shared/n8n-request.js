// @ts-check
'use strict';
const api = require('./prooftask-api.js');

/** n8n's own error type when the node runs inside n8n; a plain Error elsewhere (the package has no runtime dependencies). */
/** @type {any} */
let NodeOperationError;
try { ({ NodeOperationError } = require('n8n-workflow')); } catch { NodeOperationError = undefined; }

/**
 * @param {{ getNode(): unknown }} context
 * @param {unknown} error
 * @param {number} [itemIndex]
 */
function nodeError(context, error, itemIndex) {
  const message = error instanceof Error ? error.message : String(error);
  return NodeOperationError ? new NodeOperationError(context.getNode(), message, itemIndex === undefined ? {} : { itemIndex }) : new Error(message);
}

/**
 * Sends one Agent API request with the ProofTask API credential and returns the parsed JSON body.
 * Non-2xx answers become one error naming ProofTask's error code and next action.
 * @param {any} context an n8n execute, hook or webhook function context
 * @param {string} operation
 * @param {Record<string, any>} input
 */
async function proofTaskRequest(context, operation, input) {
  const credentials = await context.getCredentials('proofTaskApi');
  const request = api.buildRequest(operation, input);
  const response = await context.helpers.httpRequestWithAuthentication.call(context, 'proofTaskApi', {
    method: request.method, url: api.requestUrl(String(credentials.baseUrl ?? ''), request), headers: { accept: 'application/json' },
    ...(request.body ? { body: request.body } : {}), json: true, returnFullResponse: true, ignoreHttpStatusErrors: true,
  });
  const status = Number(response.statusCode);
  if (!(status >= 200 && status < 300)) throw api.apiError(status, response.body);
  return response.body;
}

module.exports = { proofTaskRequest, nodeError };
