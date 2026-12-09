/**
 * Minimal Apify proxy-configuration shapes we rely on.
 */
export interface ProxyOptions {
    getProxyUrl: () => Promise<string | undefined>;
}

/** Build a proxy-options object for a client from an Apify ProxyConfiguration. */
export function proxyFromConfiguration(
    config: { newUrl: () => Promise<string | undefined> } | null | undefined,
): ProxyOptions | null {
    if (!config) return null;
    return {
        getProxyUrl: async () => {
            try {
                return await config.newUrl();
            } catch {
                return undefined;
            }
        },
    };
}
