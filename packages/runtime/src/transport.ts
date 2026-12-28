export interface TransportRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  redirect?: 'follow' | 'manual';
}

export interface TransportResponse {
  status: number;
  statusText: string;
  headers: Headers;
  text: string;
  url: string;
  json<T = unknown>(): T;
}

export interface TransportAdapter {
  send(req: TransportRequest): Promise<TransportResponse>;
}

export interface FetchTransportOptions {
  baseUrl?: string;
  defaultHeaders?: Record<string, string>;
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
  onRequest?: (req: TransportRequest) => void | Promise<void>;
  onResponse?: (res: TransportResponse, req: TransportRequest) => void | Promise<void>;
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 30_000);
  const dateMs = Date.parse(value);
  if (Number.isFinite(dateMs)) return Math.min(Math.max(0, dateMs - Date.now()), 30_000);
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class FetchTransport implements TransportAdapter {
  readonly baseUrl: string;
  readonly defaultHeaders: Record<string, string>;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly retryDelayMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly onRequest?: FetchTransportOptions['onRequest'];
  private readonly onResponse?: FetchTransportOptions['onResponse'];

  constructor(options: FetchTransportOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
    this.defaultHeaders = { ...(options.defaultHeaders ?? {}) };
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.retryDelayMs = options.retryDelayMs ?? 250;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.onRequest = options.onRequest;
    this.onResponse = options.onResponse;
  }

  resolveUrl(urlOrPath: string): string {
    if (/^https?:\/\//i.test(urlOrPath)) return urlOrPath;
    const prefix = this.baseUrl;
    const suffix = urlOrPath.startsWith('/') ? urlOrPath : `/${urlOrPath}`;
    return `${prefix}${suffix}`;
  }

  async send(req: TransportRequest): Promise<TransportResponse> {
    const finalReq: TransportRequest = {
      method: req.method,
      url: this.resolveUrl(req.url),
      headers: { ...this.defaultHeaders, ...req.headers },
      body: req.body,
      redirect: req.redirect,
    };

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (this.onRequest) await this.onRequest(finalReq);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let raw: Response;
      try {
        raw = await this.fetchImpl(finalReq.url, {
          method: finalReq.method,
          headers: finalReq.headers,
          body: finalReq.body,
          ...(finalReq.redirect ? { redirect: finalReq.redirect } : {}),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      const text = await raw.text();
      const res: TransportResponse = {
        status: raw.status,
        statusText: raw.statusText,
        headers: raw.headers,
        text,
        url: raw.url || finalReq.url,
        json<T = unknown>(): T {
          return JSON.parse(text) as T;
        },
      };

      if (this.onResponse) await this.onResponse(res, finalReq);

      const shouldRetry = (res.status === 429 || res.status === 503) && attempt < this.maxRetries;
      if (!shouldRetry) return res;

      const retryAfter = parseRetryAfter(res.headers.get('retry-after'));
      const delay = retryAfter ?? this.retryDelayMs * Math.pow(2, attempt);
      await sleep(delay);
    }

    throw new Error(`Request failed after ${this.maxRetries + 1} attempts.`);
  }
}
