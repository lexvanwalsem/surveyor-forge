import {
  renderAuthMarkdown,
  renderBlueprintMarkdown,
  toPascalCase,
  toScreamingSnake,
  toWords,
  type Blueprint,
  type EndpointSpec,
  type GeneratedFile,
  type GeneratorTarget,
  type SchemaNode,
} from '@surveyor-forge/core';

const PY_RESERVED = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del',
  'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in',
  'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while',
  'with', 'yield', 'None', 'True', 'False', 'type', 'id', 'list', 'dict', 'str', 'int',
]);

function toSnake(input: string): string {
  const s = toWords(input).join('_') || 'item';
  return /^[0-9]/.test(s) ? `n_${s}` : s;
}

function pyName(input: string): string {
  const s = toSnake(input);
  return PY_RESERVED.has(s) ? `${s}_` : s;
}

function pyType(node: SchemaNode | undefined): string {
  if (!node) return 'Any';
  const mapped = node.types.map((t) => {
    if (t === 'string') return 'str';
    if (t === 'number') return 'float';
    if (t === 'boolean') return 'bool';
    if (t === 'null') return 'None';
    if (t === 'array') return `list[${node.items ? pyType(node.items) : 'Any'}]`;
    if (t === 'object') return 'dict[str, Any]';
    return 'Any';
  });
  if (node.nullable && !mapped.includes('None')) mapped.push('None');
  const unique = [...new Set(mapped)];
  return unique.length > 0 ? unique.join(' | ') : 'Any';
}

function pyScalarType(t: 'string' | 'number' | 'boolean'): string {
  if (t === 'number') return 'int | float';
  if (t === 'boolean') return 'bool';
  return 'str';
}

