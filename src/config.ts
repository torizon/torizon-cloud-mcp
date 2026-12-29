export interface Config {
    port: number;
    /** null: plain HTTP, for local use or behind a reverse proxy that does TLS. */
    tls: { certPath: string; keyPath: string } | null;
    apiUrl: string;
    tokenUrl: string;
    /** Requests per minute per client IP; 0 = no limit. */
    rateLimitPerMin: number;
}

/** The secrets of the users and their tokens must not travel in clear text. */
function secureUrl(name: string, value: string): string {
    const url = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !local) throw new Error(`${name} must be an https URL`);
    return value.replace(/\/+$/, '');
}

function count(name: string, value: string): number {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a number, not "${value}"`);
    return n;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
    return {
        port: count('PORT', env.PORT || '8093'),
        tls: env.INSECURE_HTTP === 'true' ? null : {
            // Public TLS certificate of this server, from the lego service.
            certPath: env.CERT_PATH || '/certs/certificates/torizon.app.br.crt',
            keyPath: env.KEY_PATH || '/certs/certificates/torizon.app.br.key',
        },
        apiUrl: secureUrl('TORIZON_API_URL', env.TORIZON_API_URL || 'https://app.torizon.io/api/v2'),
        tokenUrl: secureUrl('TORIZON_TOKEN_URL', env.TORIZON_TOKEN_URL ||
            'https://kc.torizon.io/auth/realms/ota-users/protocol/openid-connect/token'),
        rateLimitPerMin: count('RATE_LIMIT_PER_MIN', env.RATE_LIMIT_PER_MIN || '120'),
    };
}
