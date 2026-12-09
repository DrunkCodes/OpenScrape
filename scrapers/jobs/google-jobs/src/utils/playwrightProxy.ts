/** Parse proxy URL for Playwright launch/context options. */

export interface PlaywrightProxyOptions {
    server: string;
    username?: string;
    password?: string;
}

export function parseProxyUrlForPlaywright(proxyUrl?: string): PlaywrightProxyOptions | undefined {
    if (!proxyUrl?.trim()) return undefined;
    try {
        const parsed = new URL(proxyUrl);
        return {
            server: `${parsed.protocol}//${parsed.hostname}:${parsed.port || '80'}`,
            username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
            password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
        };
    } catch {
        return { server: proxyUrl };
    }
}