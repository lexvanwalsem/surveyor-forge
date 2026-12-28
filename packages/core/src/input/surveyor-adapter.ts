import type {
  SurveyorCallRecord,
  SurveyorChain,
  SurveyorEndpoint,
  SurveyorExport,
  SurveyorLocalSession,
  SurveyorNavEvent,
  SurveyorStepMarker,
} from '../types/surveyor.js';

export interface NormalizedRecording {
  adapter: string;
  schemaVersion: number;
  surveyorVersion?: string;
  started?: string;
  steps: SurveyorStepMarker[];
  navs: SurveyorNavEvent[];
  endpoints: SurveyorEndpoint[];
  calls: SurveyorCallRecord[];
  chains: SurveyorChain[];
  localSession?: Record<string, SurveyorLocalSession>;
}

export interface InputAdapter {
  readonly name: string;
  canParse(input: unknown): boolean;
  parse(input: unknown): NormalizedRecording;
}

export class SurveyorInputAdapter implements InputAdapter {
  readonly name = 'surveyor';

  canParse(input: unknown): boolean {
    if (!input || typeof input !== 'object') return false;
    const obj = input as Record<string, unknown>;
    return obj.endpoints !== null && typeof obj.endpoints === 'object' && !Array.isArray(obj.endpoints);
  }

  parse(input: unknown): NormalizedRecording {
    if (!this.canParse(input)) {
      throw new Error('Input is not a valid Surveyor recording (missing "endpoints" object).');
    }
    const raw = input as SurveyorExport;
    const schemaVersion = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 0;
    const endpoints = Object.values(raw.endpoints).filter(
      (ep): ep is SurveyorEndpoint => Boolean(ep && typeof ep === 'object' && ep.key && ep.method && ep.host && ep.path),
    );
    const chains = raw.chains ? Object.values(raw.chains) : [];

    return {
      adapter: this.name,
      schemaVersion,
      surveyorVersion: raw.surveyorVersion,
      started: raw.started,
      steps: Array.isArray(raw.steps) ? raw.steps : [],
      navs: Array.isArray(raw.navs) ? raw.navs : [],
      endpoints,
      calls: Array.isArray(raw.calls) ? raw.calls : [],
      chains,
      localSession: raw.localSession,
    };
  }
}
