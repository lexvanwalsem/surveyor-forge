import type { SchemaNode } from '../types/blueprint.js';
import type { SurveyorSchemaNode } from '../types/surveyor.js';
import { confidenceLevel } from '../util.js';

/**
 * Convert a Surveyor schema node into a Blueprint SchemaNode with confidence and requiredness trace.
 */
export function analyzeSchemaNode(
  node: SurveyorSchemaNode | null | undefined,
  parentCount?: number,
  truncated?: boolean,
): SchemaNode | undefined {
  if (!node || typeof node !== 'object') return undefined;

  const parentN = parentCount ?? node.n;
  const presence = parentN > 0 ? Math.min(1, node.n / parentN) : 1;
  const rawTypes = Object.keys(node.types ?? {});
  const nullable = rawTypes.includes('null');
  const types = rawTypes.filter((t) => t !== 'null');
  const effectiveTypes = types.length > 0 ? types : nullable ? ['null'] : ['unknown'];

  const isAlwaysPresent = presence >= 0.99;
  const required = isAlwaysPresent;

  let confidence = 0.6;
  let reason = `Observed in ${node.n}/${parentN} samples (${Math.round(presence * 100)}%).`;
  if (isAlwaysPresent && parentN >= 3) {
    confidence = 0.92;
    reason = `Present in all ${parentN} observed samples; marked required.`;
  } else if (isAlwaysPresent && parentN === 2) {
    confidence = 0.78;
    reason = 'Present in both observed samples; marked required (medium confidence).';
  } else if (isAlwaysPresent && parentN <= 1) {
    confidence = 0.55;
    reason = 'Present in the single observed sample; marked required cautiously.';
  } else {
    confidence = 0.85;
    reason = `Optional field: observed in ${node.n}/${parentN} samples (${Math.round(presence * 100)}%).`;
  }

  const out: SchemaNode = {
    types: effectiveTypes,
    nullable,
    required,
    presence: Number(presence.toFixed(3)),
    count: node.n,
    examples: Array.isArray(node.examples) ? node.examples.slice(0, 3) : [],
    ...(truncated ? { truncated: true } : {}),
    trace: {
      confidence,
      level: confidenceLevel(confidence),
      reason,
      evidence: [
        `Occurrences: ${node.n} / ${parentN}`,
        `Types: ${rawTypes.join(', ') || 'unknown'}`,
        ...(truncated ? ['Sample body was truncated by Surveyor'] : []),
      ],
    },
  };

  if (node.children && Object.keys(node.children).length > 0) {
    out.properties = {};
    for (const [key, child] of Object.entries(node.children)) {
      const analyzed = analyzeSchemaNode(child, node.n, truncated);
      if (analyzed) out.properties[key] = analyzed;
    }
  }

  if (node.items) {
    const analyzedItems = analyzeSchemaNode(node.items, node.items.n, truncated);
    if (analyzedItems) out.items = analyzedItems;
  }

  return out;
}

/** Check whether a dotted path like `$.items` or `$.data.results` exists in a Surveyor schema tree and resolves to an array. */
export function findArrayPath(node: SurveyorSchemaNode | null | undefined): string | null {
  if (!node) return null;
  if ((node.types?.array ?? 0) > 0) return '$';
  const preferred = ['items', 'data', 'results', 'records', 'rows', 'list', 'entries', 'result'];
  for (const key of preferred) {
    const child = node.children?.[key];
    if (child && (child.types?.array ?? 0) > 0) return `$.${key}`;
  }
  for (const [key, child] of Object.entries(node.children ?? {})) {
    if ((child.types?.array ?? 0) > 0) return `$.${key}`;
    if (child.children) {
      for (const nestedKey of preferred) {
        const nested = child.children[nestedKey];
        if (nested && (nested.types?.array ?? 0) > 0) return `$.${key}.${nestedKey}`;
      }
    }
  }
  return null;
}

/** Check whether a dotted path exists inside a Surveyor schema node. */
export function findSchemaField(
  node: SurveyorSchemaNode | null | undefined,
  pattern: RegExp,
  prefix = '$',
  depth = 0,
): string | null {
  if (!node || depth > 4 || !node.children) return null;
  for (const [key, child] of Object.entries(node.children)) {
    const current = `${prefix}.${key}`;
    if (pattern.test(key)) return current;
    const nested = findSchemaField(child, pattern, current, depth + 1);
    if (nested) return nested;
  }
  return null;
}
