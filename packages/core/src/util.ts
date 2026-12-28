// Shared naming and string helpers for deterministic codegen and analysis.

export function toWords(input: string): string[] {
  return String(input ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

export function toCamelCase(input: string): string {
  const words = toWords(input);
  if (words.length === 0) return 'item';
  const result = words
    .map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1)))
    .join('');
  return /^[0-9]/.test(result) ? `n${result}` : result;
}

export function toPascalCase(input: string): string {
  const words = toWords(input);
  if (words.length === 0) return 'Service';
  const result = words.map((w) => w[0].toUpperCase() + w.slice(1)).join('');
  return /^[0-9]/.test(result) ? `S${result}` : result;
}

export function toScreamingSnake(input: string): string {
  const words = toWords(input);
  if (words.length === 0) return 'VALUE';
  return words.join('_').toUpperCase();
}

export function singularize(word: string): string {
  const lower = word.toLowerCase();
  if (lower.length <= 2) return lower;
  const irregular: Record<string, string> = {
    people: 'person',
    children: 'child',
    men: 'man',
    women: 'woman',
    statuses: 'status',
    addresses: 'address',
    aliases: 'alias',
    indices: 'index',
    entries: 'entry',
    queries: 'query',
  };
  if (irregular[lower]) return irregular[lower];
  if (lower.endsWith('ies') && lower.length > 4) return `${lower.slice(0, -3)}y`;
  if (/(sses|shes|ches|xes|zes)$/.test(lower)) return lower.slice(0, -2);
  if (lower.endsWith('s') && !lower.endsWith('ss') && !lower.endsWith('us') && !lower.endsWith('is')) {
    return lower.slice(0, -1);
  }
  return lower;
}

export function confidenceLevel(score: number): 'high' | 'medium' | 'heuristic' {
  if (score >= 0.8) return 'high';
  if (score >= 0.55) return 'medium';
  return 'heuristic';
}

export function isApiResourceType(type?: string): boolean {
  if (!type) return true;
  return type === 'XHR' || type === 'Fetch';
}

export function safeIdentifier(name: string): string {
  const reserved = new Set([
    'default', 'class', 'function', 'return', 'delete', 'new', 'var', 'let', 'const',
    'switch', 'case', 'break', 'continue', 'import', 'export', 'from', 'if', 'else',
    'for', 'while', 'try', 'catch', 'finally', 'throw', 'void', 'typeof', 'in', 'of',
    'true', 'false', 'null', 'undefined', 'this', 'super', 'extends', 'implements',
  ]);
  const clean = toCamelCase(name);
  return reserved.has(clean) ? `${clean}Op` : clean;
}
