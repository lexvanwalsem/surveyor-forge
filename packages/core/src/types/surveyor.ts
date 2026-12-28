// Types describing Surveyor Export v1 and legacy pre-v1 Surveyor store JSON.

export interface SurveyorSchemaNode {
  n: number;
  types: Record<string, number>;
  examples: string[];
  children: Record<string, SurveyorSchemaNode>;
  items: SurveyorSchemaNode | null;
}

export interface SurveyorSample {
  at: string;
  url: string;
  status: number;
  timeMs: number;
  size?: number;
  type?: string;
  reqMime?: string;
  resMime?: string;
  req?: unknown;
  reqText?: string;
  res?: unknown;
  resText?: string;
  binary?: boolean;
  reqBinary?: boolean;
  skipped?: string;
  cut?: boolean;
}

export interface SurveyorEndpoint {
  key: string;
  method: string;
  host: string;
  path: string;
  rpc?: string;
  type?: string;
  count: number;
  statuses: Record<string, number>;
  timeSum: number;
  timeMax: number;
  sizeSum?: number;
  sizeCount?: number;
  sizeMax?: number;
  query: Record<string, number>;
  queryExamples?: Record<string, string[]>;
  reqTypes?: Record<string, number>;
  resTypes?: Record<string, number>;
  subs?: Record<string, number>;
  req: SurveyorSchemaNode | null;
  res: SurveyorSchemaNode | null;
  samples?: SurveyorSample[];
  found?: Array<[string, string, string]>;
  reqHeaders?: Record<string, number>;
  resHeaders?: Record<string, number>;
  safeHeaders?: Record<string, Record<string, number>>;
  customHeaders?: Record<string, Record<string, number>>;
  auth?: Record<string, number>;
  cookies?: Record<string, number>;
  setCookies?: Record<string, number>;
  rels?: Record<string, number>;
  firstSeen?: string;
  lastSeen?: string;
}

export interface SurveyorStepMarker {
  label: string;
  at: string;
}

export interface SurveyorNavEvent {
  at: number;
  url: string;
}

export interface SurveyorCallRecord {
  n: number;
  at: number;
  s?: number;
  step: number | null;
  key: string;
  status: number;
  timeMs: number;
  size?: number;
  type?: string;
  subs?: string[];
}

export interface SurveyorChain {
  from: { key: string; path: string; n?: number };
  to: { key: string; where: string };
  count: number;
  example: string;
  pairs?: Array<[number, number]>;
}

export interface SurveyorLocalSession {
  authorization?: string;
  cookies?: Record<string, string>;
  tokenHeaders?: Record<string, string>;
  setCookies?: Record<string, string>;
  updatedAt?: string;
}

export interface SurveyorExport {
  schemaVersion?: number;
  surveyorVersion?: string;
  exportedAt?: string;
  started?: string;
  steps?: SurveyorStepMarker[];
  navs?: SurveyorNavEvent[];
  endpoints: Record<string, SurveyorEndpoint>;
  calls?: SurveyorCallRecord[];
  chains?: Record<string, SurveyorChain>;
  localSession?: Record<string, SurveyorLocalSession>;
  // Legacy field that may exist on pre-v1 exports
  valueIndex?: Record<string, unknown>;
}
