// @ts-check
'use strict';
const api = require('../shared/prooftask-api.js');
const { proofTaskRequest } = require('../shared/n8n-request.js');
/** @typedef {import('n8n-workflow').INodeType} INodeType */
/** @typedef {import('n8n-workflow').INodeTypeDescription} INodeTypeDescription */
/** @typedef {import('n8n-workflow').IHookFunctions} IHookFunctions */
/** @typedef {import('n8n-workflow').IWebhookFunctions} IWebhookFunctions */
/** @typedef {import('n8n-workflow').IWebhookResponseData} IWebhookResponseData */

const RENEW_BEFORE_MS = 7 * 86400000;

/** @param {IHookFunctions | IWebhookFunctions} context */
function subscriptionInput(context) {
  return { scope: String(context.getNodeParameter('scope', 'workspace')), projectIds: context.getNodeParameter('projectIds', ''), eventTypes: context.getNodeParameter('eventTypes', []) };
}

/**
 * Starts a workflow from signed ProofTask project events. On activation it creates a webhook subscription for this
 * node's production URL and keeps its signing secret in the workflow's static data; on deactivation it revokes it.
 * Each request is checked exactly as ProofTask's own receiver checks it, then confirmed with ProofTask.
 * @implements {INodeType}
 */
class ProofTaskTrigger {
  constructor() {
    /** @type {INodeTypeDescription} */
    this.description = {
      displayName: 'ProofTask Trigger', name: 'proofTaskTrigger', icon: 'file:prooftask.svg', group: ['trigger'], version: 1,
      description: 'Starts the workflow when ProofTask sends a signed project event',
      defaults: { name: 'ProofTask Trigger' }, inputs: [], outputs: ['main'],
      credentials: [{ name: 'proofTaskApi', required: true }],
      webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' }],
      properties: [
        { displayName: 'Scope', name: 'scope', type: 'options', default: 'workspace', options: [
          { name: 'All Projects This Key Can Read', value: 'workspace', description: 'Includes projects created later' },
          { name: 'Selected Projects', value: 'projects' }] },
        { displayName: 'Project IDs', name: 'projectIds', type: 'string', default: '', required: true, displayOptions: { show: { scope: ['projects'] } },
          description: 'Up to 50 project IDs, separated by commas' },
        { displayName: 'Events', name: 'eventTypes', type: 'multiOptions', required: true,
          default: ['delivery.submitted', 'changes.requested', 'acceptance.decided', 'record.issued'],
          options: api.EVENT_TYPES.map(type => ({ name: type, value: type })) },
        { displayName: 'Confirm With ProofTask', name: 'confirmWithProofTask', type: 'boolean', default: true,
          description: 'Whether to also ask ProofTask to confirm each event after the local signature check' },
        { displayName: 'Include Test Requests', name: 'includeTests', type: 'boolean', default: false,
          description: 'Whether a test request sent from ProofTask starts the workflow. Otherwise it is only acknowledged.' },
      ],
    };
    this.webhookMethods = { default: {
      /** @this {IHookFunctions} */
      async checkExists() {
        const data = this.getWorkflowStaticData('node');
        if (typeof data.subscriptionId !== 'string') return false;
        const list = /** @type {any[]} */ (await proofTaskRequest(this, 'webhook.list', {}));
        const found = list.find(s => s.id === data.subscriptionId);
        if (!found || found.state !== 'ACTIVE' || found.target !== this.getNodeWebhookUrl('default') || Date.parse(found.expiresAt) <= Date.now()) {
          delete data.subscriptionId; delete data.secret; delete data.expiresAt; return false;
        }
        if (Date.parse(found.expiresAt) - Date.now() <= RENEW_BEFORE_MS) {
          const renewed = await proofTaskRequest(this, 'webhook.renew', { subscriptionId: found.id, expectedExpiresAt: found.expiresAt });
          data.expiresAt = renewed.subscription.expiresAt;
        }
        return true;
      },
      /** @this {IHookFunctions} */
      async create() {
        const input = subscriptionInput(this);
        const created = await proofTaskRequest(this, 'webhook.create', { target: this.getNodeWebhookUrl('default'), eventTypes: input.eventTypes,
          projectIds: input.scope === 'projects' ? input.projectIds : '' });
        if (!created?.secret || !created.subscription?.id) throw new Error('ProofTask did not return the subscription signing secret.');
        const data = this.getWorkflowStaticData('node');
        data.subscriptionId = created.subscription.id; data.secret = created.secret; data.expiresAt = created.subscription.expiresAt;
        return true;
      },
      /** @this {IHookFunctions} */
      async delete() {
        const data = this.getWorkflowStaticData('node');
        if (typeof data.subscriptionId === 'string') {
          try { await proofTaskRequest(this, 'webhook.revoke', { subscriptionId: data.subscriptionId }); }
          catch (error) { const e = /** @type {{ status?: number, code?: string }} */ (error); if (!(e.status === 404 || /REVOKED|NOT_FOUND/.test(e.code ?? ''))) throw error; }
        }
        delete data.subscriptionId; delete data.secret; delete data.expiresAt;
        return true;
      },
    } };
  }

  /** @this {IWebhookFunctions} @returns {Promise<IWebhookResponseData>} */
  async webhook() {
    const request = this.getRequestObject(), data = this.getWorkflowStaticData('node');
    const reject = (/** @type {number} */ status, /** @type {string} */ error) => { this.getResponseObject().status(status).json({ error }); return { noWebhookResponse: true }; };
    // n8n keeps the exact received bytes in rawBody; the signature covers those bytes, never a re-serialized body.
    const checked = api.checkSignedRequest({ secret: typeof data.secret === 'string' ? data.secret : undefined,
      subscriptionId: typeof data.subscriptionId === 'string' ? data.subscriptionId : undefined, headers: this.getHeaderData(), rawBody: request.rawBody });
    if (!checked.ok) return reject(checked.reason === 'SUBSCRIPTION_SECRET_MISSING' ? 409 : 401, checked.reason);
    if (checked.isTest) {
      if (!this.getNodeParameter('includeTests', false)) return { webhookResponse: { received: true, test: true } };
      return { workflowData: [[{ json: api.eventOutput(checked, null) }]] };
    }
    let verified = null;
    if (this.getNodeParameter('confirmWithProofTask', true)) {
      try { verified = await proofTaskRequest(this, 'event.verify', { subscriptionId: checked.subscriptionId, rawBody: checked.rawBody, timestamp: checked.timestamp, signature: checked.signature }); }
      catch { return reject(401, 'EVENT_NOT_CONFIRMED'); }
    }
    return { workflowData: [[{ json: api.eventOutput(checked, verified) }]] };
  }
}

module.exports = { ProofTaskTrigger };
