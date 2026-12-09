import type { ActorInput, NormalizedInput, ProxyConfigurationInput, SearchMode } from './types.js';

const DEFAULT_PROXY: ProxyConfigurationInput = {
    useApifyProxy: true,
    apifyProxyGroups: ['RESIDENTIAL'],
    apifyProxyCountry: 'US',
};

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && String(v).trim() !== '') : [];
}

function inferSearchMode(
    explicit: SearchMode | undefined,
    urlValues: string[],
    keywordValues: string[],
): SearchMode {
    if (explicit) return explicit;
    if (keywordValues.length) return 'keyword';
    if (urlValues.length) return 'url';
    return 'keyword';
}

function resolveFindContacts(raw: ActorInput): boolean {
    if (raw.findContacts === true) return true;
    if (raw.findContacts === false) return false;
    if (raw.enableEnrichment === true || raw.discoverContactsOnWeb === true) return true;
    return false;
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const profileUrls = arr(rawInput.profileUrls);
    const keywords = arr(rawInput.keywords);
    const searchMode = inferSearchMode(rawInput.searchMode, profileUrls, keywords);

    const proxyConfiguration = rawInput.proxyConfiguration?.proxyUrls?.length
        ? rawInput.proxyConfiguration
        : {
              useApifyProxy: rawInput.proxyConfiguration?.useApifyProxy !== false,
              apifyProxyGroups: ['RESIDENTIAL'] as string[],
              apifyProxyCountry: rawInput.proxyConfiguration?.apifyProxyCountry ?? DEFAULT_PROXY.apifyProxyCountry,
          };

    return {
        ...rawInput,
        proxyConfiguration,
        searchMode,
        profileUrls,
        keywords,
        location: (rawInput.location ?? '').trim(),
        title: (rawInput.title ?? '').trim(),
        currentCompany: (rawInput.currentCompany ?? '').trim(),
        pastCompany: (rawInput.pastCompany ?? '').trim(),
        industry: (rawInput.industry ?? '').trim(),
        school: (rawInput.school ?? '').trim(),
        profilesPerQuery: clamp(rawInput.profilesPerQuery ?? rawInput.maxItems ?? 25, 1, 1000),

        serpProvider: rawInput.serpProvider ?? 'native',
        serpApiKey: (rawInput.serpApiKey ?? process.env.SERPAPI_KEY ?? '').trim(),

        findContacts: resolveFindContacts(rawInput),

        maxItems: clamp(rawInput.maxItems ?? 1000, 1, 100000),
        includeRaw: rawInput.includeRaw === true,
    };
}