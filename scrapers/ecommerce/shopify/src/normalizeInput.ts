/**
 * Shopify Real-Time Data Scraper — Input Normalization
 */

import type { ActorInput, NormalizedInput, SearchTaskInput } from './types.js';

export function normalizeInput(raw: ActorInput = {}): NormalizedInput {
    const rawAny = raw as Record<string, unknown>;

    // Feature toggles
    let enableDirectoryBrowse = raw.enableDirectoryBrowse ?? true;
    let enableKeywordSearch = raw.enableKeywordSearch ?? false;
    let enableStoreDetails = raw.enableStoreDetails ?? false;

    // Direct store URLs
    const storeUrls = resolveList(raw.storeUrls || rawAny.urls || rawAny.directUrls);
    if (storeUrls.length > 0 && !raw.enableStoreDetails && !raw.enableDirectoryBrowse && !raw.enableKeywordSearch) {
        enableStoreDetails = true;
        enableDirectoryBrowse = false;
    }

    // Build search tasks
    const searchTasks: Required<SearchTaskInput>[] = [];

    if (Array.isArray(raw.searchTasks) && raw.searchTasks.length > 0) {
        for (const t of raw.searchTasks) {
            const niche = str(t.niche) || '';
            const keyword = str(t.keyword) || '';
            const country = str(t.country) || '';
            const maxResults = num(t.maxResults, 10);
            if (niche || keyword || country) {
                searchTasks.push({ niche, keyword, country, maxResults });
            }
        }
    }

    // Legacy / simple inputs fallback
    const niches = resolveList(raw.niches || rawAny.niche || rawAny.categories || rawAny.category);
    const keywords = resolveList(raw.keywords || rawAny.keyword || rawAny.queries || rawAny.searchQueries);
    const globalCountry = str(raw.country || rawAny.location) || '';
    const maxResultsPerTask = num(raw.maxResultsPerTask || rawAny.placesPerQuery, 10);

    if (niches.length > 0 && searchTasks.length === 0) {
        for (const n of niches) {
            searchTasks.push({ niche: n, keyword: '', country: globalCountry, maxResults: maxResultsPerTask });
        }
    } else if (keywords.length > 0 && searchTasks.length === 0) {
        enableKeywordSearch = true;
        for (const k of keywords) {
            searchTasks.push({ niche: '', keyword: k, country: globalCountry, maxResults: maxResultsPerTask });
        }
    }

    // Default task if search enabled but tasks empty
    if (searchTasks.length === 0 && !enableStoreDetails) {
        searchTasks.push({ niche: 'clothing', keyword: '', country: '', maxResults: 10 });
    }

    // Lead details toggle
    // If enableLeadDetails is true, turn on contact and social enrichment
    const enableLeadDetails = raw.enableLeadDetails ?? true;
    const enrichSocials = raw.enrichSocials ?? enableLeadDetails;
    const enrichContact = raw.enrichContact ?? enableLeadDetails;
    const enrichThemeApps = raw.enrichThemeApps ?? false;
    const enrichCatalogIntel = raw.enrichCatalogIntel ?? false;

    // Webhooks
    const webhookUrl = str(raw.webhookUrl) || '';
    const webhookFormat = raw.webhookFormat === 'slack' ? 'slack' : 'json';

    // The run's total is driven entirely by what the user asked for: the sum of
    // each task's `maxResults`, plus one per directly supplied store URL. There
    // is no separate global cap to keep in sync.
    const taskTotal = searchTasks.reduce((sum, task) => sum + task.maxResults, 0);
    const directTotal = enableStoreDetails ? storeUrls.length : 0;
    const maxItems = Math.max(1, taskTotal + directTotal);

    return {
        enableDirectoryBrowse,
        enableKeywordSearch,
        enableStoreDetails,
        searchTasks,
        storeUrls,
        enableLeadDetails,
        enrichSocials,
        enrichContact,
        enrichThemeApps,
        enrichCatalogIntel,
        maxResultsPerTask,
        maxItems,
        webhookUrl,
        webhookFormat,
    };
}

function resolveList(v: unknown): string[] {
    if (Array.isArray(v)) {
        return v.map(String).map((s) => s.trim()).filter(Boolean);
    }
    if (typeof v === 'string' && v.trim()) {
        return v
            .split(/[,\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
    }
    return [];
}

function str(v: unknown): string | undefined {
    if (v == null || v === '') return undefined;
    const s = String(v).trim();
    return s || undefined;
}

function num(v: unknown, fallback: number): number {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}
