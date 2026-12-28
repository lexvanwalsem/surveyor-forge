import type {
  BackgroundCallSpec,
  DataBinding,
  EndpointSpec,
  FlowCallSpec,
  FlowInputSpec,
  FlowSpec,
} from '../types/blueprint.js';
import type { SurveyorCallRecord, SurveyorChain, SurveyorNavEvent, SurveyorStepMarker } from '../types/surveyor.js';
import { confidenceLevel, isApiResourceType, toCamelCase } from '../util.js';

const PAUSE_MS = 1500;
const POLL_MIN_COUNT = 4;
const POLL_MIN_MS = 3000;
const POLL_MAX_MS = 180_000;

interface CallGroup {
  index: number;
  label: string;
  source: 'manual' | 'detected';
  calls: SurveyorCallRecord[];
}

function detectPolling(calls: SurveyorCallRecord[]): Map<string, BackgroundCallSpec> {
  const byKey = new Map<string, number[]>();
  for (const c of calls) {
    if (!isApiResourceType(c.type)) continue;
    const t = c.s ?? c.at;
    const list = byKey.get(c.key) ?? [];
    list.push(t);
    byKey.set(c.key, list);
  }

  const polling = new Map<string, BackgroundCallSpec>();
  for (const [key, times] of byKey) {
    if (times.length < POLL_MIN_COUNT) continue;
    times.sort((a, b) => a - b);
    const gaps: number[] = [];
    for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1]);
    const avg = gaps.reduce((s, g) => s + g, 0) / gaps.length;
    if (avg < POLL_MIN_MS || avg > POLL_MAX_MS) continue;
    const variance = gaps.reduce((s, g) => s + Math.abs(g - avg), 0) / gaps.length;
    if (variance / avg < 0.35) {
      polling.set(key, { endpointKey: key, intervalMs: Math.round(avg), count: times.length });
    }
  }
  return polling;
}

function groupCalls(
  calls: SurveyorCallRecord[],
  steps: SurveyorStepMarker[],
  navs: SurveyorNavEvent[],
  polling: Map<string, BackgroundCallSpec>,
  endpointsByKey: Map<string, EndpointSpec>,
): CallGroup[] {
  const apiCalls = calls
    .filter((c) => isApiResourceType(c.type) && !polling.has(c.key) && endpointsByKey.has(c.key))
    .sort((a, b) => (a.s ?? a.at) - (b.s ?? b.at));

  if (apiCalls.length === 0) return [];

  if (steps.length > 0) {
    const groups = new Map<number, SurveyorCallRecord[]>();
    for (const c of apiCalls) {
      if (c.step === null || c.step === undefined) continue;
      const list = groups.get(c.step) ?? [];
      list.push(c);
      groups.set(c.step, list);
    }
    return [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([idx, groupCallsList]) => ({
        index: idx,
        label: steps[idx]?.label ?? `Step ${idx + 1}`,
        source: 'manual' as const,
        calls: groupCallsList,
      }));
  }

  // Automatic grouping by pause (> 1500ms) or navigation event
  const sortedNavs = [...navs].sort((a, b) => a.at - b.at);
  const out: CallGroup[] = [];
  let current: SurveyorCallRecord[] = [];
  let lastEnd = 0;

  const flush = () => {
    if (current.length === 0) return;
    const mutating = current.find((c) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(endpointsByKey.get(c.key)?.method ?? ''));
    const lead = endpointsByKey.get((mutating ?? current[0]).key)!;
    const label = `${lead.resource} ${lead.action}`;
    out.push({
      index: out.length,
      label,
      source: 'detected',
      calls: current,
    });
    current = [];
  };

  for (const c of apiCalls) {
    const start = c.s ?? c.at;
    const crossedNav = current.length > 0 && sortedNavs.some((n) => n.at > lastEnd && n.at <= start);
    if (current.length > 0 && (crossedNav || start - lastEnd > PAUSE_MS)) {
      flush();
    }
    current.push(c);
    lastEnd = Math.max(lastEnd, c.at);
  }
  flush();
  return out;
}

