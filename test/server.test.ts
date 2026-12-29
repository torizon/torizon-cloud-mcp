// Runs the real server over HTTP, with a mock Torizon Cloud behind it.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const UUID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const SECRETS: Record<string, string> = { ana: 'ana-s3cret', bob: 'bob-s3cret' };

interface Seen { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }
type Reply = { status?: number; headers?: Record<string, string>; body?: string };

let api: http.Server;
let base: string;
let seen: Seen[];
let logins: string[];
let reply: (req: Seen) => Reply;
let clients: Client[] = [];
let child: ChildProcess;
let output = '';
let url: string;

before(async () => {
    api = http.createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const body = Buffer.concat(chunks).toString();
        if (req.url === '/token') {
            logins.push(body);
            const form = new URLSearchParams(body);
            const user = form.get('client_id')!;
            const ok = SECRETS[user] !== undefined && form.get('client_secret') === SECRETS[user];
            res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
            res.end(JSON.stringify(ok ? { access_token: `${user}-token-${logins.length}`, expires_in: 300 } : { error: 'invalid_client' }));
            return;
        }
        const request = { method: req.method!, url: req.url!, headers: req.headers, body };
        seen.push(request);
        const r = reply(request);
        res.writeHead(r.status ?? 200, r.headers);
        res.end(r.body ?? '{}');
    });
    await new Promise<void>(done => api.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

/** Starts the server and resolves with its /mcp URL. */
async function start(env: Record<string, string> = {}): Promise<{ child: ChildProcess; url: string }> {
    const child = spawn(process.execPath, [new URL('../src/index.ts', import.meta.url).pathname], {
        env: { PORT: '0', INSECURE_HTTP: 'true', TORIZON_API_URL: `${base}/api/v2`, TORIZON_TOKEN_URL: `${base}/token`, RATE_LIMIT_PER_MIN: '0', ...env },
    });
    child.stderr!.on('data', d => { output += d; });
    const url = await new Promise<string>((resolve, reject) => {
        child.on('exit', code => reject(new Error(`exit ${code}: ${output}`)));
        child.stdout!.on('data', d => {
            output += d;
            const m = /(http\S+)/.exec(String(d));
            if (m) resolve(m[1]!);
        });
    });
    return { child, url };
}

// A new server per test: no token is left from the one before.
beforeEach(async () => {
    seen = []; logins = []; output = ''; reply = () => ({});
    ({ child, url } = await start());
});
afterEach(async () => {
    await Promise.all(clients.map(c => c.close()));
    clients = [];
    const exit = once(child, 'exit');
    child.kill();
    await exit;
    // Whatever happened in the test, no secret and no token was logged.
    assert.doesNotMatch(output, /s3cret|-token-/);
});
after(() => { api.close(); });

const as = (user: string, secret = SECRETS[user]!) => ({ 'X-Torizon-Client-Id': user, 'X-Torizon-Client-Secret': secret });

async function connect(headers: Record<string, string> = as('ana'), to = url): Promise<Client> {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(to), { requestInit: { headers } }));
    clients.push(client);
    return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args });
    return { isError: result.isError ?? false, text: (result.content as { text: string }[])[0]!.text };
}

test('all tools are there, and the destructive ones are marked', async () => {
    const { tools } = await (await connect()).listTools();
    assert.equal(tools.length, 57);
    const hints = (name: string) => tools.find(t => t.name === name)!.annotations!;
    assert.equal(hints('launch_update').destructiveHint, true);
    assert.equal(hints('delete_device').destructiveHint, true);
    assert.equal(hints('list_devices').readOnlyHint, true);
    assert.equal(hints('set_device_name').readOnlyHint, false);
});

test('each user gets only their own token, also in parallel', async () => {
    reply = r => ({ body: JSON.stringify(r.headers.authorization!.split(' ')[1]!.split('-')[0]) });
    const [ana, bob] = await Promise.all([connect(as('ana')), connect(as('bob'))]);
    const jobs = Array.from({ length: 20 }, (_, i) => i % 2 ? ['ana', ana] as const : ['bob', bob] as const);
    await Promise.all(jobs.map(async ([user, client]) => {
        assert.equal((await call(client, 'list_lockboxes')).text, `"${user}"`);
    }));
    assert.equal(logins.length, 2);
});

test('the client ID of someone who is logged in is worth nothing without the secret', async () => {
    await call(await connect(as('ana')), 'list_lockboxes');
    assert.equal(seen.length, 1);
    for (const headers of [as('ana', 'guess'), as('ana', SECRETS.bob), { 'X-Torizon-Client-Id': 'ana' }]) {
        assert.ok((await call(await connect(headers), 'list_lockboxes')).isError);
    }
    assert.equal(seen.length, 1);
});

test('logs in once, and sends arrays as repeated parameters', async () => {
    reply = () => ({ body: '{"total":0,"values":[]}' });
    const client = await connect();
    const results = await Promise.all([
        call(client, 'list_devices', { tags: ['env=prod', 'site=A B'], limit: 5, hibernated: false }),
        call(client, 'list_fleets'),
    ]);
    assert.deepEqual(results[0], { isError: false, text: '{"total":0,"values":[]}' });
    assert.equal(logins.length, 1);
    const devices = seen.find(s => s.url.startsWith('/api/v2/devices'))!;
    assert.equal(devices.headers.authorization, 'Bearer ana-token-1');
    const query = new URL(devices.url, base).searchParams;
    assert.deepEqual(query.getAll('tags'), ['env=prod', 'site=A B']);
    assert.equal(query.get('limit'), '5');
    assert.equal(query.get('hibernated'), 'false');
});

