// Access tokens of the users: OAuth2 client credentials grant, i.e.
//   curl -d grant_type=client_credentials -d client_id=... -d client_secret=... <token URL>
// Everything here lives in memory only.
import { createHash } from 'node:crypto';
import { ToolError, causeOf } from './errors.ts';

export interface Credentials {
    clientId: string;
    clientSecret: string;
}

const LOGIN_TIMEOUT_MS = 30_000;
/** Renew a token this long before it expires. */
const MARGIN_MS = 30_000;
/** Users choose the lifetime of their tokens; do not keep them longer than this. */
const MAX_AGE_MS = 60 * 60_000;

/**
 * Tokens are found by a hash of the client ID and the secret together. So the
 * secret is not kept, and knowing only the ID of a client never gives its token.
 */
export function cacheKey({ clientId, clientSecret }: Credentials): string {
    return createHash('sha256').update(JSON.stringify([clientId, clientSecret])).digest('base64');
}

export class TokenStore {
    private readonly tokenUrl: string;
    private readonly tokens = new Map<string, { value: string; expiresAt: number }>();
    private readonly pending = new Map<string, Promise<string>>();

    constructor(tokenUrl: string) {
        this.tokenUrl = tokenUrl;
        setInterval(() => {
            const now = Date.now();
            for (const [key, token] of this.tokens) if (token.expiresAt <= now) this.tokens.delete(key);
        }, 60_000).unref();
    }

    async get(credentials: Credentials): Promise<string> {
        const key = cacheKey(credentials);
        const cached = this.tokens.get(key);
        if (cached && Date.now() < cached.expiresAt) return cached.value;
        // Parallel calls of one user share one login.
        let login = this.pending.get(key);
        if (!login) {
            login = this.login(key, credentials).finally(() => this.pending.delete(key));
            this.pending.set(key, login);
        }
        return login;
    }

    /** Forgets a token the API rejected, unless it was renewed meanwhile. */
    reject(credentials: Credentials, token: string): void {
        const key = cacheKey(credentials);
        if (this.tokens.get(key)?.value === token) this.tokens.delete(key);
    }

    private async login(key: string, { clientId, clientSecret }: Credentials): Promise<string> {
        const res = await fetch(this.tokenUrl, {
            method: 'POST',
            body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
            redirect: 'error', // never send the secret to another host
            signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
        }).catch((err: Error) => {
            throw new ToolError(`Cannot reach the Torizon Cloud login server: ${causeOf(err)}`);
        });
        const body: any = await res.json().catch(() => null);
        if (!res.ok || typeof body?.access_token !== 'string') {
            const why = typeof body?.error === 'string' ? ` ${body.error.slice(0, 64)}` : '';
            throw new ToolError(`Torizon Cloud login failed: HTTP ${res.status}${why}. Check the client ID and secret.`);
        }
        const lifetime = Number(body.expires_in ?? 60) * 1000 - MARGIN_MS;
        if (lifetime > 0) this.tokens.set(key, { value: body.access_token, expiresAt: Date.now() + Math.min(lifetime, MAX_AGE_MS) });
        return body.access_token;
    }
}
