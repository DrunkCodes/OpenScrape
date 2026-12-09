import * as cheerio from 'cheerio';
import type { DatasetRecord, FundingRecord, NormalizedInput, RunContext, RunSummary, Section } from './types.js';
import { applyFreeTier, type AppliedPaywall } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { NewsClient, NewsClientError, SafeMessages } from './utils/newsClient.js';
import { LogMessages } from './utils/actorLog.js';
import { sendWebhook } from './utils/webhook.js';
import {
    parseFundingArticle,
    guessCompanyFromHeadline,
    cleanText,
    type FundingMention,
} from './utils/fundingParse.js';
import {
    enrichBatch,
    mergeFlatIntoRecord,
    type LeadSeed,
    type ProxyOptions,
} from './utils/leadEnrichment.js';
import { parseFeed, extractArticleMeta, isFundingTitle } from './utils/newsParse.js';
import { storiesForSection, totalMaxItems } from './normalizeInput.js';

const NEWS_BASE = 'https://techcrunch.com';
const FEED_PATH = '/feed/';
const CATEGORY_PATH = (slug: string) => `/category/${slug}/`;
const SEARCH_PATH = (q: string) =>
    `/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&per_page=20&_fields=title,link,date`;

interface ArticleSource {
    title: string;
    path: string;
    pubDate: string | null;
}

function isFresh(pubDate: string | null, maxAgeDays: number): boolean {
    if (!maxAgeDays || maxAgeDays <= 0 || !pubDate) return true;
    const age = Date.now() - new Date(pubDate).getTime();
    return age <= maxAgeDays * 86_400_000;
}

