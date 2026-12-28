export class ApiError extends Error {
  readonly status: number;
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
  readonly headers: Headers;

  constructor(message: string, init: { status: number; method: string; url: string; body: unknown; headers: Headers }) {
    super(message);
    this.name = 'ApiError';
    this.status = init.status;
    this.method = init.method;
    this.url = init.url;
    this.body = init.body;
    this.headers = init.headers;
  }
}

export class RpcError extends Error {
  readonly code: number | string;
  readonly data: unknown;

  constructor(message: string, code: number | string = -32000, data?: unknown) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }
}

export class GraphQlError extends Error {
  readonly errors: Array<{ message: string; [key: string]: unknown }>;

  constructor(errors: Array<{ message: string; [key: string]: unknown }>) {
    super(errors.map((e) => e.message).join('; ') || 'GraphQL error');
    this.name = 'GraphQlError';
    this.errors = errors;
  }
}

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthError';
  }
}
