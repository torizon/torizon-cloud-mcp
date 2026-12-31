import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXCLUDED, OPERATIONS } from '../src/operations.ts';
import { buildTools, loadSpec, specOperations } from '../src/spec.ts';

const tools = buildTools();
const tool = (name: string) => tools.find(t => t.tool === name)!;

test('every operation of the spec is a tool or excluded on purpose', () => {
    const known = [...Object.keys(OPERATIONS), ...Object.keys(EXCLUDED)].sort();
    assert.deepEqual(known, [...specOperations(loadSpec()).keys()].sort());
});

test('names are unique and valid, descriptions and schemas are complete', () => {
    assert.equal(new Set(tools.map(t => t.tool)).size, tools.length);
    for (const t of tools) {
        assert.match(t.tool, /^[a-z_]{1,64}$/);
        assert.ok(t.description, `${t.tool} has no description`);
        assert.doesNotMatch(t.description, /\]\(#\//, `${t.tool} links to the Swagger page`);
        assert.doesNotMatch(JSON.stringify(t.inputSchema), /\$ref/, `${t.tool} has a $ref`);
        for (const name of Object.keys(t.inputSchema.properties)) assert.match(name, /^[a-zA-Z0-9_.-]{1,64}$/);
    }
});

test('descriptions fit in 400 bytes: kochlos cuts the rest', () => {
    const long = tools.filter(t => Buffer.byteLength(t.description) > 400).map(t => t.tool);
    assert.deepEqual(long, [], 'write a shorter `description` in src/operations.ts');
});

test('operations that are not plain reads are never marked as read', () => {
    const reads = tools.filter(t => t.access === 'read' && t.method !== 'GET').map(t => t.tool);
    assert.deepEqual(reads, ['get_fleet_metric_outliers', 'get_fleet_metrics_report']);
    for (const name of ['refresh_external_package_source', 'get_provisioning_token']) assert.equal(tool(name).access, 'write');
    for (const t of tools.filter(t => t.method === 'DELETE')) assert.equal(t.access, 'destructive', t.tool);
});

test('oneOf bodies are flattened', () => {
    const { properties, required } = tool('get_fleet_metrics_report').inputSchema;
    assert.deepEqual(Object.keys(properties), ['fleetId', 'metrics', 'from', 'to', 'datapointCount', 'totalBuckets']);
    assert.deepEqual(required, ['fleetId', 'metrics', 'from', 'to']);
});

test('nothing depends on the disk of the server', () => {
    for (const key of ['POST /devices', 'POST /packages']) assert.ok(EXCLUDED[key]);
    for (const t of tools) assert.doesNotMatch(Object.keys(t.inputSchema.properties).join(), /path/i, t.tool);
});

test('a null tag value stays allowed: it deletes the tag', () => {
    assert.deepEqual(tool('update_device_tags').inputSchema.properties.tags.additionalProperties.type, ['string', 'null']);
});
