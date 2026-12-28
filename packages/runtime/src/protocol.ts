import { ApiError, GraphQlError, RpcError } from './errors.js';
import type { TransportRequest, TransportResponse } from './transport.js';

export interface ProtocolCallSpec {
  protocol: 'rest' | 'jsonrpc' | 'odoo-rpc' | 'graphql' | 'form';
  method: string;
  path: string;
  pathParams?: Record<string, string | number | undefined>;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  body?: unknown;
  rpcMethod?: string;
  odooModel?: string;
  odooMethod?: string;
  graphqlQuery?: string;
  graphqlOperation?: string;
}

export interface ProtocolAdapter {
  encode(call: ProtocolCallSpec): TransportRequest;
  decode<T>(res: TransportResponse, req: TransportRequest): T;
}

export function interpolatePath(template: string, params?: Record<string, string | number | undefined>): string {
  if (!params) return template;
  return template.replace(/\{([^}]+)\}/g, (_match, name: string) => {
    const val = params[name];
    if (val === undefined || val === null) {
      throw new Error(`Missing required path parameter "${name}" for route "${template}".`);
    }
    return encodeURIComponent(String(val));
  });
}

function appendQuery(path: string, query?: Record<string, string | number | boolean | undefined>): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null) params.set(k, String(v));
  }
  const qs = params.toString();
  if (!qs) return path;
  return path.includes('?') ? `${path}&${qs}` : `${path}?${qs}`;
}

function parseResponseBody(res: TransportResponse): unknown {
  if (!res.text) return undefined;
  const mime = res.headers.get('content-type') ?? '';
  if (mime.includes('json') || /^\s*[[{]/.test(res.text)) {
    try {
      return res.json();
    } catch {
      return res.text;
    }
  }
  return res.text;
}

export class RestProtocolAdapter implements ProtocolAdapter {
  encode(call: ProtocolCallSpec): TransportRequest {
    const url = appendQuery(interpolatePath(call.path, call.pathParams), call.query);
    const headers: Record<string, string> = { ...(call.headers ?? {}) };
    let body: string | undefined;
    if (call.body !== undefined && call.method !== 'GET' && call.method !== 'HEAD') {
      headers['content-type'] ??= 'application/json';
      body = typeof call.body === 'string' ? call.body : JSON.stringify(call.body);
    }
    return { method: call.method, url, headers, body };
  }

  decode<T>(res: TransportResponse, req: TransportRequest): T {
    const data = parseResponseBody(res);
    if (res.status < 200 || res.status >= 300) {
      throw new ApiError(`HTTP ${res.status} ${req.method} ${req.url}`, {
        status: res.status,
        method: req.method,
        url: req.url,
        body: data,
        headers: res.headers,
      });
    }
    return data as T;
  }
}

export class FormProtocolAdapter implements ProtocolAdapter {
  encode(call: ProtocolCallSpec): TransportRequest {
    const url = appendQuery(interpolatePath(call.path, call.pathParams), call.query);
    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded',
      ...(call.headers ?? {}),
    };
    const params = new URLSearchParams();
    if (call.body && typeof call.body === 'object' && !Array.isArray(call.body)) {
      for (const [k, v] of Object.entries(call.body as Record<string, unknown>)) {
        if (v !== undefined && v !== null) params.set(k, String(v));
      }
    }
    return { method: call.method, url, headers, body: params.toString() };
  }

  decode<T>(res: TransportResponse, req: TransportRequest): T {
    return new RestProtocolAdapter().decode<T>(res, req);
  }
}

let rpcSeq = 1;

export class JsonRpcProtocolAdapter implements ProtocolAdapter {
  encode(call: ProtocolCallSpec): TransportRequest {
    const url = appendQuery(interpolatePath(call.path, call.pathParams), call.query);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...(call.headers ?? {}),
    };

    let payload: unknown;
    if (call.protocol === 'odoo-rpc') {
      const bodyObj = (call.body && typeof call.body === 'object' ? call.body : {}) as Record<string, unknown>;
      payload = bodyObj.jsonrpc
        ? bodyObj
        : {
            jsonrpc: '2.0',
            method: 'call',
            id: rpcSeq++,
            params: {
              model: call.odooModel,
              method: call.odooMethod,
              args: bodyObj.args ?? [],
              kwargs: bodyObj.kwargs ?? {},
            },
          };
    } else {
      const bodyObj = (call.body && typeof call.body === 'object' ? call.body : {}) as Record<string, unknown>;
      payload = bodyObj.jsonrpc
        ? bodyObj
        : {
            jsonrpc: '2.0',
            method: call.rpcMethod ?? 'call',
            id: rpcSeq++,
            params: bodyObj.params ?? bodyObj,
          };
    }

    return { method: 'POST', url, headers, body: JSON.stringify(payload) };
  }

  decode<T>(res: TransportResponse, req: TransportRequest): T {
    const data = new RestProtocolAdapter().decode<Record<string, unknown>>(res, req);
    if (data && typeof data === 'object' && 'error' in data && data.error) {
      const err = data.error as { code?: number | string; message?: string; data?: unknown };
      throw new RpcError(err.message ?? 'JSON-RPC error', err.code ?? -32000, err.data);
    }
    return (data && typeof data === 'object' && 'result' in data ? data.result : data) as T;
  }
}

export class GraphQlProtocolAdapter implements ProtocolAdapter {
  encode(call: ProtocolCallSpec): TransportRequest {
    const url = appendQuery(interpolatePath(call.path, call.pathParams), call.query);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...(call.headers ?? {}),
    };
    const bodyObj = (call.body && typeof call.body === 'object' ? call.body : {}) as Record<string, unknown>;
    const payload = {
      query: typeof bodyObj.query === 'string' ? bodyObj.query : call.graphqlQuery ?? '',
      operationName: typeof bodyObj.operationName === 'string' ? bodyObj.operationName : call.graphqlOperation,
      variables: bodyObj.variables ?? undefined,
    };
    return { method: 'POST', url, headers, body: JSON.stringify(payload) };
  }

  decode<T>(res: TransportResponse, req: TransportRequest): T {
    const data = new RestProtocolAdapter().decode<Record<string, unknown>>(res, req);
    if (data && typeof data === 'object' && Array.isArray(data.errors) && data.errors.length > 0) {
      throw new GraphQlError(data.errors as Array<{ message: string }>);
    }
    return (data && typeof data === 'object' && 'data' in data ? data.data : data) as T;
  }
}

export const defaultProtocols: Record<ProtocolCallSpec['protocol'], ProtocolAdapter> = {
  rest: new RestProtocolAdapter(),
  form: new FormProtocolAdapter(),
  jsonrpc: new JsonRpcProtocolAdapter(),
  'odoo-rpc': new JsonRpcProtocolAdapter(),
  graphql: new GraphQlProtocolAdapter(),
};
