import type { NewsClient } from '../utils/newsClient.js';
import type { NormalizedInput, FundingRecord, RunContext } from '../types.js';
import {
    parseFundingArticle,
    guessCompanyFromHeadline,
    cleanText,
    type FundingMention,
} from '../utils/fundingParse.js';
import { parseFeed, extractArticleMeta, isFundingTitle } from '../utils/newsParse.js';
import { enrichCompanyDetails } from '../utils/leadDetails.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { LogMessages } from '../utils/actorLog.js';

const CRUNCHBASE = 'https://news.crunchbase.com';
const FEED_URL = `${CRUNCHBASE}/feed/`;
const LATEST_URL = `${CRUNCHBASE}/wp-json/wp/v2/posts?per_page=20&_fields=title,link,date`;
const SEARCH_URL = (q: string) =>
    `${CRUNCHBASE}/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&per_page=20&_fields=title,link,date`;

/** Parallel story reads — the speed lever from the reference Google Maps actor. */
const STORY_CONCURRENCY = 4;
/** Parallel lead-detail lookups per batch — safe at 512 MB default memory. */
const LEAD_DETAIL_CONCURRENCY = 4;

type BudgetKey = 'recently_funded' | 'keyword' | 'investor' | 'company';

/** Which per-mode cap applies to a company record. */
function budgetKeyFor(m: FundingMention, input: NormalizedInput): BudgetKey {
    if (input.enableBackedBy && input.investors.some((i) => m.investors.some((inv) => inv.toLowerCase().includes(i.toLowerCase()) || i.toLowerCase().includes(inv.toLowerCase())))) {
        return 'investor';
       }
    if (input.enableCompanyResearch && input.companies.some((c) => m.company.toLowerCase().includes(c.toLowerCase()) || c.toLowerCase().includes(m.company.toLowerCase()))) {
        return 'company';
    }
    if (input.enableSearch) {
        return 'keyword';
    }
    return 'recently_funded';
}

interface ArticleSource {
    title: string;
    link: string;
    pubDate: string | null;
}

function isFresh(pubDate: string | null, maxAgeDays: number): boolean {
    if (!maxAgeDays || maxAgeDays <= 0 || !pubDate) return true;
    const age = Date.now() - new Date(pubDate).getTime();
    return age <= maxAgeDays * 86_400_000;
}

interface WpPost {
    title?: { rendered?: string };
    link?: string;
    date?: string | null;
}

function wpPostsToSources(items: WpPost[]): ArticleSource[] {
    const out: ArticleSource[] = [];
    for (const it of items) {
        const title = cleanText(it.title?.rendered);
        const link = it.link ?? '';
        if (!title || !link) continue;
        out.push({ title, link, pubDate: it.date ?? null });
    }
    return out;
}

async function collectSources(
    client: NewsClient,
    input: NormalizedInput,
    log: RunContext['log'],
): Promise<ArticleSource[]> {
    const out: ArticleSource[] = [];
    const seen = new Set<string>();
    const add = (s: ArticleSource) => {
        if (seen.has(s.link)) return;
        seen.add(s.link);
        out.push(s);
    };

    if (input.enableRecentlyFunded || input.enableStartupNews) {
        const [feedResult, latestResult] = await Promise.allSettled([
            client.get(FEED_URL, { isFeed: true, accept: 'application/rss+xml,application/xml' }),
            client.get(LATEST_URL, { accept: 'application/json' }),
        ]);
        if (feedResult.status === 'fulfilled') {
            try {
                const items = parseFeed(feedResult.value.body);
                for (const it of items) add({ title: it.title, link: it.link, pubDate: it.pubDate });
                log.info(LogMessages.latestFeedRead(items.length));
            } catch {
                log.warning('A news listing could not be read — continuing with other sources.');
            }
        } else {
            log.warning('A news listing could not be read — continuing with other sources.');
        }
        if (latestResult.status === 'fulfilled') {
            try {
                const items = JSON.parse(latestResult.value.body) as WpPost[];
                for (const s of wpPostsToSources(items)) add(s);
                log.info(LogMessages.latestPageRead(items.length));
            } catch {
                log.warning('A news listing could not be read — continuing with other sources.');
            }
        } else {
            log.warning('A news listing could not be read — continuing with other sources.');
        }
    }

    const searchTerms = [
        ...(input.enableSearch ? input.keywords.slice(0, 8) : []),
        ...(input.enableBackedBy ? input.investors.slice(0, 8) : []),
        ...(input.enableCompanyResearch ? input.companies.slice(0, 8) : []),
    ];
    for (const term of searchTerms) {
        try {
            const res = await client.get(SEARCH_URL(term), { accept: 'application/json' });
            const items = JSON.parse(res.body) as WpPost[];
            const sources = wpPostsToSources(items);
            for (const s of sources) add(s);
            log.info(LogMessages.keywordSearchDone(term, sources.length));
        } catch {
            log.warning(`Search for "${term}" could not be read — continuing.`);
        }
    }

    return out
        .filter((s) => isFresh(s.pubDate, input.maxAgeDays))
        .slice(0, input.maxArticles);
}