/** Extract story paths + titles from a category listing page. */
function linksFromCategoryPage(html: string): ArticleSource[] {
    const $ = cheerio.load(html);
    const out: ArticleSource[] = [];
    $('a').each((_, el) => {
        const href = $(el).attr('href') ?? '';
        if (!/^https:\/\/techcrunch\.com\/\d{4}\/\d{2}\/\d{2}\//.test(href)) return;
        const title = $(el).attr('title') || $(el).text().trim();
        if (!title || title.length < 15) return;
        if (out.some((x) => x.path === href)) return;
        out.push({ title, path: href, pubDate: null });
    });
    return out.slice(0, 60);
}

interface SectionSource extends ArticleSource {
    /** Which section requested this story. */
    section: string;
    /** The section object driving caps and filtering for this story. */
    config: Section;
    /** Extra filter context (investor/company names for matching sections). */
    matchNames: string[];
}

async function searchStories(
    client: NewsClient,
    term: string,
    add: (s: ArticleSource) => void,
): Promise<number> {
    try {
        const res = await client.get(`${NEWS_BASE}${SEARCH_PATH(term)}`, { accept: 'application/json' });
        const items = JSON.parse(res.body) as Array<{ title?: { rendered?: string }; link?: string; date?: string | null }>;
        let n = 0;
        for (const it of items) {
            const title = cleanText(it.title?.rendered);
            const link = it.link ?? '';
            if (!title || !link) continue;
            add({ title, path: link, pubDate: it.date ?? null });
            n += 1;
        }
        logSearchFound(term, n);
        return n;
    } catch {
        logSearchUnavailable(term);
        return 0;
    }
}

// Logging helpers injected to keep collectSources testable without a RunContext.
let logSearchFound: (term: string, found: number) => void = () => {};
let logSearchUnavailable: (term: string) => void = () => {};

async function collectSources(
    client: NewsClient,
    input: NormalizedInput,
    log: RunContext['log'],
): Promise<SectionSource[]> {
    logSearchFound = (term, n) => log.info(LogMessages.searchFound(term, n));
    logSearchUnavailable = (term) => log.warning(LogMessages.searchUnavailable(term));

    const out: SectionSource[] = [];
    const seen = new Set<string>();
    const add = (section: string, config: Section, matchNames: string[], s: ArticleSource) => {
        if (seen.has(s.path)) return;
        seen.add(s.path);
        out.push({ ...s, section, config, matchNames });
    };

    // --- Section 1: recently funded --------------------------------------
    if (input.recentlyFunded.enabled) {
        const { recentlyFunded: cfg } = input;
        try {
            const page = await client.get(`${NEWS_BASE}${CATEGORY_PATH('fundings-exits')}`, { referer: NEWS_BASE });
            const stories = linksFromCategoryPage(page.body);
            const keywordStories = cfg.keywords.length ? stories.filter((s) => keywordMatch(s, cfg.keywords)) : stories;
            const selected = (keywordStories.length ? keywordStories : stories).slice(0, storiesForSection(cfg));
            for (const s of selected) add('recentlyFunded', cfg, [], s);
            log.info(LogMessages.fundingPage);
        } catch {
            log.warning(LogMessages.fundingPageUnavailable);
        }
        // The latest-news feed also carries funding roundup stories.
        try {
            const feed = await client.get(`${NEWS_BASE}${FEED_PATH}`, { isFeed: true, accept: 'application/rss+xml,application/xml' });
            const items = parseFeed(feed.body);
            const filtered = cfg.keywords.length ? items.filter((it) => keywordMatch(it, cfg.keywords)) : items;
            const selected = (filtered.length ? filtered : items).slice(0, storiesForSection(cfg));
            for (const it of selected) add('recentlyFunded', cfg, [], { title: it.title, path: it.link, pubDate: it.pubDate });
            log.info(LogMessages.feedRead(items.length));
        } catch {
            log.warning(LogMessages.feedUnavailable);
        }
    }

    // --- Section 2: startup news -----------------------------------------
    if (input.startupNews.enabled) {
        const { startupNews: cfg } = input;
        try {
            const page = await client.get(`${NEWS_BASE}${CATEGORY_PATH('startups')}`, { referer: NEWS_BASE });
            const stories = linksFromCategoryPage(page.body);
            const filtered = cfg.keywords.length ? stories.filter((s) => keywordMatch(s, cfg.keywords)) : stories;
            const selected = (filtered.length ? filtered : stories).slice(0, storiesForSection(cfg));
            for (const s of selected) add('startupNews', cfg, [], s);
            log.info(LogMessages.startupsPage);
        } catch {
            log.warning(LogMessages.startupsPageUnavailable);
        }
    }

    // --- Section 3: keyword search ---------------------------------------
    if (input.search.enabled) {
        const { search: cfg } = input;
        const terms = cfg.keywords.slice(0, 8);
        await Promise.all(terms.map((term) => searchStories(client, term, (s) => add('search', cfg, [], s))));
    }

    // --- Section 4: backed by investor -----------------------------------
    if (input.backedBy.enabled) {
        const { backedBy: cfg, investors } = input;
        const terms = [...investors.slice(0, 8), ...cfg.keywords.slice(0, 8)];
        await Promise.all(terms.map((term) => searchStories(client, term, (s) => add('backedBy', cfg, investors, s))));
    }

    // --- Section 5: company research -------------------------------------
    if (input.companyResearch.enabled) {
        const { companyResearch: cfg, companies } = input;
        const terms = [...companies.slice(0, 8), ...cfg.keywords.slice(0, 8)];
        await Promise.all(terms.map((term) => searchStories(client, term, (s) => add('companyResearch', cfg, companies, s))));
    }

    return out.filter((s) => isFresh(s.pubDate, input.maxAgeDays));
}

function keywordMatch(source: { title: string }, keywords: string[]): boolean {
    const title = source.title.toLowerCase();
    return keywords.some((k) => title.includes(k.toLowerCase()));
}

function buildRecord(
    m: FundingMention,
    source: SectionSource,
    meta: { title: string; description: string; publishedAt: string | null; author: string | null; category: string | null },
    input: NormalizedInput,
): FundingRecord {
    return {
        featureType: 'funding',
        mode: 'funding',
        section: source.section,
        company: m.company,
        title: meta.title || source.title,
        url: source.path,
        source: 'TechCrunch',
        publishedAt: meta.publishedAt ?? source.pubDate,
        amountUsd: m.amountUsd,
        amountDisplay: m.amountDisplay,
        stage: m.stage,
        investors: m.investors,
        summary: m.sentence,
        articleSummary: meta.description || null,
        category: meta.category || null,
        author: meta.author || null,
        region: input.region,
        scrapedAt: new Date().toISOString(),
    };
}

function investorMatch(mention: FundingMention, requested: string[]): boolean {
    if (!requested.length) return true;
    const req = requested.map((r) => r.toLowerCase());
    return mention.investors.some((inv) => {
        const i = inv.toLowerCase();
        return req.some((r) => i.includes(r) || r.includes(i));
    });
}

function companyMatch(company: string, searched: string[]): boolean {
    if (!searched.length) return true;
    const c = company.toLowerCase();
    return searched.some((s) => {
        const q = s.toLowerCase();
        return c.includes(q) || q.includes(c);
    });
}

interface EnrichableRecord {
    record: FundingRecord;
    seed: LeadSeed;
}

function recordToSeed(rec: FundingRecord): LeadSeed {
    return {
        key: rec.company.toLowerCase(),
        platform: 'techcrunch',
        company: { name: rec.company },
        signals: {
            // No sourceUrl — it would send the enrichment pass through the news
            // article instead of the company's own web presence.
            listingTitle: rec.company,
            description: rec.summary || rec.articleSummary || undefined,
            keywords: [rec.company, ...rec.investors, rec.stage ?? ''].filter(Boolean),
        },
    };
}

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function validateInput(input: NormalizedInput): void {
    const enabled = [
        input.recentlyFunded.enabled,
        input.startupNews.enabled,
        input.search.enabled,
        input.backedBy.enabled,
        input.companyResearch.enabled,
    ].filter(Boolean);
    if (!enabled.length) {
        throw new Error('No collection section enabled. Enable at least one section in the input.');
    }
    if (input.search.enabled && !input.search.keywords.length) {
        throw new Error('Keyword search is enabled but keywords is empty. Add at least one keyword.');
    }
    if (input.backedBy.enabled && !input.investors.length) {
        throw new Error('Backed by investor is enabled but investors is empty. Add at least one investor.');
    }
    if (input.companyResearch.enabled && !input.companies.length) {
        throw new Error('Company research is enabled but companies is empty. Add at least one company.');
    }
    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('Webhook URL must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: NormalizedInput,
    client: NewsClient,
    pushData: (record: DatasetRecord) => Promise<boolean | void>,
    log: RunContext['log'],
    proxy: ProxyOptions | null = null,
): Promise<RunSummary> {
    const input = rawInput;
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users — before any
    // collection work or per-result charging. The cap is distributed over the
    // enabled sections (largest-remainder) so the per-section caps always sum
    // EXACTLY to the effective total and every section still exports.
    const totalRequested = totalMaxItems(input);
    const paywall = applyFreeTier(totalRequested);
    if (paywall.effectiveMaxItems < totalRequested) {
        scaleSectionsToBudget(
            [input.recentlyFunded, input.startupNews, input.search, input.backedBy, input.companyResearch].filter(
                (s) => s.enabled,
            ),
            paywall.effectiveMaxItems,
        );
    }
    logPaywall(paywall, log);

    // Blocked free user (FREE_TIER_MODE=block): exit with an empty summary.
    if (paywall.blocked) {
        return {
            companiesExported: 0,
            articlesRead: 0,
            articlesSkipped: 0,
            perSection: {},
            leadDetailsEnabled: input.enableLeadDetails,
            companiesWithLeadDetails: 0,
            errors: [],
            spendingLimitReached: false,
            paywall: {
                detected: paywall.detected,
                isPaying: paywall.isPaying,
                pricingTier: paywall.pricingTier,
                blocked: paywall.blocked,
                limited: paywall.limited,
            },
        };
    }

    if (input.webhookUrl) {
        log.info('Webhook enabled — records are saved to the dataset and also POSTed to your URL.');
    }

    const ctx: RunContext = {
        pushData: async (record) => {
            const ok = await pushData(record);
            if (input.webhookUrl) {
                await sendWebhook(record, input.webhookUrl, input.webhookFormat, log.warning);
            }
            return ok;
        },
        log,
    };

    let spendingLimitReached = false;
    let articlesRead = 0;
    let articlesSkipped = 0;
    const errors: string[] = [];
    const perSection: Record<string, number> = {};

    const sources = await collectSources(client, input, log);
    log.info(LogMessages.readingStories(sources.length));

    const collected: EnrichableRecord[] = [];
    const pushed = new Set<string>();

    // Stories are independent — fetch several at once through a bounded worker
    // pool while the shared client keeps a single polite outbound rate. Workers
    // exit when the story list or all section caps are exhausted.
    const STORY_CONCURRENCY = 4;
    let nextStory = 0;

    const processStory = async (source: SectionSource): Promise<void> => {
        if (spendingLimitReached) return;
        if ((perSection[source.section] ?? 0) >= source.config.maxCompanies) return;
        try {
            const page = await client.get(source.path, { referer: NEWS_BASE });
            articlesRead += 1;
            const meta = extractArticleMeta(page.body, source.path);
            if (!meta.title) {
                log.warning(LogMessages.storyNoTitle);
                articlesSkipped += 1;
                return;
            }
            const mentions = parseFundingArticle(meta.title, meta.bodyText);
            let candidates: FundingMention[];
            if (mentions.length) {
                candidates = mentions;
            } else if (source.section === 'startupNews') {
                const guess = guessCompanyFromHeadline(meta.title);
                candidates = guess
                    ? [{
                        company: guess,
                        amountUsd: null,
                        amountDisplay: null,
                        stage: null,
                        investors: [],
                        sentence: meta.bodyText.slice(0, 400),
                        isPrimary: true,
                    }]
                    : [];
            } else {
                candidates = [];
            }

            // Investment firms raising their own funds are not company leads.
            candidates = candidates.filter((m) => !m.isInvestorFund);
            if (source.section === 'backedBy') {
                candidates = candidates.filter((m) => investorMatch(m, source.matchNames));
            }
            if (source.section === 'companyResearch') {
                candidates = candidates.filter((m) => companyMatch(m.company, source.matchNames));
                // No funding sentence found — still surface the company from coverage.
                if (!candidates.length) {
                    const target = source.matchNames.find((c) =>
                        meta.title.toLowerCase().includes(c.toLowerCase()) ||
                        meta.bodyText.slice(0, 2000).toLowerCase().includes(c.toLowerCase()),
                    );
                    if (target) {
                        candidates = [{
                            company: target,
                            amountUsd: null,
                            amountDisplay: null,
                            stage: null,
                            investors: [],
                            sentence: meta.bodyText.slice(0, 400),
                            isPrimary: false,
                        }];
                    }
                }
            }

            let articleSaved = 0;
            for (const m of candidates) {
                if ((perSection[source.section] ?? 0) >= source.config.maxCompanies) break;
                const rec = buildRecord(m, source, meta, input);
                const dedupKey = `${rec.company.toLowerCase()}-${rec.url}`;
                if (pushed.has(dedupKey)) return;
                pushed.add(dedupKey);
                collected.push({ record: rec, seed: recordToSeed(rec) });
                perSection[source.section] = (perSection[source.section] ?? 0) + 1;
                articleSaved += 1;
            }
            if (articleSaved > 0) {
                log.info(LogMessages.companiesFromStory(articleSaved, meta.title));
            } else if (isFundingTitle(meta.title) || source.section === 'backedBy' || source.section === 'companyResearch') {
                log.info(LogMessages.noCompanyFromStory);
            }
        } catch (error) {
            articlesSkipped += 1;
            if (error instanceof NewsClientError) {
                // NewsClientError messages are fixed user-safe sentences built at
                // the client choke point — never raw library error text.
                log.warning(error.message);
                if (error.kind === 'http' && error.statusCode !== undefined && error.statusCode >= 500) {
                    errors.push('A story could not be loaded (source error).');
                }
            } else {
                log.warning(SafeMessages.network);
            }
        }
    };

    await Promise.all(
        Array.from({ length: STORY_CONCURRENCY }, async () => {
            for (;;) {
                const index = nextStory;
                nextStory += 1;
                if (index >= sources.length) return;
                await processStory(sources[index]!);
            }
        }),
    );

    // Lead details: unique companies in one batch, then merge.
    // Every company still goes to the dataset — details are added when found.
    let companiesWithLeadDetails = 0;
    if (input.enableLeadDetails && collected.length) {
        const unique = new Map<string, EnrichableRecord>();
        for (const item of collected) {
            if (!unique.has(item.seed.key)) unique.set(item.seed.key, item);
        }
        const seeds = [...unique.values()].map((x) => x.seed);
        log.info(LogMessages.leadDetailsBatch(seeds.length));
        try {
            const enriched = await enrichBatch(seeds, {
                proxy,
                depth: seeds.length >= 6 ? 'fast' : 'standard',
                log: undefined, // engine stays quiet — the summary speaks for it
            });
            for (const item of collected) {
                const flat = enriched.get(item.seed.key);
                if (flat) {
                    item.record = mergeFlatIntoRecord(item.record as unknown as Record<string, unknown>, flat) as unknown as FundingRecord;
                    if (flat.enriched) companiesWithLeadDetails += 1;
                }
            }
            log.info(LogMessages.leadDetailsDone);
        } catch {
            log.warning(LogMessages.leadDetailsFailed);
        }
    }

    // Stream records as they are ready — one at a time, so RAM stays light
    // during long runs. Every collected record already respects its section's
    // cap; stop early only when the user's budget is exhausted.
    let companiesExported = 0;
    try {
        for (const item of collected) {
            if (spendingLimitReached) throw new SpendingLimitReachedError();
            const canContinue = await ctx.pushData(item.record);
            companiesExported += 1;
            if (canContinue === false) {
                spendingLimitReached = true;
                log.info(LogMessages.spendingLimitReached);
            }
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info(LogMessages.spendingLimitGraceful);
        } else {
            errors.push('The run stopped early because of an unexpected problem.');
        }
    }

    return {
        companiesExported,
        articlesRead,
        articlesSkipped,
        leadDetailsEnabled: input.enableLeadDetails,
        companiesWithLeadDetails,
        errors,
        spendingLimitReached,
        perSection,
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            blocked: paywall.blocked,
            limited: paywall.limited,
        },
    };
}

/**
 * Shrink enabled sections so their caps sum exactly to `budget`, keeping the
 * original proportions as closely as integer caps allow (largest-remainder
 * method). Every section keeps at least 1 — when the budget cannot cover all
 * sections, the earliest sections win and later ones get 0.
 */
export function scaleSectionsToBudget(sections: Section[], budget: number): void {
    if (!sections.length || budget >= sections.reduce((sum, s) => sum + s.maxCompanies, 0)) return;
    if (budget <= 0) {
        for (const s of sections) s.maxCompanies = 0;
        return;
    }
    if (budget < sections.length) {
        sections.forEach((s, i) => {
            s.maxCompanies = i < budget ? 1 : 0;
        });
        return;
    }
    // One company per section, then spread the remainder by share of headroom.
    const original = sections.map((s) => s.maxCompanies);
    for (const s of sections) s.maxCompanies = 1;
    let remaining = budget - sections.length;
    const headroom = original.map((m) => Math.max(0, m - 1));
    const totalHeadroom = headroom.reduce((a, b) => a + b, 0);
    if (totalHeadroom <= 0 || remaining <= 0) return;
    const ideal = headroom.map((h) => (remaining * h) / totalHeadroom);
    const gave = ideal.map((v, i) => Math.min(headroom[i], Math.floor(v)));
    let used = gave.reduce((a, b) => a + b, 0);
    // Leftover units go to the largest fractional remainders (ties → earlier).
    const order = ideal
        .map((_, i) => i)
        .filter((i) => gave[i] < headroom[i])
        .sort((a, b) => ideal[b] - gave[b] - (ideal[a] - gave[a]) || a - b);
    for (const i of order) {
        if (used >= remaining) break;
        gave[i] += 1;
        used += 1;
    }
    sections.forEach((s, i) => {
        s.maxCompanies = 1 + gave[i];
    });
}

function logPaywall(paywall: AppliedPaywall, log: RunContext['log']): void {
    if (!paywall.detected) return;
    const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
    if (paywall.blocked) {
        log.warning(
            `This Actor requires a paid Apify plan${tier}. No data will be exported — ` +
                `free accounts cannot run it. Upgrade your Apify plan to access the data.`,
        );
    } else if (paywall.limited) {
        log.warning(
            `Free tier active — output capped at ${paywall.freeTierMaxItems} results for this run${tier}. ` +
                `Upgrade to a paid Apify plan to get full, unlimited data.`,
        );
    } else {
        log.info('Paying user — full output.');
    }
}

