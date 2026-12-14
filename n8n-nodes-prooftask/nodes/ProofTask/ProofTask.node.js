// @ts-check
'use strict';
const { proofTaskRequest, nodeError } = require('../shared/n8n-request.js');
/** @typedef {import('n8n-workflow').INodeType} INodeType */
/** @typedef {import('n8n-workflow').INodeTypeDescription} INodeTypeDescription */
/** @typedef {import('n8n-workflow').IExecuteFunctions} IExecuteFunctions */
/** @typedef {import('n8n-workflow').INodeExecutionData} INodeExecutionData */
/** @typedef {import('n8n-workflow').INodeProperties} INodeProperties */

/** @param {string} resource @param {string[]} operations */
const shown = (resource, operations) => ({ show: { resource: [resource], operation: operations } });

/** Which Agent API operation each resource/operation pair calls, and which parameters it reads. */
const OPERATIONS = /** @type {Record<string, { call: string, fields: string[] }>} */ ({
  'job:prepare': { call: 'job.prepare', fields: ['projectId', 'requestId', 'workflowReference', 'summary', 'materials'] },
  'job:submit': { call: 'job.submit', fields: ['jobId', 'confirmed'] },
  'job:get': { call: 'job.get', fields: ['jobId'] },
  'job:getMany': { call: 'job.listForProject', fields: ['projectId'] },
  'project:get': { call: 'project.get', fields: ['projectId'] },
  'event:getMany': { call: 'event.listDeliveries', fields: ['subscriptionId', 'after'] },
  'event:verify': { call: 'event.verify', fields: ['subscriptionId', 'rawBody', 'timestamp', 'signature'] },
});

/** @type {INodeProperties[]} */
const properties = [
  { displayName: 'Resource', name: 'resource', type: 'options', noDataExpression: true, default: 'job', options: [
    { name: 'Saved Job', value: 'job' }, { name: 'Project', value: 'project' }, { name: 'Event', value: 'event' }] },
  { displayName: 'Operation', name: 'operation', type: 'options', noDataExpression: true, default: 'prepare', displayOptions: { show: { resource: ['job'] } }, options: [
    { name: 'Prepare', value: 'prepare', action: 'Prepare a saved job', description: 'Save a delivery job for an agreed project without sending it' },
    { name: 'Send', value: 'submit', action: 'Send a saved job', description: 'Send a previously prepared job to the other party, once you confirm' },
    { name: 'Get', value: 'get', action: 'Get a saved job', description: 'Read a saved job and what the other party has recorded for it' },
    { name: 'Get Many', value: 'getMany', action: 'Get the saved jobs of a project', description: 'Read every saved job of one project' }] },
  { displayName: 'Operation', name: 'operation', type: 'options', noDataExpression: true, default: 'get', displayOptions: { show: { resource: ['project'] } }, options: [
    { name: 'Get', value: 'get', action: 'Get a project', description: 'Read the current agreement, state and next action of a project' }] },
  { displayName: 'Operation', name: 'operation', type: 'options', noDataExpression: true, default: 'getMany', displayOptions: { show: { resource: ['event'] } }, options: [
    { name: 'Get Many', value: 'getMany', action: 'Get the events sent to a subscription', description: 'Read the event delivery history of one webhook subscription' },
    { name: 'Verify', value: 'verify', action: 'Verify a received event', description: 'Ask ProofTask to confirm the signature and content of an event received elsewhere' }] },
  { displayName: 'Project ID', name: 'projectId', type: 'string', default: '', required: true, placeholder: 'delivery_…', displayOptions: shown('job', ['prepare', 'getMany']) },
  { displayName: 'Project ID', name: 'projectId', type: 'string', default: '', required: true, placeholder: 'delivery_…', displayOptions: shown('project', ['get']) },
  { displayName: 'Request ID', name: 'requestId', type: 'string', default: '', required: true, displayOptions: shown('job', ['prepare']),
    description: 'A UUID v4 you create once and save with your own job. Retrying with the same ID returns the same saved job.' },
  { displayName: 'Workflow Reference', name: 'workflowReference', type: 'string', default: '', required: true, placeholder: 'crm:job-001', displayOptions: shown('job', ['prepare']),
    description: 'Your own job reference (letters, digits, colon, underscore or hyphen). Status and events carry it back.' },
  { displayName: 'Summary', name: 'summary', type: 'string', typeOptions: { rows: 3 }, default: '', required: true, displayOptions: shown('job', ['prepare']),
    description: 'What was delivered, in 10 to 4000 characters' },
  { displayName: 'Materials (JSON)', name: 'materials', type: 'json', default: '[]', required: true, displayOptions: shown('job', ['prepare']),
    description: 'One item per agreed criterion: criterionId, summary, references and files (name, reference, size, sha256)' },
  { displayName: 'Job ID', name: 'jobId', type: 'string', default: '', required: true, placeholder: 'job_…', displayOptions: shown('job', ['submit', 'get']) },
  { displayName: 'Confirm Sending', name: 'confirmed', type: 'boolean', default: false, required: true, displayOptions: shown('job', ['submit']),
    description: 'Whether to send this saved job now. Leave off until the job has been reviewed; a retry with the same job ID never sends a second delivery.' },
  { displayName: 'Subscription ID', name: 'subscriptionId', type: 'string', default: '', required: true, placeholder: 'wh_…', displayOptions: { show: { resource: ['event'] } } },
  { displayName: 'After Cursor', name: 'after', type: 'string', default: '', displayOptions: shown('event', ['getMany']),
    description: 'The next value of a previous page, to continue from there' },
  { displayName: 'Raw Body', name: 'rawBody', type: 'string', default: '', required: true, displayOptions: shown('event', ['verify']),
    description: 'The request body exactly as received, before any JSON parsing' },
  { displayName: 'Timestamp Header', name: 'timestamp', type: 'string', default: '', required: true, displayOptions: shown('event', ['verify']), description: 'The prooftask-timestamp header' },
  { displayName: 'Signature Header', name: 'signature', type: 'string', default: '', required: true, displayOptions: shown('event', ['verify']), description: 'The prooftask-signature header' },
];

