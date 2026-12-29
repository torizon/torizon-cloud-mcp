import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { TorizonClient } from './client.ts';
import { readConfig } from './config.ts';
import { createServer, readCredentials } from './server.ts';
import { TokenStore } from './tokens.ts';

const config = readConfig();
const client = new TorizonClient(config.apiUrl, new TokenStore(config.tokenUrl));

const mcp = createMcpHandler(
    ({ requestInfo }) => createServer(client, readCredentials(requestInfo?.headers)),
    { onerror: err => console.error(`MCP: ${err.message}`) },
);
const handleMcp = toNodeHandler(mcp);

// Fixed one-minute window per IP.
const hits = new Map<string, { count: number; resetAt: number }>();

function limited(ip: string): boolean {
    if (config.rateLimitPerMin === 0) return false;
    const now = Date.now();
    let h = hits.get(ip);
    if (!h || h.resetAt <= now) {
        h = { count: 0, resetAt: now + 60_000 };
        hits.set(ip, h);
    }
    return ++h.count > config.rateLimitPerMin;
}

setInterval(() => {
    const now = Date.now();
    for (const [ip, h] of hits) if (h.resetAt <= now) hits.delete(ip);
}, 60_000).unref();

function fail(res: http.ServerResponse, code: number, message: string): void {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: message }));
}

function onRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const path = (req.url ?? '/').split('?')[0]!.replace(/\/+$/, '');
    if (path === '/health') return void res.end('ok');
    if (path !== '/mcp') return fail(res, 404, 'The MCP endpoint is /mcp');
    if (limited(req.socket.remoteAddress ?? 'unknown')) {
        res.setHeader('retry-after', '60');
        return fail(res, 429, `More than ${config.rateLimitPerMin} requests per minute`);
    }
    Promise.resolve(handleMcp(req, res)).catch((err: Error) => {
        console.error(`HTTP: ${err.message}`);
        if (!res.headersSent) fail(res, 500, 'Internal error');
        else res.destroy();
    });
}

function listen(): http.Server | https.Server {
    const { tls } = config;
    if (!tls) return http.createServer(onRequest);
    const certificate = () => ({ cert: readFileSync(tls.certPath), key: readFileSync(tls.keyPath) });
    const server = https.createServer(certificate(), onRequest);
    // Certbot renews the files while the server runs.
    setInterval(() => {
        try {
            server.setSecureContext(certificate());
        } catch (err) {
            console.error(`Cannot reload the TLS certificate: ${(err as Error).message}`);
        }
    }, 12 * 60 * 60_000).unref();
    return server;
}

const server = listen();
server.listen(config.port, () => {
    const { port } = server.address() as AddressInfo;
    console.log(`Torizon Cloud MCP on ${config.tls ? 'https' : 'http'}://localhost:${port}/mcp`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
        server.close(() => process.exit(0));
        server.closeIdleConnections();
        setTimeout(() => process.exit(0), 5000).unref();
    });
}
