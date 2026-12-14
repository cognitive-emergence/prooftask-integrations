// Minimal local stand-in for the parts of the `n8n-workflow` typings these nodes use, so the package type-checks
// offline without installing n8n. It follows the shapes of n8n-workflow 1.x; the real package remains authoritative.
// Only type information lives here: at runtime n8n provides n8n-workflow itself.
export type IDataObject = { [key: string]: unknown };
export type NodeParameterValue = string | number | boolean | undefined | null;

export interface INodePropertyOptions { name: string; value: string | number | boolean; action?: string; description?: string; routing?: IDataObject }
export interface INodeProperties {
  displayName: string; name: string;
  type: 'string' | 'number' | 'boolean' | 'options' | 'multiOptions' | 'json' | 'collection' | 'fixedCollection' | 'notice';
  default: unknown; required?: boolean; description?: string; placeholder?: string; noDataExpression?: boolean;
  options?: INodePropertyOptions[]; typeOptions?: IDataObject;
  displayOptions?: { show?: Record<string, unknown[]>; hide?: Record<string, unknown[]> };
  /** Declarative nodes: how this parameter is sent. */
  routing?: IDataObject;
}
export interface ICredentialType {
  name: string; displayName: string; documentationUrl?: string; properties: INodeProperties[];
  authenticate?: { type: 'generic'; properties: { headers?: Record<string, string>; qs?: Record<string, string> } };
  test?: { request: { baseURL?: string; url: string; method?: 'GET' | 'POST' } };
}
export interface IWebhookDescription { name: 'default'; httpMethod: 'POST' | 'GET'; responseMode: 'onReceived' | 'lastNode' | 'responseNode'; path: string }
export interface INodeTypeDescription {
  displayName: string; name: string; icon?: string; group: string[]; version: number; subtitle?: string; description: string;
  defaults: { name: string }; inputs: string[]; outputs: string[];
  credentials?: Array<{ name: string; required?: boolean }>; webhooks?: IWebhookDescription[]; properties: INodeProperties[];
  /** Declarative nodes: the base of every request the routing describes. */
  requestDefaults?: { baseURL?: string; headers?: Record<string, string> };
  usableAsTool?: boolean;
}
export interface INodeExecutionData { json: IDataObject; pairedItem?: { item: number } }
export interface IWebhookResponseData { workflowData?: INodeExecutionData[][]; webhookResponse?: unknown; noWebhookResponse?: boolean }
export interface IHttpRequestOptions {
  method: 'GET' | 'POST'; url: string; headers?: Record<string, string>; body?: unknown; json?: boolean;
  returnFullResponse?: boolean; ignoreHttpStatusErrors?: boolean;
}
export interface IN8nHttpFullResponse { statusCode: number; body: any; headers: IDataObject }
interface RequestHelpers {
  httpRequestWithAuthentication(this: unknown, credentialsType: string, options: IHttpRequestOptions): Promise<any>;
}
interface BaseFunctions {
  getNode(): { name: string; type: string };
  getCredentials(type: string): Promise<IDataObject>;
  getWorkflowStaticData(type: 'node' | 'global'): IDataObject;
  helpers: RequestHelpers;
}
export interface IExecuteFunctions extends BaseFunctions {
  getInputData(): INodeExecutionData[];
  getNodeParameter(name: string, itemIndex: number, fallback?: unknown): unknown;
  continueOnFail(): boolean;
}
export interface IHookFunctions extends BaseFunctions {
  getNodeParameter(name: string, fallback?: unknown): unknown;
  getNodeWebhookUrl(name: 'default'): string | undefined;
}
export interface IWebhookFunctions extends BaseFunctions {
  getNodeParameter(name: string, fallback?: unknown): unknown;
  getHeaderData(): IDataObject;
  getRequestObject(): { rawBody?: Buffer; body?: unknown; headers: IDataObject };
  getResponseObject(): { status(code: number): { json(body: unknown): void } };
}
export interface INodeType {
  description: INodeTypeDescription;
  execute?(this: IExecuteFunctions): Promise<INodeExecutionData[][]>;
  webhook?(this: IWebhookFunctions): Promise<IWebhookResponseData>;
  webhookMethods?: { default: { checkExists(this: IHookFunctions): Promise<boolean>; create(this: IHookFunctions): Promise<boolean>; delete(this: IHookFunctions): Promise<boolean> } };
}
export declare class NodeOperationError extends Error {
  constructor(node: unknown, error: string | Error, options?: { itemIndex?: number; description?: string });
}
