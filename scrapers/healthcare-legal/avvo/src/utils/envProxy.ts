// ============================================================================
// Env Proxy - Owner-side proxy configuration from environment variables
// ============================================================================

import type { ProxyConfig } from '../types.js';

/**
 * Read proxy settings from env vars (owner-side configuration, .env locally).
 * Returns null when not configured.
 */
export function readProxyEnv(): ProxyConfig | null {
    const host = process.env.PROXY_HOST?.trim();
    const port = process.env.PROXY_PORT?.trim();
    if (!host || !port) return null;

    return {
        host,
        port,
        username: process.env.PROXY_USERNAME?.trim() ?? '',
        password: process.env.PROXY_PASSWORD?.trim() ?? '',
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || 'us',
        poolSize: Number.parseInt(process.env.PROXY_POOL_SIZE ?? '8', 10) || 8,
    };
}

/** Human-readable routing description — credentials never appear. */
export function describeProxyRouting(config: ProxyConfig): string {
    return `Proxy configured (country: ${config.country})`;
}
