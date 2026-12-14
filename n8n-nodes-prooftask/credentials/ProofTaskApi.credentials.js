// @ts-check
'use strict';
/** @typedef {import('n8n-workflow').ICredentialType} ICredentialType */

/** A workspace or project API key created in ProofTask under Agents and automation. @implements {ICredentialType} */
class ProofTaskApi {
  constructor() {
    this.name = 'proofTaskApi';
    this.displayName = 'ProofTask API';
    this.documentationUrl = 'https://prooftask.com/developers#connectors';
    /** @type {ICredentialType['properties']} */
    this.properties = [
      { displayName: 'API Key', name: 'apiKey', type: 'string', typeOptions: { password: true }, default: '', required: true,
        description: 'An API key from Agents and automation in your ProofTask workspace, with only the permissions this workflow needs' },
      { displayName: 'Base URL', name: 'baseUrl', type: 'string', default: 'https://prooftask.com', required: true,
        description: 'The ProofTask origin, without a path' },
    ];
    /** @type {ICredentialType['authenticate']} */
    this.authenticate = { type: 'generic', properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } } };
    /** @type {ICredentialType['test']} */
    this.test = { request: { baseURL: '={{$credentials.baseUrl}}', url: '/api/agents/v1/me' } };
  }
}

module.exports = { ProofTaskApi };
