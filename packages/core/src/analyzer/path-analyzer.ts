import type { PathParamSpec } from '../types/blueprint.js';
import type { SurveyorEndpoint } from '../types/surveyor.js';
import { confidenceLevel, singularize, toCamelCase } from '../util.js';

const PLACEHOLDER_RE = /^\{([^}]+)\}$/;
const STATIC_SKIP = new Set(['api', 'v1', 'v2', 'v3', 'v4', 'rest', 'web', 'json', 'public', 'private', 'internal']);

export interface ResolvedPath {
  path: string;
  params: PathParamSpec[];
}

/**
 * Resolve normalized Surveyor paths containing repeated `{id}` segments into unique semantic parameter names.
 * Example: `/api/tenants/{id}/tickets/{id}` -> `/api/tenants/{tenantId}/tickets/{ticketId}`.
 */
export function resolvePath(ep: SurveyorEndpoint): ResolvedPath {
  const segments = ep.path.split('/');
  const used = new Set<string>();
  const params: PathParamSpec[] = [];

  const sampleSegments = (ep.samples ?? [])
    .map((s) => {
      try {
        return new URL(s.url).pathname.split('/');
      } catch {
        return null;
      }
    })
    .filter((parts): parts is string[] => parts !== null && parts.length === segments.length);

  const outSegments = segments.map((seg, idx) => {
    const match = PLACEHOLDER_RE.exec(seg);
    if (!match) return seg;

    // Look backwards for the nearest meaningful static segment to derive a semantic name
    let derivedBase = '';
    for (let j = idx - 1; j >= 0; j--) {
      const prev = segments[j];
      if (!prev || PLACEHOLDER_RE.test(prev)) continue;
      if (STATIC_SKIP.has(prev.toLowerCase())) continue;
      derivedBase = singularize(toCamelCase(prev));
      break;
    }

    const baseName = derivedBase ? `${derivedBase}Id` : 'id';
    let name = baseName;
    let suffix = 2;
    while (used.has(name)) {
      name = `${baseName}${suffix}`;
      suffix++;
    }
    used.add(name);

    const observed: string[] = [];
    for (const parts of sampleSegments) {
      const raw = parts[idx];
      if (raw === undefined || raw === '') continue;
      let decoded = raw;
      try {
        decoded = decodeURIComponent(raw);
      } catch {
        // Keep raw value if percent-decoding fails
      }
      if (!observed.includes(decoded)) observed.push(decoded);
    }

    const allDigits = observed.length > 0 && observed.every((v) => /^\d+$/.test(v));
    const type: 'string' | 'number' = allDigits ? 'number' : 'string';
    const confidence = derivedBase ? (observed.length >= 2 ? 0.85 : 0.72) : 0.5;
    const reason = derivedBase
      ? `Derived parameter name "${name}" from preceding path segment before ${seg}.`
      : `Could not derive semantic name for ${seg}; defaulted to "${name}".`;

    params.push({
      name,
      originalSegment: seg,
      segmentIndex: idx,
      type,
      examples: observed.slice(0, 3),
      trace: {
        confidence,
        level: confidenceLevel(confidence),
        reason,
        evidence: [
          `Original path: ${ep.path}`,
          ...(observed.length ? [`Observed values: ${observed.slice(0, 3).join(', ')}`] : ['No sample URLs recorded']),
        ],
      },
    });

    return `{${name}}`;
  });

  return {
    path: outSegments.join('/'),
    params,
  };
}
