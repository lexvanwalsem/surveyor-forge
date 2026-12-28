import { noAuth, type AuthAdapter } from './auth.js';
import { defaultProtocols, type ProtocolAdapter, type ProtocolCallSpec } from './protocol.js';
import { FetchTransport, type TransportAdapter, type TransportResponse } from './transport.js';

export interface ServiceClientOptions {
  baseUrl?: string;
  transport?: TransportAdapter;
  auth?: AuthAdapter;
  defaultHeaders?: Record<string, string>;
  protocols?: Partial<Record<ProtocolCallSpec['protocol'], ProtocolAdapter>>;
}

export class ServiceClient {
  readonly transport: TransportAdapter;
  readonly auth: AuthAdapter;
  private readonly protocols: Record<ProtocolCallSpec['protocol'], ProtocolAdapter>;

  constructor(options: ServiceClientOptions = {}) {
    this.transport =
      options.transport ??
      new FetchTransport({
        baseUrl: options.baseUrl,
        defaultHeaders: options.defaultHeaders,
      });
    this.auth = options.auth ?? noAuth();
    this.protocols = {
      ...defaultProtocols,
      ...(options.protocols ?? {}),
    };
  }

  async requestRaw(call: ProtocolCallSpec): Promise<{ response: TransportResponse; requestUrl: string; reqMethod: string; adapter: ProtocolAdapter }> {
    const adapter = this.protocols[call.protocol];
    const req = adapter.encode(call);
    await this.auth.apply(req);

    let res = await this.transport.send(req);
    if (this.auth.onResponse) await this.auth.onResponse(res);

    // Retry once on 401 if the auth adapter can re-authenticate (e.g. token refresh or loginFlowAuth)
    if (res.status === 401 && this.auth.onUnauthorized) {
      const refreshed = await this.auth.onUnauthorized({ req, res });
      if (refreshed) {
        const retryReq = adapter.encode(call);
        await this.auth.apply(retryReq);
        res = await this.transport.send(retryReq);
        if (this.auth.onResponse) await this.auth.onResponse(res);
      }
    }

    return { response: res, requestUrl: req.url, reqMethod: req.method, adapter };
  }

  async request<T = unknown>(call: ProtocolCallSpec): Promise<T> {
    const { response, requestUrl, reqMethod, adapter } = await this.requestRaw(call);
    return adapter.decode<T>(response, { method: reqMethod, url: requestUrl, headers: {} });
  }
}
