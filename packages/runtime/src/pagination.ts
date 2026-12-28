import { readJsonPath } from './auth.js';

export interface PaginationConfig {
  strategy: 'page' | 'offset' | 'cursor' | 'link';
  pageParam?: string;
  pageSizeParam?: string;
  offsetParam?: string;
  limitParam?: string;
  cursorParam?: string;
  nextCursorPath?: string;
  totalHeader?: string;
  totalPath?: string;
  itemsPath: string;
  pageSize?: number;
  maxPages?: number;
}

export interface PageResult<TBody = unknown> {
  data: TBody;
  headers: Headers;
}

function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="?next"?/i.exec(part.trim());
    if (match) return match[1];
  }
  return null;
}

/**
 * Iterate over every item across paginated API responses.
 */
export async function* paginate<TItem = unknown>(
  fetchPage: (params: Record<string, string | number | undefined>, nextUrl?: string) => Promise<PageResult>,
  config: PaginationConfig,
): AsyncGenerator<TItem, void, undefined> {
  const maxPages = config.maxPages ?? 100;
  const pageSize = config.pageSize ?? 50;
  let page = 1;
  let offset = 0;
  let cursor: string | undefined;
  let nextUrl: string | undefined;
  let yielded = 0;

  for (let i = 0; i < maxPages; i++) {
    const query: Record<string, string | number | undefined> = {};
    if (config.strategy === 'page') {
      if (config.pageParam) query[config.pageParam] = page;
      if (config.pageSizeParam) query[config.pageSizeParam] = pageSize;
    } else if (config.strategy === 'offset') {
      if (config.offsetParam) query[config.offsetParam] = offset;
      if (config.limitParam) query[config.limitParam] = pageSize;
    } else if (config.strategy === 'cursor') {
      if (config.cursorParam && cursor) query[config.cursorParam] = cursor;
      if (config.pageSizeParam) query[config.pageSizeParam] = pageSize;
    }

    const res = await fetchPage(query, nextUrl);
    const itemsRaw = readJsonPath(res.data, config.itemsPath);
    const items = Array.isArray(itemsRaw) ? (itemsRaw as TItem[]) : [];

    for (const item of items) {
      yield item;
      yielded++;
    }

    if (items.length === 0) return;

    const totalHeaderVal = config.totalHeader ? res.headers.get(config.totalHeader) : null;
    const totalBodyVal = config.totalPath ? readJsonPath(res.data, config.totalPath) : undefined;
    const total = totalHeaderVal && /^\d+$/.test(totalHeaderVal)
      ? Number(totalHeaderVal)
      : typeof totalBodyVal === 'number'
        ? totalBodyVal
        : undefined;

    if (total !== undefined && yielded >= total) return;

    if (config.strategy === 'page') {
      if (total === undefined && items.length < pageSize) return;
      page++;
    } else if (config.strategy === 'offset') {
      offset += items.length;
      if (total === undefined && items.length < pageSize) return;
    } else if (config.strategy === 'cursor') {
      const next = config.nextCursorPath ? readJsonPath(res.data, config.nextCursorPath) : undefined;
      if (typeof next !== 'string' || !next) return;
      cursor = next;
    } else if (config.strategy === 'link') {
      const next = parseNextLink(res.headers.get('link'));
      if (!next) return;
      nextUrl = next;
    }
  }
}