function generateRuntimePy(): string {
  return `"""Self-contained runtime for Surveyor Forge generated Python SDKs (requires httpx)."""
from __future__ import annotations

import base64
import hashlib
import hmac
import html
import json
import re
import struct
import time
from typing import Any, Callable, Iterator
from urllib.parse import quote

import httpx


def generate_totp(secret: str, period: int = 30, digits: int = 6, timestamp: float | None = None) -> str:
    """Zero-dependency RFC 6238 TOTP code generator using Python stdlib."""
    normalized = re.sub(r"[\\s\\-=]+", "", secret).upper()
    if not normalized:
        raise AuthError("TOTP secret must not be empty.")
    padding = "=" * ((8 - len(normalized) % 8) % 8)
    key = base64.b32decode(normalized + padding, casefold=True)
    counter = int((time.time() if timestamp is None else timestamp) // period)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(code % (10 ** digits)).zfill(digits)


def extract_html_input(markup: str, name: str) -> str | None:
    name_re = re.compile(rf'\\bname\\s*=\\s*(?:"{re.escape(name)}"|\\'{re.escape(name)}\\'|{re.escape(name)}(?=[\\s>/]))', re.I)
    val_re = re.compile(r'\\bvalue\\s*=\\s*(?:"([^"]*)"|\\'([^\\']*)\\'|([^\\s>/]+))', re.I)
    for tag in re.findall(r"<input\\b[^>]*>", markup, re.I):
        if name_re.search(tag):
            match = val_re.search(tag)
            if match:
                return html.unescape(match.group(1) or match.group(2) or match.group(3) or "")
    return None


def extract_html_meta(markup: str, name: str) -> str | None:
    name_re = re.compile(rf'\\b(?:name|property)\\s*=\\s*(?:"{re.escape(name)}"|\\'{re.escape(name)}\\'|{re.escape(name)}(?=[\\s>/]))', re.I)
    content_re = re.compile(r'\\bcontent\\s*=\\s*(?:"([^"]*)"|\\'([^\\']*)\\'|([^\\s>/]+))', re.I)
    for tag in re.findall(r"<meta\\b[^>]*>", markup, re.I):
        if name_re.search(tag):
            match = content_re.search(tag)
            if match:
                return html.unescape(match.group(1) or match.group(2) or match.group(3) or "")
    return None


class ApiError(Exception):
    def __init__(self, message: str, status: int, url: str, body: Any = None) -> None:
        super().__init__(message)
        self.status = status
        self.url = url
        self.body = body


class RpcError(Exception):
    def __init__(self, message: str, code: int | str = -32000, data: Any = None) -> None:
        super().__init__(message)
        self.code = code
        self.data = data


class GraphQlError(Exception):
    def __init__(self, errors: list[dict[str, Any]]) -> None:
        super().__init__("; ".join(str(e.get("message", "GraphQL error")) for e in errors))
        self.errors = errors


class AuthError(Exception):
    pass


def read_json_path(value: Any, path: str) -> Any:
    if not path or path == "$":
        return value
    parts = [p for p in re.sub(r"^\\$\\.?", "", path).split(".") if p]
    cur = value
    for part in parts:
        if cur is None:
            return None
        match = re.match(r"^([^\\[\\]]+)\\[(\\d+)\\]$", part)
        if match:
            key, idx = match.group(1), int(match.group(2))
            arr = cur.get(key) if isinstance(cur, dict) else None
            cur = arr[idx] if isinstance(arr, list) and idx < len(arr) else None
        elif re.match(r"^\\[\\d+\\]$", part):
            idx = int(part[1:-1])
            cur = cur[idx] if isinstance(cur, list) and idx < len(cur) else None
        elif isinstance(cur, dict):
            cur = cur.get(part)
        else:
            return None
    return cur


def write_json_path(target: dict[str, Any], path: str, value: Any) -> None:
    parts = [p for p in re.sub(r"^\\$\\.?", "", path).split(".") if p]
    if not parts:
        return
    cur: dict[str, Any] = target
    for key in parts[:-1]:
        if not isinstance(cur.get(key), dict):
            cur[key] = {}
        cur = cur[key]
    cur[parts[-1]] = value


def interpolate_path(template: str, params: dict[str, Any] | None = None) -> str:
    if not params:
        return template

    def _replace(match: re.Match[str]) -> str:
        name = match.group(1)
        if name not in params or params[name] is None:
            raise ValueError(f'Missing required path parameter "{name}" for "{template}"')
        return quote(str(params[name]), safe="")

    return re.sub(r"\\{([^}]+)\\}", _replace, template)


class AuthAdapter:
    def apply(self, headers: dict[str, str], query: dict[str, Any]) -> None:
        pass

    def on_response(self, response: httpx.Response) -> None:
        pass

    def on_unauthorized(self) -> bool:
        return False


class NoAuth(AuthAdapter):
    pass


class BearerAuth(AuthAdapter):
    def __init__(self, token: str | Callable[[], str]) -> None:
        self._token = token

    def apply(self, headers: dict[str, str], query: dict[str, Any]) -> None:
        token = self._token() if callable(self._token) else self._token
        if token:
            headers["authorization"] = f"Bearer {token}"


class ApiKeyAuth(AuthAdapter):
    def __init__(self, name: str, value: str, location: str = "header", prefix: str = "") -> None:
        self._name = name
        self._value = value
        self._location = location
        self._prefix = prefix

    def apply(self, headers: dict[str, str], query: dict[str, Any]) -> None:
        if not self._value:
            return
        formatted = f"{self._prefix}{self._value}"
        if self._location == "query":
            query[self._name] = formatted
        else:
            headers[self._name.lower()] = formatted


class CookieSessionAuth(AuthAdapter):
    def __init__(
        self,
        cookies: dict[str, str] | str | None = None,
        csrf_cookie: str | None = None,
        csrf_header: str | None = None,
    ) -> None:
        self.cookies: dict[str, str] = {}
        if isinstance(cookies, str):
            for part in cookies.split(";"):
                if "=" in part:
                    k, v = part.strip().split("=", 1)
                    self.cookies[k.strip()] = v.strip()
        elif isinstance(cookies, dict):
            self.cookies.update(cookies)
        self.csrf_cookie = csrf_cookie
        self.csrf_header = csrf_header

    def apply(self, headers: dict[str, str], query: dict[str, Any]) -> None:
        if self.cookies:
            headers["cookie"] = "; ".join(f"{k}={v}" for k, v in self.cookies.items())
        if self.csrf_cookie and self.csrf_header and self.csrf_cookie in self.cookies:
            headers[self.csrf_header.lower()] = self.cookies[self.csrf_cookie]

    def on_response(self, response: httpx.Response) -> None:
        for k, v in response.cookies.items():
            self.cookies[k] = v


class LoginFlowAuth(AuthAdapter):
    def __init__(
        self,
        recipe: dict[str, Any],
        credentials: dict[str, str | None],
        http: httpx.Client,
        base_url: str,
        otp_provider: Callable[[], str] | None = None,
        totp_secret: str | None = None,
    ) -> None:
        self._recipe = recipe
        self._credentials = credentials
        self._http = http
        self._base_url = base_url.rstrip("/")
        self._otp_provider = otp_provider
        self._totp_secret = totp_secret
        self._bearer: str | None = None
        self._refresh: str | None = None
        self._csrf: str | None = None
        self._cookies: dict[str, str] = {}
        self._form_fields: dict[str, str] = {}
        self._authenticated = False

    def _resolve_totp_secret(self) -> str | None:
        secret = self._totp_secret or self._credentials.get("totpSecret")
        return secret.strip() if secret and secret.strip() else None

    def _run_step(self, step: dict[str, Any]) -> None:
        body: dict[str, Any] = dict(step.get("staticBody") or {})
        if step["method"] not in ("GET", "HEAD"):
            for fk, fv in self._form_fields.items():
                body.setdefault(fk, fv)
        headers: dict[str, str] = {}
        query: dict[str, Any] = {}
        if self._bearer and step.get("role") not in ("login", "csrf"):
            headers["authorization"] = f"Bearer {self._bearer}"
        if self._cookies:
            headers["cookie"] = "; ".join(f"{k}={v}" for k, v in self._cookies.items())
        for binding in step.get("inputBindings", []):
            name = binding["inputName"]
            value = self._credentials.get(name)
            if not value and name == "otpCode":
                if self._otp_provider:
                    value = self._otp_provider()
                else:
                    secret = self._resolve_totp_secret()
                    if secret:
                        value = generate_totp(secret)
            if not value:
                raise AuthError(f'Missing required auth input "{name}" for step "{step.get("name")}"')
            target, loc = binding["target"], binding["location"]
            if target == "body":
                if "x-www-form-urlencoded" in (step.get("contentType") or ""):
                    body[re.sub(r"^\\$\\.?", "", loc)] = value
                else:
                    write_json_path(body, loc, value)
            elif target == "header":
                headers[loc.lower()] = value
            elif target == "query":
                query[loc] = value

        url = f"{self._base_url}{step['path']}"
        is_manual_redirect = step.get("redirect") == "manual"
        content_type = step.get("contentType") or "application/json"
        req_kwargs: dict[str, Any] = {"headers": headers, "params": query, "follow_redirects": not is_manual_redirect}
        if step["method"] not in ("GET", "HEAD"):
            if "x-www-form-urlencoded" in content_type:
                req_kwargs["data"] = {k: str(v) for k, v in body.items()}
            else:
                req_kwargs["json"] = body
        res = self._http.request(step["method"], url, **req_kwargs)
        max_ok = 400 if is_manual_redirect else 300
        if res.status_code < 200 or res.status_code >= max_ok:
            raise AuthError(f'Auth step "{step.get("name")}" failed with HTTP {res.status_code}')
        for k, v in res.cookies.items():
            self._cookies[k] = v
        parsed: Any = {}
        try:
            if res.text:
                parsed = res.json()
        except Exception:
            parsed = {}
        for ext in step.get("extractors", []):
            src, frm, tgt = ext["source"], ext["from"], ext["target"]
            val = None
            if src == "json-path":
                val = read_json_path(parsed, frm)
            elif src == "set-cookie":
                val = self._cookies.get(frm)
            elif src == "header":
                val = res.headers.get(frm)
            elif src == "html-input":
                val = extract_html_input(res.text, frm)
            elif src == "html-meta":
                val = extract_html_meta(res.text, frm)
            if not val:
                continue
            if tgt == "bearer-token":
                self._bearer = str(val)
            elif tgt == "refresh-token":
                self._refresh = str(val)
            elif tgt == "form-field":
                self._form_fields[ext.get("targetName") or frm] = str(val)
            elif tgt == "csrf-header":
                self._csrf = str(val)
        csrf_cookie = self._recipe.get("csrfCookie")
        if csrf_cookie and csrf_cookie in self._cookies:
            self._csrf = self._cookies[csrf_cookie]

    def _authenticate(self) -> None:
        steps = [s for s in self._recipe.get("steps", []) if s.get("role") in ("csrf", "login", "otp", "token-page")]
        if not steps:
            raise AuthError("Auth recipe contains no executable auth steps.")
        self._form_fields.clear()
        for step in steps:
            self._run_step(step)
        self._authenticated = True

    def apply(self, headers: dict[str, str], query: dict[str, Any]) -> None:
        if not self._authenticated:
            self._authenticate()
        if self._bearer:
            headers["authorization"] = f"Bearer {self._bearer}"
        if self._cookies:
            headers["cookie"] = "; ".join(f"{k}={v}" for k, v in self._cookies.items())
        csrf_header = self._recipe.get("csrfHeader")
        if csrf_header and self._csrf:
            headers[csrf_header.lower()] = self._csrf

    def on_response(self, response: httpx.Response) -> None:
        for k, v in response.cookies.items():
            self._cookies[k] = v

    def on_unauthorized(self) -> bool:
        has_otp = any(s.get("role") == "otp" for s in self._recipe.get("steps", []))
        if has_otp and not self._otp_provider and not self._resolve_totp_secret():
            return False
        self._bearer = None
        self._authenticate()
        return True


class ServiceClient:
    def __init__(
        self,
        base_url: str,
        auth: AuthAdapter | None = None,
        default_headers: dict[str, str] | None = None,
        timeout: float = 30.0,
        max_retries: int = 2,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.default_headers = dict(default_headers or {})
        self.http = httpx.Client(timeout=timeout)
        self.auth = auth or NoAuth()
        self.max_retries = max_retries
        self._rpc_seq = 1

    def close(self) -> None:
        self.http.close()

    def request_raw(
        self,
        *,
        protocol: str,
        method: str,
        path: str,
        path_params: dict[str, Any] | None = None,
        query: dict[str, Any] | None = None,
        body: Any = None,
        headers: dict[str, str] | None = None,
        rpc_method: str | None = None,
        odoo_model: str | None = None,
        odoo_method: str | None = None,
        graphql_query: str | None = None,
        graphql_operation: str | None = None,
    ) -> httpx.Response:
        rel_url = path if path.startswith("http") else f"{self.base_url}{interpolate_path(path, path_params)}"
        merged_headers = {**self.default_headers, **(headers or {})}
        merged_query = {k: v for k, v in (query or {}).items() if v is not None}
        payload: Any = body

        if protocol == "odoo-rpc":
            method = "POST"
            body_dict = body if isinstance(body, dict) else {}
            payload = body_dict if "jsonrpc" in body_dict else {
                "jsonrpc": "2.0",
                "method": "call",
                "id": self._rpc_seq,
                "params": {
                    "model": odoo_model,
                    "method": odoo_method,
                    "args": body_dict.get("args", []),
                    "kwargs": body_dict.get("kwargs", {}),
                },
            }
            self._rpc_seq += 1
        elif protocol == "jsonrpc":
            method = "POST"
            body_dict = body if isinstance(body, dict) else {}
            payload = body_dict if "jsonrpc" in body_dict else {
                "jsonrpc": "2.0",
                "method": rpc_method or "call",
                "id": self._rpc_seq,
                "params": body_dict.get("params", body_dict),
            }
            self._rpc_seq += 1
        elif protocol == "graphql":
            method = "POST"
            body_dict = body if isinstance(body, dict) else {}
            payload = {
                "query": body_dict.get("query", graphql_query or ""),
                "operationName": body_dict.get("operationName", graphql_operation),
                "variables": body_dict.get("variables"),
            }

        self.auth.apply(merged_headers, merged_query)
        res = self._send(method, rel_url, merged_headers, merged_query, payload, protocol)
        self.auth.on_response(res)
        if res.status_code == 401 and self.auth.on_unauthorized():
            retry_headers = {**self.default_headers, **(headers or {})}
            retry_query = {k: v for k, v in (query or {}).items() if v is not None}
            self.auth.apply(retry_headers, retry_query)
            res = self._send(method, rel_url, retry_headers, retry_query, payload, protocol)
            self.auth.on_response(res)
        return res

    def _send(
        self,
        method: str,
        url: str,
        headers: dict[str, str],
        query: dict[str, Any],
        payload: Any,
        protocol: str,
    ) -> httpx.Response:
        kwargs: dict[str, Any] = {"headers": headers, "params": query}
        if payload is not None and method not in ("GET", "HEAD"):
            if protocol == "form" and isinstance(payload, dict):
                kwargs["data"] = payload
            else:
                kwargs["json"] = payload
        for attempt in range(self.max_retries + 1):
            res = self.http.request(method, url, **kwargs)
            if res.status_code not in (429, 503) or attempt >= self.max_retries:
                return res
            retry_after = res.headers.get("retry-after")
            delay = float(retry_after) if retry_after and retry_after.isdigit() else 0.25 * (2 ** attempt)
            time.sleep(min(delay, 30.0))
        raise RuntimeError("Request retries exhausted.")

    def request(self, **kwargs: Any) -> Any:
        protocol = kwargs.get("protocol", "rest")
        res = self.request_raw(**kwargs)
        data = res.json() if res.text and "json" in res.headers.get("content-type", "") else res.text
        if res.status_code < 200 or res.status_code >= 300:
            raise ApiError(f"HTTP {res.status_code} {kwargs.get('method')} {res.url}", res.status_code, str(res.url), data)
        if protocol in ("jsonrpc", "odoo-rpc") and isinstance(data, dict):
            if data.get("error"):
                err = data["error"]
                raise RpcError(str(err.get("message", "RPC error")), err.get("code", -32000), err.get("data"))
            return data.get("result", data)
        if protocol == "graphql" and isinstance(data, dict):
            if data.get("errors"):
                raise GraphQlError(data["errors"])
            return data.get("data", data)
        return data


def paginate(
    fetch_page: Callable[[dict[str, Any], str | None], tuple[Any, httpx.Headers]],
    config: dict[str, Any],
) -> Iterator[Any]:
    strategy = config["strategy"]
    items_path = config.get("itemsPath", "$")
    page_size = int(config.get("pageSize", 50))
    max_pages = int(config.get("maxPages", 100))
    page = 1
    offset = 0
    cursor: str | None = None
    next_url: str | None = None
    yielded = 0

    for _ in range(max_pages):
        query: dict[str, Any] = {}
        if strategy == "page":
            if config.get("pageParam"):
                query[config["pageParam"]] = page
            if config.get("pageSizeParam"):
                query[config["pageSizeParam"]] = page_size
        elif strategy == "offset":
            if config.get("offsetParam"):
                query[config["offsetParam"]] = offset
            if config.get("limitParam"):
                query[config["limitParam"]] = page_size
        elif strategy == "cursor":
            if config.get("cursorParam") and cursor:
                query[config["cursorParam"]] = cursor
            if config.get("pageSizeParam"):
                query[config["pageSizeParam"]] = page_size

        data, headers = fetch_page(query, next_url)
        items = read_json_path(data, items_path)
        if not isinstance(items, list) or not items:
            return
        for item in items:
            yield item
            yielded += 1

        total_header = headers.get(config["totalHeader"]) if config.get("totalHeader") else None
        total_body = read_json_path(data, config["totalPath"]) if config.get("totalPath") else None
        total = int(total_header) if total_header and total_header.isdigit() else (total_body if isinstance(total_body, int) else None)
        if total is not None and yielded >= total:
            return

        if strategy == "page":
            if total is None and len(items) < page_size:
                return
            page += 1
        elif strategy == "offset":
            offset += len(items)
            if total is None and len(items) < page_size:
                return
        elif strategy == "cursor":
            nxt = read_json_path(data, config["nextCursorPath"]) if config.get("nextCursorPath") else None
            if not isinstance(nxt, str) or not nxt:
                return
            cursor = nxt
        elif strategy == "link":
            link = headers.get("link", "")
            match = re.search(r'<([^>]+)>\\s*;\\s*rel="?next"?', link, re.I)
            if not match:
                return
            next_url = match.group(1)
`;
}