function buildRecord(
    m: FundingMention,
    source: ArticleSource,
    meta: { title: string; description: string; publishedAt: string | null; author: string | null; category: string | null },
    input: NormalizedInput,
): FundingRecord {
    const key = m.company.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'company';
    return {
        _externalId: `crunchbase-${key}`,
        featureType: 'funding',
        mode: 'funding',
        company: m.company,
        title: meta.title || source.title,
        url: source.link,
        source: 'Crunchbase News',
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

interface BatchLead {
    record: FundingRecord;
    companyName: string;
    budgetKey: BudgetKey;
}

/**
 * Extract candidate companies from one story's metadata.
 * Pure function — no I/O — so it stays cheap and testable.
 */
function extractCandidatesFromStory(
    meta: { title: string; description: string; publishedAt: string | null; author: string | null; category: string | null; bodyText: string },
    input: NormalizedInput,
): FundingMention[] {
    const mentions = parseFundingArticle(meta.title, meta.bodyText);
    let candidates: FundingMention[];
    if (mentions.length) {
        candidates = mentions;
    } else if (input.enableStartupNews && !input.enableRecentlyFunded && !input.enableBackedBy && !input.enableCompanyResearch) {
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
    if (input.enableBackedBy) {
        candidates = candidates.filter((m) => investorMatch(m, input.investors));
    }
    if (input.enableCompanyResearch) {
        candidates = candidates.filter((m) => companyMatch(m.company, input.companies));
        // No funding sentence found — still surface the company from coverage.
        if (!candidates.length) {
            const target = input.companies.find((c) =>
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
    return candidates;
}

/** Attach discovered lead details to a record. Additive only — never filters. */
function applyLeadDetails(record: FundingRecord, details: Awaited<ReturnType<typeof enrichCompanyDetails>>): void {
    if (details.website) record.website = details.website;
    if (details.email) record.email = details.email;
    if (details.emails.length) record.emails = details.emails;
    if (details.phone) record.phone = details.phone;
    if (details.phones.length) record.phones = details.phones;
    if (Object.keys(details.socials).length) {
        record.socials = details.socials;
        if (details.socials.linkedin) record.linkedinUrl = details.socials.linkedin;
        if (details.socials.facebook) record.facebookUrl = details.socials.facebook;
        if (details.socials.instagram) record.instagramUrl = details.socials.instagram;
        if (details.socials.twitter) record.twitterUrl = details.socials.twitter;
    }
    record.enriched = Boolean(details.website || details.email || details.phone || Object.keys(details.socials).length);
    record.enrichmentLevel = record.enriched ? 'partial' : 'list_only';
}

export interface CrawlResult {
    companiesCollected: number;
    storiesRead: number;
    errors: string[];
}

/**
 * Read stories in parallel batches. Companies extracted from each batch get
 * lead details (when enabled), then stream straight to the dataset — results
 * appear incrementally and RAM stays light on long runs.
 */
export async function runCrawl(
    client: NewsClient,
    input: NormalizedInput,
    ctx: RunContext,
): Promise<CrawlResult> {
    const { log } = ctx;
    const sources = await collectSources(client, input, log);
    log.info(LogMessages.sourcesFound(sources.length));

    if (input.enableLeadDetails) {
        log.info('Contact details are enabled — every company is saved with its public website, email, phone, and social profiles where available.');
    }

    const errors: string[] = [];
    const seenCompanies = new Set<string>();
    const budget: Record<BudgetKey, number> = {
        recently_funded: 0,
        keyword: 0,
        investor: 0,
        company: 0,
    };
    const budgetCap = (key: BudgetKey): number => {
        if (key === 'investor') return input.maxPerInvestor;
        if (key === 'company') return input.maxPerCompany;
        if (key === 'keyword') return input.maxPerKeyword;
        return input.maxRecentlyFunded;
    };
    let storiesRead = 0;
    let companiesCollected = 0;
    let spendingLimitReached = false;

    for (let i = 0; i < sources.length && companiesCollected < input.maxItems && !spendingLimitReached; i += STORY_CONCURRENCY) {
        const batch = sources.slice(i, i + STORY_CONCURRENCY);
        const results = await Promise.allSettled(
            batch.map(async (source) => {
                const page = await client.get(source.link, { referer: CRUNCHBASE });
                return { source, meta: extractArticleMeta(page.body) };
            }),
        );

        const batchLeads: BatchLead[] = [];
        for (const result of results) {
            if (result.status === 'rejected') {
                const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
                log.warning(LogMessages.storySkipped);
                if (!errors.includes(msg)) errors.push(msg);
                continue;
            }
            const { source, meta } = result.value;
            if (!meta.title) {
                log.warning(LogMessages.storySkipped);
                continue;
            }
            storiesRead += 1;
            const candidates = extractCandidatesFromStory(meta, input);

            let saved = 0;
            for (const m of candidates) {
                if (companiesCollected + batchLeads.length >= input.maxItems) break;
                const companyKey = m.company.toLowerCase();
                if (seenCompanies.has(companyKey)) continue;
                // Per-mode caps: stop collecting for a keyword/investor/company
                // once its own budget is full (the overall cap still applies).
                const budgetKey = budgetKeyFor(m, input);
                const cap = budgetCap(budgetKey);
                if (budget[budgetKey] >= cap) continue;
                budget[budgetKey] += 1; // reserve immediately so caps hold within a batch
                seenCompanies.add(companyKey);
                batchLeads.push({ record: buildRecord(m, source, meta, input), companyName: m.company, budgetKey });
                saved += 1;
            }
            if (saved > 0) {
                log.info(LogMessages.storyRead(meta.title, saved));
            } else if (isFundingTitle(meta.title) || input.enableBackedBy || input.enableCompanyResearch) {
                log.info('No matching company found in a story — skipped.');
            }
        }

        if (!batchLeads.length) continue;

        // Early-exit checkpoints (free-tier cap / spend budget) are checked
        // before starting the next read batch.

        // Lead details for this batch at fixed concurrency — additive only.
        if (input.enableLeadDetails) {
            await mapWithConcurrency(batchLeads, LEAD_DETAIL_CONCURRENCY, async (item) => {
                try {
                    const details = await enrichCompanyDetails(client, item.companyName, {
                        description: item.record.summary || item.record.articleSummary,
                        keywords: [item.companyName, ...item.record.investors, item.record.stage ?? ''].filter(Boolean) as string[],
                    });
                    applyLeadDetails(item.record, details);
                } catch {
                    log.warning('Contact details were unavailable for a company — saved without them.');
                }
            });
        }

        // Stream the batch to the dataset — one push per record, no filtering.
        for (const item of batchLeads) {
            if (companiesCollected >= input.maxItems) break;
            const canContinue = await ctx.pushData(item.record);
            companiesCollected += 1;
            if (canContinue === false) {
                spendingLimitReached = true;
                break;
            }
        }
        log.info(`Saved ${companiesCollected} compan${companiesCollected === 1 ? 'y' : 'ies'} so far.`);
    }

    if (spendingLimitReached) {
        log.info('User spending limit reached — finished gracefully so no unpaid work is done.');
    }

    return { companiesCollected, storiesRead, errors };
}
