import type { Blueprint } from './types/blueprint.js';

export interface GeneratedFile {
  path: string;
  content: string;
  overwrite: boolean;
}

export interface TargetOptions {
  standalone?: boolean;
  runtimeImport?: string;
}

export interface GeneratorTarget {
  readonly name: string;
  readonly description: string;
  generate(blueprint: Blueprint, options?: TargetOptions): GeneratedFile[];
}

export class TargetRegistry {
  private readonly targets = new Map<string, GeneratorTarget>();

  register(target: GeneratorTarget): this {
    this.targets.set(target.name, target);
    return this;
  }

  get(name: string): GeneratorTarget | undefined {
    return this.targets.get(name);
  }

  list(): GeneratorTarget[] {
    return [...this.targets.values()];
  }
}
