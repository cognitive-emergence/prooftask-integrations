// One ProofTask address per workflow (default https://prooftask.com). HTTP Request nodes and links are built from it,
// so a sandbox or self-hosted address is set once instead of in every node.
export const DEFAULT_BASE_URL = 'https://prooftask.com';
/** n8n expression body (without ={{ }}) that reads baseUrl from the named settings node, without a trailing slash. */
export const baseUrlExpression = node => "String($('" + node + "').first().json.baseUrl || '').trim().replace(/\\/+$/, '')";
/** Full n8n URL expression: base address plus an API path expression such as "'/api/agents/v1/jobs/' + $json.id". */
export const apiUrl = (node, pathExpression) => '={{ ' + baseUrlExpression(node) + ' + ' + pathExpression + ' }}';
/** Engine tests: point a workflow URL at a local origin, whichever form the URL takes. */
export const pointUrlAt = (url, origin, node) => String(url).replace('https://prooftask.com', origin).replace(baseUrlExpression(node), JSON.stringify(origin));
