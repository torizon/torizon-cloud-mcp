// Turns the operations of the OpenAPI spec into tool definitions.
import { readFileSync } from 'node:fs';
import { OPERATIONS, type Operation } from './operations.ts';

export type Schema = Record<string, any>;

interface Parameter {
    name: string;
    in: 'path' | 'query' | 'header';
    required?: boolean;
    deprecated?: boolean;
    description?: string;
    schema: Schema;
}

interface SpecOperation {
    operationId: string;
    summary?: string;
    description?: string;
    parameters?: Parameter[];
    requestBody?: { required?: boolean; content: Record<string, { schema: Schema }> };
}

interface Spec {
    paths: Record<string, Record<string, SpecOperation>>;
    components: { schemas: Record<string, Schema> };
}

export interface ToolDefinition extends Operation {
    method: string;
    path: string;
    description: string;
    inputSchema: Schema;
    pathArgs: string[];
    queryArgs: string[];
    /** Arguments sent as properties of a JSON body. */
    bodyArgs: string[];
    hasJsonBody: boolean;
    /** Arguments that take a time, sent as epoch milliseconds. */
    timeArgs: string[];
}

export function loadSpec(): Spec {
    return JSON.parse(readFileSync(new URL('../openapi/torizon-2.0.json', import.meta.url), 'utf8'));
}

export function specOperations(spec: Spec): Map<string, SpecOperation> {
    const all = new Map<string, SpecOperation>();
    for (const [path, item] of Object.entries(spec.paths)) {
        for (const [method, operation] of Object.entries(item)) all.set(`${method.toUpperCase()} ${path}`, operation);
    }
    return all;
}

/** Inlines $refs and drops what only code generators need. */
function resolve(spec: Spec, node: any): any {
    if (Array.isArray(node)) return node.map(n => resolve(spec, n));
    if (node === null || typeof node !== 'object') return node;
    if (typeof node.$ref === 'string') {
        const name = node.$ref.replace('#/components/schemas/', '');
        const target = spec.components.schemas[name];
        if (!target) throw new Error(`Unknown schema ${node.$ref}`);
        return resolve(spec, target);
    }
    const out: Schema = {};
    for (const [key, value] of Object.entries(node)) {
        if (key === 'title' && typeof value === 'string') continue;
        if (key === 'format' && (value === 'int32' || value === 'int64')) continue;
        out[key] = resolve(spec, value);
    }
    return out;
}

/** A query parameter that is null is one that is not sent, so null is not offered. */
function withoutNull(schema: Schema): Schema {
    if (Array.isArray(schema.type)) return { ...schema, type: schema.type.find((t: string) => t !== 'null') };
    if (Array.isArray(schema.anyOf)) {
        const rest = schema.anyOf.filter((s: Schema) => s.type !== 'null');
        if (rest.length === 1) return rest[0];
    }
    return schema;
}

/** Flattens a `oneOf` of objects: tool inputs must be one plain object. */
function objectBody(schema: Schema): { properties: Record<string, Schema>; required: string[] } {
    if (!schema.oneOf) return { properties: schema.properties ?? {}, required: schema.required ?? [] };
    const variants = schema.oneOf.map(objectBody) as ReturnType<typeof objectBody>[];
    return {
        properties: Object.assign({}, ...variants.map(v => v.properties)),
        required: variants[0]!.required.filter(name => variants.every(v => v.required.includes(name))),
    };
}

const TIME_SCHEMA: Schema = {
    type: ['integer', 'string'],
    description: 'Unix epoch in milliseconds, or an ISO 8601 date-time such as 2026-01-31T12:00:00Z',
};

function describe(spec: Map<string, SpecOperation>, source: SpecOperation, operation: Operation): string {
    const toolByOperationId = new Map<string, string>();
    for (const [key, { tool }] of Object.entries(OPERATIONS)) {
        const id = spec.get(key)?.operationId;
        if (id) toolByOperationId.set(id, tool);
    }
    const texts = operation.description ? [operation.description] : [source.summary, source.description];
    return [...texts, operation.note]
        .map(text => text?.trim())
        .filter(Boolean)
        .join('\n\n')
        // Links between operations of the Swagger page: name the tool instead.
        .replace(/\[([^\]]+)\]\(#\/[^)]*?([^/)]+)\)/g, (_, text, id) => toolByOperationId.get(id) ?? text);
}

function defineTool(spec: Spec, all: Map<string, SpecOperation>, key: string, operation: Operation): ToolDefinition {
    const source = all.get(key);
    if (!source) throw new Error(`${key} is not in the OpenAPI spec`);
    const [method, path] = key.split(' ') as [string, string];

    const properties: Record<string, Schema> = {};
    const required: string[] = [];
    const add = (name: string, schema: Schema, isRequired: boolean) => {
        if (properties[name]) throw new Error(`${key}: two arguments are named ${name}`);
        properties[name] = schema;
        if (isRequired) required.push(name);
    };

    const pathArgs: string[] = [];
    const queryArgs: string[] = [];
    for (const p of source.parameters ?? []) {
        if (p.in === 'header' || p.deprecated) continue;
        (p.in === 'path' ? pathArgs : queryArgs).push(p.name);
        const schema = withoutNull(resolve(spec, p.schema));
        add(p.name, p.description ? { ...schema, description: p.description } : schema, p.required ?? false);
    }

    const bodyArgs: string[] = [];
    const jsonBody = source.requestBody?.content['application/json']?.schema;
    if (jsonBody) {
        const schema = resolve(spec, jsonBody);
        if (operation.bodyArg) {
            add(operation.bodyArg, schema, source.requestBody?.required ?? false);
        } else {
            const body = objectBody(schema);
            for (const [name, s] of Object.entries(body.properties)) {
                bodyArgs.push(name);
                add(name, s, body.required.includes(name));
            }
        }
    }

    const timeArgs = path.startsWith('/device-data/') ? ['from', 'to'].filter(name => properties[name]) : [];
    for (const name of timeArgs) properties[name] = TIME_SCHEMA;

    return {
        ...operation,
        method,
        path,
        description: describe(all, source, operation),
        inputSchema: { type: 'object', properties, required, additionalProperties: false },
        pathArgs,
        queryArgs,
        bodyArgs,
        hasJsonBody: Boolean(jsonBody),
        timeArgs,
    };
}

export function buildTools(spec: Spec = loadSpec()): ToolDefinition[] {
    const all = specOperations(spec);
    return Object.entries(OPERATIONS).map(([key, operation]) => defineTool(spec, all, key, operation));
}