function generateTypesPy(blueprint: Blueprint): string {
  const className = toPascalCase(blueprint.serviceName);
  const lines = [
    `"""Generated type definitions for ${blueprint.serviceName}."""`,
    'from __future__ import annotations',
    '',
    'from typing import Any, TypedDict',
    '',
    `class ${className}AuthCredentials(TypedDict, total=False):`,
  ];
  if (blueprint.auth.requiredInputs.length === 0) {
    lines.push('    pass');
  } else {
    for (const inp of blueprint.auth.requiredInputs) {
      lines.push(`    ${pyName(inp.name)}: str  # env: ${inp.envVar}`);
    }
  }
  lines.push('');

  for (const ep of blueprint.endpoints) {
    const prefix = `${toPascalCase(ep.resource)}${toPascalCase(ep.action)}`;
    lines.push(`${prefix}Response = ${pyType(ep.responseSchema)}`);
    if (ep.requestSchema) {
      lines.push(`${prefix}Body = ${pyType(ep.requestSchema)}`);
    }
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

function generateClientPy(blueprint: Blueprint): string {
  const className = toPascalCase(blueprint.serviceName);
  const snakeName = toSnake(blueprint.serviceName);
  const envPrefix = toScreamingSnake(blueprint.serviceName);
  const primaryHost = blueprint.hosts.find((h) => h.host === blueprint.auth.primaryHost) ?? blueprint.hosts[0];
  const primaryBaseUrl = primaryHost?.baseUrl ?? 'https://localhost';
  const primaryAuth = blueprint.auth.hosts.find((h) => h.host === blueprint.auth.primaryHost) ?? blueprint.auth.hosts[0];
  const constantHeaders = primaryHost?.constantHeaders ?? {};

  const recipeJson = JSON.stringify(
    primaryAuth
      ? {
          strategy: primaryAuth.strategy,
          csrfCookie: primaryAuth.csrfCookie ?? null,
          csrfHeader: primaryAuth.csrfHeader ?? null,
          steps: primaryAuth.steps.map((s) => ({
            name: s.name,
            role: s.role,
            method: s.method,
            path: s.path,
            contentType: s.contentType,
            ...(s.redirect ? { redirect: s.redirect } : {}),
            inputBindings: s.inputBindings,
            staticBody: s.staticBody ?? null,
            extractors: s.extractors,
          })),
        }
      : { strategy: 'none', steps: [] },
    null,
    4,
  ).replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None');

  const lines: string[] = [
    `"""Generated Python SDK client for ${blueprint.serviceName}."""`,
    'from __future__ import annotations',
    '',
    'import os',
    'from typing import Any, Callable, Iterator, Mapping',
    '',
    'from .runtime import (',
    '    ApiKeyAuth,',
    '    AuthAdapter,',
    '    BearerAuth,',
    '    CookieSessionAuth,',
    '    LoginFlowAuth,',
    '    NoAuth,',
    '    ServiceClient,',
    '    paginate,',
    '    read_json_path,',
    ')',
    '',
    `DEFAULT_BASE_URL = ${JSON.stringify(primaryBaseUrl)}`,
    `DEFAULT_HEADERS: dict[str, str] = ${JSON.stringify(constantHeaders)}`,
    `AUTH_RECIPE: dict[str, Any] = ${recipeJson}`,
    '',
  ];

  // Group endpoints by resource
  const byResource = new Map<string, EndpointSpec[]>();
  for (const ep of blueprint.endpoints) {
    const res = toSnake(ep.resource);
    const list = byResource.get(res) ?? [];
    list.push(ep);
    byResource.set(res, list);
  }

  for (const [resName, eps] of byResource) {
    const resClass = `${toPascalCase(resName)}Resource`;
    lines.push(`class ${resClass}:`);
    lines.push('    def __init__(self, service: ServiceClient) -> None:');
    lines.push('        self._service = service');
    lines.push('');

    for (const ep of eps) {
      const fn = pyName(ep.action);
      const args: string[] = ['self'];
      for (const p of ep.pathParams) {
        args.push(`${pyName(p.name)}: ${pyScalarType(p.type)}`);
      }
      if (ep.queryParams.length > 0) args.push('query: dict[str, Any] | None = None');
      if (ep.requestSchema) args.push('body: Any = None');
      args.push('headers: dict[str, str] | None = None');

      lines.push(`    def ${fn}(${args.join(', ')}) -> Any:`);
      lines.push(`        """${ep.description} [${ep.trace.level} ${Math.round(ep.trace.confidence * 100)}%]"""`);
      lines.push('        return self._service.request(');
      lines.push(`            protocol=${JSON.stringify(ep.protocol)},`);
      lines.push(`            method=${JSON.stringify(ep.method)},`);
      lines.push(`            path=${JSON.stringify(ep.path)},`);
      if (ep.pathParams.length > 0) {
        const pp = ep.pathParams.map((p) => `${JSON.stringify(p.name)}: ${pyName(p.name)}`).join(', ');
        lines.push(`            path_params={${pp}},`);
      }
      if (ep.queryParams.length > 0) lines.push('            query=query,');
      if (ep.requestSchema) lines.push('            body=body,');
      lines.push('            headers=headers,');
      if (ep.rpc) lines.push(`            rpc_method=${JSON.stringify(ep.rpc)},`);
      if (ep.odooModel) lines.push(`            odoo_model=${JSON.stringify(ep.odooModel)},`);
      if (ep.odooMethod) lines.push(`            odoo_method=${JSON.stringify(ep.odooMethod)},`);
      if (ep.graphqlQuery) lines.push(`            graphql_query=${JSON.stringify(ep.graphqlQuery)},`);
      if (ep.graphqlOperation) lines.push(`            graphql_operation=${JSON.stringify(ep.graphqlOperation)},`);
      lines.push('        )');
      lines.push('');

      if (ep.pagination) {
        const pagJson = JSON.stringify({
          strategy: ep.pagination.strategy,
          pageParam: ep.pagination.pageParam ?? null,
          pageSizeParam: ep.pagination.pageSizeParam ?? null,
          offsetParam: ep.pagination.offsetParam ?? null,
          limitParam: ep.pagination.limitParam ?? null,
          cursorParam: ep.pagination.cursorParam ?? null,
          nextCursorPath: ep.pagination.nextCursorPath ?? null,
          totalHeader: ep.pagination.totalHeader ?? null,
          totalPath: ep.pagination.totalPath ?? null,
          itemsPath: ep.pagination.itemsPath,
        }).replace(/\bnull\b/g, 'None');
        const allArgs = [...args, 'page_size: int = 50', 'max_pages: int = 100'];
        lines.push(`    def ${fn}_all(${allArgs.join(', ')}) -> Iterator[Any]:`);
        lines.push(`        """Auto-paginate ${ep.method} ${ep.path} using ${ep.pagination.strategy} pagination."""`);
        lines.push(`        cfg = {**${pagJson}, "pageSize": page_size, "maxPages": max_pages}`);
        lines.push('        def _fetch(page_query: dict[str, Any], next_url: str | None) -> tuple[Any, Any]:');
        lines.push(ep.queryParams.length > 0 ? '            merged_q = {**(query or {}), **page_query}' : '            merged_q = dict(page_query)');
        lines.push('            res = self._service.request_raw(');
        lines.push(`                protocol=${JSON.stringify(ep.protocol)},`);
        lines.push(`                method=${JSON.stringify(ep.method)},`);
        lines.push(`                path=next_url or ${JSON.stringify(ep.path)},`);
        if (ep.pathParams.length > 0) {
          const pp = ep.pathParams.map((p) => `${JSON.stringify(p.name)}: ${pyName(p.name)}`).join(', ');
          lines.push(`                path_params={${pp}},`);
        }
        lines.push('                query=merged_q,');
        lines.push('                headers=headers,');
        lines.push('            )');
        lines.push('            return res.json(), res.headers');
        lines.push('        return paginate(_fetch, cfg)');
        lines.push('');
      }
    }
  }

  lines.push(`class ${className}Client:`);
  lines.push('    def __init__(self, service: ServiceClient) -> None:');
  lines.push('        self.raw = service');
  for (const resName of byResource.keys()) {
    lines.push(`        self.${pyName(resName)} = ${toPascalCase(resName)}Resource(service)`);
  }
  lines.push('        self.read_json_path = read_json_path');
  lines.push('');
  lines.push('    def close(self) -> None:');
  lines.push('        self.raw.close()');
  lines.push('');

  lines.push(`def create_${snakeName}_auth_from_env(`);
  lines.push('    env: Mapping[str, str] | None = None,');
  lines.push('    *,');
  lines.push('    base_url: str | None = None,');
  lines.push('    otp_provider: Callable[[], str] | None = None,');
  lines.push(') -> AuthAdapter:');
  lines.push('    source = os.environ if env is None else env');
  const executableLogin = Boolean(
    primaryAuth &&
    primaryAuth.steps.some((s) => s.role === 'login' || s.role === 'otp') &&
    primaryAuth.steps.some((s) => s.extractors.length > 0),
  );
  if (executableLogin && primaryAuth) {
    const hasOtpStep = primaryAuth.steps.some((s) => s.role === 'otp');
    const totpEnvVar = primaryAuth.requiredInputs.find((i) => i.name === 'totpSecret')?.envVar ?? `${envPrefix}_TOTP_SECRET`;
    const creds = primaryAuth.requiredInputs
      .map((i) => `            ${JSON.stringify(i.name)}: source.get(${JSON.stringify(i.envVar)}),`)
      .join('\n');
    lines.push('    import httpx');
    lines.push('    return LoginFlowAuth(');
    lines.push('        recipe=AUTH_RECIPE,');
    lines.push('        http=httpx.Client(timeout=30.0),');
    lines.push('        base_url=base_url or DEFAULT_BASE_URL,');
    lines.push('        otp_provider=otp_provider,');
    if (hasOtpStep) lines.push(`        totp_secret=source.get(${JSON.stringify(totpEnvVar)}),`);
    lines.push('        credentials={');
    lines.push(creds);
    lines.push('        },');
    lines.push('    )');
  } else if (blueprint.auth.strategy === 'bearer-static' || blueprint.auth.strategy === 'mixed') {
    const tokenEnv = blueprint.auth.requiredInputs.find((i) => i.name === 'bearerToken')?.envVar ?? blueprint.auth.requiredInputs[0]?.envVar ?? `${envPrefix}_BEARER_TOKEN`;
    lines.push(`    return BearerAuth(source.get(${JSON.stringify(tokenEnv)}, ""))`);
  } else if (blueprint.auth.strategy === 'api-key-header') {
    const inp = blueprint.auth.requiredInputs[0];
    lines.push(`    return ApiKeyAuth(${JSON.stringify(inp?.location ?? 'x-api-key')}, source.get(${JSON.stringify(inp?.envVar ?? `${envPrefix}_API_KEY`)}, ""))`);
  } else if (blueprint.auth.strategy === 'cookie-session' || blueprint.auth.strategy === 'cookie-csrf') {
    lines.push(`    return CookieSessionAuth(cookies=source.get(${JSON.stringify(blueprint.auth.requiredInputs[0]?.envVar ?? `${envPrefix}_COOKIE`)}, ""), csrf_cookie=AUTH_RECIPE.get("csrfCookie"), csrf_header=AUTH_RECIPE.get("csrfHeader"))`);
  } else {
    lines.push('    return NoAuth()');
  }
  lines.push('');

  lines.push(`def create_${snakeName}_client(`);
  lines.push('    *,');
  lines.push('    base_url: str | None = None,');
  lines.push('    auth: AuthAdapter | None = None,');
  lines.push('    credentials: Mapping[str, str | None] | None = None,');
  lines.push('    otp_provider: Callable[[], str] | None = None,');
  lines.push('    headers: dict[str, str] | None = None,');
  lines.push(`) -> ${className}Client:`);
  lines.push('    resolved_url = base_url or DEFAULT_BASE_URL');
  lines.push('    merged_headers = {**DEFAULT_HEADERS, **(headers or {})}');
  lines.push('    service = ServiceClient(base_url=resolved_url, default_headers=merged_headers)');
  lines.push('    if auth is not None:');
  lines.push('        service.auth = auth');
  lines.push('    elif credentials is not None and AUTH_RECIPE.get("steps"):');
  lines.push('        service.auth = LoginFlowAuth(recipe=AUTH_RECIPE, credentials=dict(credentials), http=service.http, base_url=resolved_url, otp_provider=otp_provider)');
  lines.push(`    return ${className}Client(service)`);
  lines.push('');

  return `${lines.join('\n')}\n`;
}

function generateFlowsPy(blueprint: Blueprint): string {
  const className = toPascalCase(blueprint.serviceName);
  const epByKey = new Map(blueprint.endpoints.map((ep) => [ep.key, ep]));
  const lines = [
    `"""Generated multi-step flows for ${blueprint.serviceName}."""`,
    'from __future__ import annotations',
    '',
    'from typing import Any',
    '',
    `from .client import ${className}Client`,
    'from .runtime import read_json_path',
    '',
  ];

  for (const flow of blueprint.flows) {
    const fnName = `${pyName(flow.name)}_flow`;
    const args = [`client: ${className}Client`, ...flow.inputs.map((inp) => `${pyName(inp.name)}: ${pyScalarType(inp.type)}`)];
    lines.push(`def ${fnName}(${args.join(', ')}) -> Any:`);
    lines.push(`    """Flow: ${flow.label} (${flow.source}, ${flow.trace.level} ${Math.round(flow.trace.confidence * 100)}%)"""`);
    lines.push('    results: list[Any] = []');
    for (const c of flow.calls) {
      const ep = epByKey.get(c.endpointKey);
      if (!ep) continue;
      const callArgs: string[] = [];
      for (const p of ep.pathParams) {
        const binding = c.bindings.find((b) => b.toTarget === 'path' && b.toLocation === p.name);
        if (binding) {
          const concrete = binding.fromPath.replace(/\[\]/g, '[0]');
          lines.push(`    # Binding (${binding.trace.level} ${Math.round(binding.trace.confidence * 100)}%): ${binding.trace.reason}`);
          callArgs.push(`${pyName(p.name)}=read_json_path(results[${binding.fromCallIndex}], ${JSON.stringify(concrete)})`);
        } else {
          callArgs.push(`${pyName(p.name)}=${pyName(p.name)}`);
        }
      }
      lines.push(`    results.append(client.${pyName(ep.resource)}.${pyName(ep.action)}(${callArgs.join(', ')}))`);
    }
    lines.push('    return results[-1] if results else None');
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

export class PythonTarget implements GeneratorTarget {
  readonly name = 'python';
  readonly description = 'Generate a typed Python 3.10+ SDK using httpx with auth, protocol, and pagination adapters.';

  generate(blueprint: Blueprint): GeneratedFile[] {
    const pkg = toSnake(blueprint.serviceName);
    const className = toPascalCase(blueprint.serviceName);
    const envLines = [
      `# Environment variables for "${blueprint.serviceName}" (${blueprint.auth.strategy})`,
      ...blueprint.auth.requiredInputs.map((i) => `${i.envVar}=`),
      '',
    ];

    return [
      { path: `${pkg}/runtime.py`, content: generateRuntimePy(), overwrite: true },
      { path: `${pkg}/types.py`, content: generateTypesPy(blueprint), overwrite: true },
      { path: `${pkg}/client.py`, content: generateClientPy(blueprint), overwrite: true },
      { path: `${pkg}/flows.py`, content: generateFlowsPy(blueprint), overwrite: true },
      {
        path: `${pkg}/overrides.py`,
        content: [
          `"""Custom extensions for ${blueprint.serviceName}. Preserved on regeneration."""`,
          'from __future__ import annotations',
          '',
          `from .client import ${className}Client`,
          '',
          `def extend_${pkg}_client(client: ${className}Client) -> ${className}Client:`,
          '    return client',
          '',
        ].join('\n'),
        overwrite: false,
      },
      {
        path: `${pkg}/__init__.py`,
        content: [
          `"""Generated SDK package for ${blueprint.serviceName}."""`,
          `from .client import ${className}Client, create_${pkg}_auth_from_env, create_${pkg}_client`,
          `from .flows import *  # noqa: F403`,
          `from .overrides import extend_${pkg}_client`,
          `__all__ = [${JSON.stringify(`${className}Client`)}, ${JSON.stringify(`create_${pkg}_auth_from_env`)}, ${JSON.stringify(`create_${pkg}_client`)}, ${JSON.stringify(`extend_${pkg}_client`)}]`,
          '',
        ].join('\n'),
        overwrite: false,
      },
      {
        path: 'pyproject.toml',
        content: [
          '[project]',
          `name = "${pkg.replace(/_/g, '-')}-client"`,
          'version = "0.1.0"',
          'requires-python = ">=3.10"',
          'dependencies = ["httpx>=0.27"]',
          '',
        ].join('\n'),
        overwrite: false,
      },
      { path: 'AUTH.md', content: renderAuthMarkdown(blueprint), overwrite: true },
      { path: 'BLUEPRINT.md', content: renderBlueprintMarkdown(blueprint), overwrite: true },
      { path: '.env.example', content: envLines.join('\n'), overwrite: false },
    ];
  }
}