test('renews a rejected token once', async () => {
    reply = r => r.headers.authorization === 'Bearer ana-token-1' ? { status: 401 } : { body: '"ok"' };
    assert.equal((await call(await connect(), 'list_lockboxes')).text, '"ok"');
    reply = () => ({ status: 401, body: 'nope' });
    const failed = await call(await connect(), 'list_lockboxes');
    assert.ok(failed.isError);
    assert.match(failed.text, /HTTP 401.*nope/);
});

test('waits out a short rate limit (HTTP 420), reports a long one', async () => {
    reply = () => seen.length === 1 ? { status: 420, headers: { 'retry-after': '0' } } : { body: '"ok"' };
    const client = await connect();
    assert.equal((await call(client, 'list_lockboxes')).text, '"ok"');
    reply = () => ({ status: 420, headers: { 'retry-after': '900' } });
    assert.match((await call(client, 'list_lockboxes')).text, /Try again in 900 s/);
});

test('metrics accept ISO dates and epoch milliseconds', async () => {
    const client = await connect();
    await call(client, 'get_device_metrics', { deviceUuid: UUID, metric: ['cpu'], from: '2026-01-01T00:00:00Z', to: 1767312000000 });
    const query = new URL(seen[0]!.url, base).searchParams;
    assert.equal(query.get('from'), String(Date.UTC(2026, 0, 1)));
    assert.equal(query.get('to'), '1767312000000');
    await call(client, 'get_fleet_metrics_report', { fleetId: UUID, metrics: ['cpu'], from: '2026-01-01', to: 1767312000000, totalBuckets: 3 });
    assert.deepEqual(JSON.parse(seen[1]!.body), { metrics: ['cpu'], from: Date.UTC(2026, 0, 1), to: 1767312000000, totalBuckets: 3 });
    assert.ok((await call(client, 'get_device_metrics', { deviceUuid: UUID, metric: ['cpu'], from: 'yesterday', to: 1 })).isError);
    assert.equal(seen.length, 2);
});

test('JSON bodies: objects, arrays and maps', async () => {
    const client = await connect();
    await call(client, 'launch_update', { packageIds: ['app-1.0'], devices: [UUID] });
    await call(client, 'remove_fleet_devices', { fleetId: UUID, deviceUuids: [UUID] });
    await call(client, 'update_device_tags', { deviceUuid: UUID, tags: { env: 'prod', old: null } });
    assert.deepEqual(seen.map(s => [s.method, s.url, JSON.parse(s.body)]), [
        ['POST', '/api/v2/updates', { packageIds: ['app-1.0'], devices: [UUID] }],
        ['DELETE', `/api/v2/fleets/${UUID}/devices`, [UUID]],
        ['PATCH', `/api/v2/devices/tags/${UUID}`, { env: 'prod', old: null }],
    ]);
});

test('bad arguments never reach the API', async () => {
    const client = await connect();
    for (const [name, args] of [
        ['get_device', { deviceUuid: 'not-a-uuid' }],
        ['get_device', {}],
        ['list_devices', { nmae: 'typo' }],
        ['delete_lockbox', { lockbox_name: '..' }],
        ['delete_lockbox', { lockbox_name: '' }],
    ] as const) assert.ok((await call(client, name, args)).isError, `${name} ${JSON.stringify(args)}`);
    assert.equal(seen.length, 0);
    await call(client, 'delete_lockbox', { lockbox_name: 'a/../b?x' });
    assert.equal(seen[0]!.url, '/api/v2/lockboxes/a%2F..%2Fb%3Fx');
});

test('credentials: missing or wrong', async () => {
    const none = await call(await connect({}), 'list_fleets');
    assert.ok(none.isError);
    assert.match(none.text, /X-Torizon-Client-Id/);
    assert.equal(logins.length, 0);
    const wrong = await call(await connect(as('ana', 'wrong-one')), 'list_fleets');
    assert.match(wrong.text, /login failed: HTTP 401 invalid_client/);
    assert.doesNotMatch(wrong.text, /wrong-one/);
});

test('serves only /mcp and /health, and limits requests per IP', async () => {
    const other = await start({ RATE_LIMIT_PER_MIN: '2' });
    try {
        const root = other.url.replace('/mcp', '');
        assert.equal((await fetch(`${root}/health`)).status, 200);
        assert.equal((await fetch(`${root}/devices`)).status, 404);
        const statuses = [];
        for (let i = 0; i < 3; i++) statuses.push((await fetch(other.url, { method: 'POST', body: '{}' })).status);
        assert.equal(statuses[2], 429);
        assert.ok(!statuses.slice(0, 2).includes(429));
    } finally {
        other.child.kill();
    }
});

test('long results are cut, and say so', async () => {
    reply = () => ({ body: 'x'.repeat(100_000) });
    const { text } = await call(await connect(), 'list_packages');
    assert.ok(text.length < 61_000);
    assert.match(text, /Truncated: 60000 of 100000/);
});
