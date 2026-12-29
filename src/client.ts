// HTTP client of the Torizon Cloud API. It holds no user state: the credentials come with each call.
import { setTimeout as sleep } from 'node:timers/promises';
import { ToolError, causeOf } from './errors.ts';
import type { ToolDefinition } from './spec.ts';
import type { Credentials, TokenStore } from './tokens.ts';

const REQUEST_TIMEOUT_MS = 60_000;
/** Longer waits are reported to the model instead of blocking the call. */
const MAX_RETRY_WAIT_S = 30;
const MAX_RETRIES = 2;

type Args = Record<string, unknown>;

export class TorizonClient {
    private readonly apiUrl: string;
    private readonly tokens: TokenStore;

    constructor(apiUrl: string, tokens: TokenStore) {
        this.apiUrl = apiUrl;
        this.tokens = tokens;
    }

    async call(credentials: Credentials, tool: ToolDefinition, args: Args, signal?: AbortSignal): Promise<string> {
        const url = buildUrl(this.apiUrl, tool, args);
        const headers: Record<string, string> = { accept: 'application/json' };
        let body: string | undefined;
        if (tool.hasJsonBody) {
            headers['content-type'] = 'application/json';
            body = JSON.stringify(buildBody(tool, args));
        }

        let renewed = false;
        for (let retries = 0; ;) {
            const token = await this.tokens.get(credentials);
            const res = await fetch(url, {
                method: tool.method,
                headers: { ...headers, authorization: `Bearer ${token}` },
                body,
                redirect: 'error',
                signal: AbortSignal.any([AbortSignal.timeout(REQUEST_TIMEOUT_MS), ...(signal ? [signal] : [])]),
            }).catch((err: Error) => { throw requestError(tool, err); });
            const text = await res.text().catch((err: Error) => { throw requestError(tool, err); });
            if (res.ok) return text || 'Done (the API returned no content).';

            if (res.status === 401 && !renewed) {
                renewed = true;
                this.tokens.reject(credentials, token);
                continue;
            }
            // The API answers 420 when rate limited; the request was not processed.
            if (res.status === 420 || res.status === 429) {
                const wait = Number(res.headers.get('retry-after') ?? 1);
                if (retries < MAX_RETRIES && wait <= MAX_RETRY_WAIT_S) {
                    retries++;
                    await sleep(wait * 1000, undefined, { signal });
                    continue;
                }
                throw new ToolError(`Rate limited by Torizon Cloud. Try again in ${wait} s.`);
            }
            throw new ToolError(`Torizon Cloud answered HTTP ${res.status} ${res.statusText}: ${text.slice(0, 2000) || '(no details)'}`);
        }
    }
}

function requestError(tool: ToolDefinition, err: Error): ToolError {
    const hint = tool.access === 'read' ? '' : ' The change may or may not have been applied: check before trying again.';
    return new ToolError(`Request to Torizon Cloud failed: ${causeOf(err)}.${hint}`);
}

function buildUrl(apiUrl: string, tool: ToolDefinition, args: Args): URL {
    const path = tool.path.replace(/\{([^}]+)\}/g, (_, name: string) => {
        const value = String(args[name] ?? '');
        // These would change which endpoint is called, even when encoded.
        if (value === '' || value === '.' || value === '..') throw new ToolError(`Invalid ${name}: "${value}"`);
        return encodeURIComponent(value);
    });
    const url = new URL(apiUrl + path);
    for (const name of tool.queryArgs) {
        const value = argument(tool, args, name);
        if (value === undefined) continue;
        for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(name, String(item));
    }
    return url;
}

function buildBody(tool: ToolDefinition, args: Args): unknown {
    if (tool.bodyArg) return args[tool.bodyArg];
    return Object.fromEntries(tool.bodyArgs
        .map(name => [name, argument(tool, args, name)] as const)
        .filter(([, value]) => value !== undefined));
}

function argument(tool: ToolDefinition, args: Args, name: string): unknown {
    const value = args[name];
    if (typeof value !== 'string' || !tool.timeArgs.includes(name)) return value;
    const ms = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
    if (Number.isNaN(ms)) throw new ToolError(`Invalid ${name}: "${value}" is neither epoch milliseconds nor an ISO 8601 date-time`);
    return ms;
}