function parseBindingTarget(where: string, ep: EndpointSpec): {
  toTarget: 'path' | 'query' | 'body' | 'header';
  toLocation: string;
  ambiguous: boolean;
} | null {
  if (where === 'path') {
    const params = ep.pathParams;
    if (params.length === 0) return null;
    // If multiple path params exist, pick the last one heuristically (most commonly the target resource id)
    return {
      toTarget: 'path',
      toLocation: params[params.length - 1].name,
      ambiguous: params.length > 1,
    };
  }
  if (where.startsWith('query ')) {
    return { toTarget: 'query', toLocation: where.slice('query '.length), ambiguous: false };
  }
  if (where.startsWith('body ')) {
    return { toTarget: 'body', toLocation: where.slice('body '.length), ambiguous: false };
  }
  if (where.startsWith('header ')) {
    // Skip auth header/cookie chains here — Auth Recipe Engine owns those
    return null;
  }
  return null;
}

export function analyzeFlows(
  endpoints: EndpointSpec[],
  calls: SurveyorCallRecord[],
  steps: SurveyorStepMarker[],
  navs: SurveyorNavEvent[],
  chains: SurveyorChain[],
): { flows: FlowSpec[]; backgroundCalls: BackgroundCallSpec[] } {
  const endpointsByKey = new Map(endpoints.map((ep) => [ep.key, ep]));
  const polling = detectPolling(calls);
  const groups = groupCalls(calls, steps, navs, polling, endpointsByKey);

  const flows: FlowSpec[] = [];
  const usedIds = new Set<string>();
  const seenDetectedSignatures = new Set<string>();

  for (const g of groups) {
    // Deduplicate consecutive identical endpoint calls inside one flow while keeping call sequence
    let flowCalls: FlowCallSpec[] = [];
    const callNumToFlowIdx = new Map<number, number>();
    const epKeyToFlowIdx = new Map<string, number>();

    for (const c of g.calls) {
      const ep = endpointsByKey.get(c.key);
      if (!ep || ep.isAuthEndpoint) continue;

      const existingIdx = epKeyToFlowIdx.get(ep.key);
      if (existingIdx !== undefined && flowCalls[flowCalls.length - 1]?.endpointKey === ep.key) {
        callNumToFlowIdx.set(c.n, existingIdx);
        continue;
      }

      const idx = flowCalls.length;
      flowCalls.push({
        index: idx,
        endpointKey: ep.key,
        endpointId: ep.id,
        resource: ep.resource,
        action: ep.action,
        method: ep.method,
        path: ep.path,
        bindings: [],
      });
      callNumToFlowIdx.set(c.n, idx);
      if (!epKeyToFlowIdx.has(ep.key)) epKeyToFlowIdx.set(ep.key, idx);
    }

    if (flowCalls.length < 2) continue;

    // Resolve data bindings from Surveyor chains
    for (const ch of chains) {
      const toEp = endpointsByKey.get(ch.to.key);
      if (!toEp) continue;
      const parsedTarget = parseBindingTarget(ch.to.where, toEp);
      if (!parsedTarget) continue;

      let fromIdx: number | undefined;
      let toIdx: number | undefined;
      let exactPair = false;

      if (ch.pairs && ch.pairs.length > 0) {
        for (const [fromN, toN] of ch.pairs) {
          const f = callNumToFlowIdx.get(fromN);
          const t = callNumToFlowIdx.get(toN);
          if (f !== undefined && t !== undefined && f < t) {
            fromIdx = f;
            toIdx = t;
            exactPair = true;
            break;
          }
        }
      }

      if (!exactPair) {
        const f = epKeyToFlowIdx.get(ch.from.key);
        const t = epKeyToFlowIdx.get(ch.to.key);
        if (f !== undefined && t !== undefined && f < t) {
          fromIdx = f;
          toIdx = t;
        }
      }

      if (fromIdx === undefined || toIdx === undefined) continue;

      const targetCall = flowCalls[toIdx];
      const duplicate = targetCall.bindings.some(
        (b) => b.toTarget === parsedTarget.toTarget && b.toLocation === parsedTarget.toLocation,
      );
      if (duplicate) continue;

      const confidence = parsedTarget.ambiguous ? 0.52 : exactPair ? 0.9 : 0.7;
      const reason = parsedTarget.ambiguous
        ? `Matched chain example "${ch.example}" to path param "${parsedTarget.toLocation}" heuristically (multiple path params on endpoint).`
        : exactPair
          ? `Exact call sequence linked ${ch.from.path} from call #${fromIdx + 1} to ${parsedTarget.toTarget}.${parsedTarget.toLocation} in call #${toIdx + 1}.`
          : `Endpoint-level chain linked ${ch.from.path} to ${parsedTarget.toTarget}.${parsedTarget.toLocation}.`;

      targetCall.bindings.push({
        fromCallIndex: fromIdx,
        fromEndpointKey: ch.from.key,
        fromPath: ch.from.path,
        toTarget: parsedTarget.toTarget,
        toLocation: parsedTarget.toLocation,
        example: ch.example,
        count: ch.count,
        trace: {
          confidence,
          level: confidenceLevel(confidence),
          reason,
          evidence: [
            `Chain: ${ch.from.key} ${ch.from.path} -> ${ch.to.key} ${ch.to.where}`,
            `Observed ${ch.count}x (example: ${ch.example})`,
          ],
        },
      });
    }

    let flowLabel = g.label;
    if (g.source === 'detected') {
      const isMutating = (m: string) => !['GET', 'HEAD', 'OPTIONS'].includes(m.toUpperCase());
      const hasMutation = flowCalls.some((c) => isMutating(c.method));
      const rawBindingCount = flowCalls.reduce((s, c) => s + c.bindings.length, 0);
      if (rawBindingCount === 0 && !hasMutation) continue;

      const linkedIndices = new Set<number>();
      for (const fc of flowCalls) {
        if (isMutating(fc.method)) linkedIndices.add(fc.index);
        if (fc.bindings.length > 0) {
          linkedIndices.add(fc.index);
          for (const b of fc.bindings) linkedIndices.add(b.fromCallIndex);
        }
      }

      const kept = flowCalls.filter((fc) => linkedIndices.has(fc.index));
      if (kept.length < 2) continue;

      const indexMap = new Map<number, number>();
      kept.forEach((fc, newIdx) => indexMap.set(fc.index, newIdx));

      flowCalls = kept.map((fc, newIdx) => ({
        ...fc,
        index: newIdx,
        bindings: fc.bindings
          .filter((b) => indexMap.has(b.fromCallIndex))
          .map((b) => ({
            ...b,
            fromCallIndex: indexMap.get(b.fromCallIndex)!,
          })),
      }));

      const signature = flowCalls.map((c) => c.endpointKey).join(' -> ');
      if (seenDetectedSignatures.has(signature)) continue;
      seenDetectedSignatures.add(signature);

      const lead = flowCalls.find((c) => isMutating(c.method)) ?? flowCalls[flowCalls.length - 1];
      flowLabel = `${lead.resource} ${lead.action}`;
    }

    // Collect external inputs (unbound path params)
    const inputs: FlowInputSpec[] = [];
    for (const fc of flowCalls) {
      const ep = endpointsByKey.get(fc.endpointKey)!;
      for (const pp of ep.pathParams) {
        const bound = fc.bindings.some((b) => b.toTarget === 'path' && b.toLocation === pp.name);
        if (bound) continue;
        if (!inputs.some((i) => i.name === pp.name)) {
          inputs.push({
            name: pp.name,
            type: pp.type,
            description: `Path parameter "${pp.name}" for ${ep.method} ${ep.path}.`,
            callIndex: fc.index,
            target: 'path',
            location: pp.name,
          });
        }
      }
    }

    const baseId = toCamelCase(flowLabel);
    let id = baseId;
    let n = 2;
    while (usedIds.has(id)) {
      id = `${baseId}${n}`;
      n++;
    }
    usedIds.add(id);

    const bindingCount = flowCalls.reduce((s, c) => s + c.bindings.length, 0);
    const flowConfidence = g.source === 'manual' ? (bindingCount > 0 ? 0.9 : 0.78) : bindingCount > 0 ? 0.75 : 0.58;
    const lastCall = flowCalls[flowCalls.length - 1];

    flows.push({
      id,
      name: id,
      label: flowLabel,
      source: g.source,
      calls: flowCalls,
      inputs,
      outputs: [{ name: 'result', callIndex: lastCall.index, path: '$' }],
      trace: {
        confidence: flowConfidence,
        level: confidenceLevel(flowConfidence),
        reason: `${g.source === 'manual' ? 'User-marked step' : 'Auto-detected step'} with ${flowCalls.length} calls and ${bindingCount} inferred data binding(s).`,
        evidence: flowCalls.map((c) => `${c.index + 1}. ${c.method} ${c.path}`),
      },
    });
  }

  return {
    flows,
    backgroundCalls: [...polling.values()],
  };
}
