import {
  renderAuthMarkdown,
  renderBlueprintMarkdown,
  type Blueprint,
  type GeneratedFile,
  type GeneratorTarget,
  type SchemaNode,
} from '@surveyor-forge/core';

function schemaToOpenApi(node: SchemaNode | undefined): Record<string, unknown> {
  if (!node) return {};
  const types = [...node.types];
  if (node.nullable && !types.includes('null')) types.push('null');

  const out: Record<string, unknown> = {};
  if (types.length === 1) out.type = types[0];
  else if (types.length > 1) out.type = types;

  if (node.examples.length > 0 && !types.includes('object') && !types.includes('array')) {
    out.examples = node.examples;
  }

  if (types.includes('object') && node.properties) {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [k, child] of Object.entries(node.properties)) {
      properties[k] = schemaToOpenApi(child);
      if (child.required) required.push(k);
    }
    out.properties = properties;
    if (required.length > 0) out.required = required;
  }
  if (types.includes('array') && node.items) {
    out.items = schemaToOpenApi(node.items);
  }
  return out;
}

function buildSecuritySchemes(blueprint: Blueprint): {
  securitySchemes: Record<string, Record<string, unknown>>;
  security: Array<Record<string, string[]>>;
} {
  const securitySchemes: Record<string, Record<string, unknown>> = {};
  const security: Array<Record<string, string[]>> = [];
  const primary = blueprint.auth.hosts.find((h) => h.host === blueprint.auth.primaryHost) ?? blueprint.auth.hosts[0];
  if (!primary) return { securitySchemes, security };

  if (
    ['bearer-static', 'login-token-exchange', 'otp-2step', 'oauth2-token', 'mixed'].includes(primary.strategy) ||
    primary.schemes.some((s) => /bearer/i.test(s))
  ) {
    securitySchemes.bearerAuth = {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description: primary.trace.reason,
    };
    security.push({ bearerAuth: [] });
  }
  if (primary.strategy === 'api-key-header') {
    for (const inp of primary.requiredInputs) {
      if (inp.target === 'header') {
        const key = inp.location.replace(/[^a-zA-Z0-9]+/g, '_');
        securitySchemes[key] = { type: 'apiKey', in: 'header', name: inp.location, description: inp.description };
        security.push({ [key]: [] });
      }
    }
  }
  if (primary.cookiesSent.length > 0 || primary.cookiesSet.length > 0) {
    const cookieName = primary.cookiesSent[0] ?? primary.cookiesSet[0];
    securitySchemes.cookieAuth = {
      type: 'apiKey',
      in: 'cookie',
      name: cookieName,
      description: `Session cookie (${[...new Set([...primary.cookiesSent, ...primary.cookiesSet])].join(', ')}).`,
    };
    if (security.length === 0) security.push({ cookieAuth: [] });
  }

  return { securitySchemes, security };
}

export function buildOpenApiSpec(blueprint: Blueprint): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  const tagsSet = new Set<string>();
  const { securitySchemes, security } = buildSecuritySchemes(blueprint);

  for (const ep of blueprint.endpoints) {
    tagsSet.add(ep.resource);
    const openApiPath = ep.path;
    const pathItem = (paths[openApiPath] ??= {});
    const methodKey = ep.method.toLowerCase();

    const parameters: Array<Record<string, unknown>> = [
      ...ep.pathParams.map((p) => ({
        name: p.name,
        in: 'path',
        required: true,
        schema: { type: p.type },
        description: p.trace.reason,
        ...(p.examples.length ? { example: p.type === 'number' ? Number(p.examples[0]) : p.examples[0] } : {}),
      })),
      ...ep.queryParams.map((q) => ({
        name: q.name,
        in: 'query',
        required: q.required,
        schema: { type: q.type },
        description: q.trace.reason,
        ...(q.examples.length ? { example: q.type === 'number' ? Number(q.examples[0]) : q.type === 'boolean' ? q.examples[0] === 'true' : q.examples[0] } : {}),
      })),
    ];

    const responses: Record<string, Record<string, unknown>> = {};
    const statusCodes = Object.keys(ep.statuses);
    if (statusCodes.length === 0) {
      responses['200'] = { description: 'Observed response' };
    } else {
      for (const code of statusCodes) {
        const isOk = code.startsWith('2');
        responses[code] = {
          description: isOk ? 'Successful response' : `HTTP ${code} response`,
          ...(isOk && ep.responseSchema
            ? {
                content: {
                  [ep.responseMime ?? 'application/json']: {
                    schema: schemaToOpenApi(ep.responseSchema),
                  },
                },
              }
            : {}),
        };
      }
    }

    const op: Record<string, unknown> = {
      operationId: ep.id.replace(/\./g, '_'),
      summary: ep.description,
      tags: [ep.resource],
      ...(parameters.length ? { parameters } : {}),
      ...(ep.requestSchema && !['GET', 'HEAD'].includes(ep.method)
        ? {
            requestBody: {
              required: true,
              content: {
                [ep.requestMime ?? 'application/json']: {
                  schema: schemaToOpenApi(ep.requestSchema),
                },
              },
            },
          }
        : {}),
      responses,
      ...(ep.isAuthEndpoint ? { security: [] } : {}),
      'x-surveyor-protocol': ep.protocol,
      'x-surveyor-confidence': { level: ep.trace.level, score: ep.trace.confidence, reason: ep.trace.reason },
      ...(ep.pagination ? { 'x-surveyor-pagination': ep.pagination } : {}),
      ...(ep.rateLimit ? { 'x-surveyor-rate-limit': ep.rateLimit } : {}),
      ...(ep.odooModel ? { 'x-surveyor-odoo': { model: ep.odooModel, method: ep.odooMethod } } : {}),
      ...(ep.graphqlOperation ? { 'x-surveyor-graphql': { operation: ep.graphqlOperation, query: ep.graphqlQuery } } : {}),
    };

    pathItem[methodKey] = op;
  }

  return {
    openapi: '3.1.0',
    info: {
      title: `${blueprint.serviceName} API`,
      version: '1.0.0',
      description: `Generated by Surveyor Forge from ${blueprint.source.adapter} recording (schema v${blueprint.source.schemaVersion}, ${blueprint.source.totalEndpoints} endpoints).`,
    },
    servers: blueprint.hosts.map((h) => ({ url: h.baseUrl, description: h.host })),
    tags: [...tagsSet].sort().map((name) => ({ name })),
    ...(security.length ? { security } : {}),
    components: {
      securitySchemes,
    },
    paths,
    'x-surveyor-auth-recipe': blueprint.auth,
    'x-surveyor-flows': blueprint.flows,
  };
}

export class OpenApiTarget implements GeneratorTarget {
  readonly name = 'openapi';
  readonly description = 'Generate an OpenAPI 3.1.0 specification with x-surveyor behavioral extensions.';

  generate(blueprint: Blueprint): GeneratedFile[] {
    return [
      {
        path: 'openapi.json',
        content: `${JSON.stringify(buildOpenApiSpec(blueprint), null, 2)}\n`,
        overwrite: true,
      },
      { path: 'AUTH.md', content: renderAuthMarkdown(blueprint), overwrite: true },
      { path: 'BLUEPRINT.md', content: renderBlueprintMarkdown(blueprint), overwrite: true },
    ];
  }
}