/** Saved delivery jobs, project status and event history through the ProofTask Agent API. @implements {INodeType} */
class ProofTask {
  constructor() {
    /** @type {INodeTypeDescription} */
    this.description = {
      displayName: 'ProofTask', name: 'proofTask', icon: 'file:prooftask.svg', group: ['transform'], version: 1,
      subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
      description: 'Prepare and send saved delivery jobs, and read job, project and event records in ProofTask',
      defaults: { name: 'ProofTask' }, inputs: ['main'], outputs: ['main'],
      credentials: [{ name: 'proofTaskApi', required: true }], properties,
    };
  }

  /** @this {IExecuteFunctions} @returns {Promise<INodeExecutionData[][]>} */
  async execute() {
    const items = this.getInputData(), out = /** @type {INodeExecutionData[]} */ ([]);
    for (let i = 0; i < items.length; i++) {
      try {
        const resource = String(this.getNodeParameter('resource', i)), operation = String(this.getNodeParameter('operation', i));
        const spec = OPERATIONS[resource + ':' + operation];
        if (!spec) throw new Error('Unsupported operation ' + resource + ':' + operation);
        const input = /** @type {Record<string, unknown>} */ ({});
        for (const field of spec.fields) input[field] = this.getNodeParameter(field, i, '');
        const body = await proofTaskRequest(this, spec.call, input);
        // A list becomes one item per entry; event history pages keep their cursor on each entry.
        const rows = Array.isArray(body) ? body : spec.call === 'event.listDeliveries' ? body.rows.map((/** @type {any} */ row) => ({ ...row, next: body.next, checkpoint: body.checkpoint })) : [body];
        for (const row of rows) out.push({ json: row, pairedItem: { item: i } });
      } catch (error) {
        if (this.continueOnFail()) { out.push({ json: { error: error instanceof Error ? error.message : String(error) }, pairedItem: { item: i } }); continue; }
        throw nodeError(this, error, i);
      }
    }
    return [out];
  }
}

module.exports = { ProofTask };
