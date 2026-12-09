/**
 * Startup feed feature.
 *
 * Proven method (ported as-is from the LeadzKit-Web wellfound scraper):
 * the startup jobs feed is a server-rendered page whose payload embeds the
 * full entity cache — job listings with company references. We parse that
 * payload once per run and stream companies and jobs to the dataset as they
 * are finalized. The feed is capped (~50 jobs / ~48 companies per pass);
 * dedupe handles repeated runs.
 *
 * Jobs volume: the fixed feed pass is only the FALLBACK. The primary jobs
 * collector paginates the role × location job listings (the same SSR payload
 * pattern), which rotates with each page like the startup directory does —
 * so job volume is not capped at the feed's pass size.
 */

import type {
    CompanyRecord,
    JobRecord,
    NormalizedInput,
    RunContext,
} from '../types.js';
import { emptyCompanyRecord, emptyJobRecord } from '../types.js';
import type { RunState } from '../utils/runState.js';
import type { WellfoundClient } from '../utils/wellfoundClient.js';
import { enrichCompanyLeadDetails } from '../utils/leadEnrichment.js';
import { mapWithConcurrency, sleep } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';

const FEED_PATH = 'https://wellfound.com/jobs';
const DIRECTORY_PATH = 'https://wellfound.com/startups';
const ROLE_LISTINGS_BASE = 'https://wellfound.com/role/l';

/** Rows per directory page. */
const DIRECTORY_PAGE_SIZE = 10;
/** Directory pages fetched in parallel (polite: small, staggered). */
const DIRECTORY_PARALLEL_PAGES = 3;
/** Safety cap on directory pages per run (10 pages × 10 = 100 default). */
const DIRECTORY_MAX_PAGES = 100;

/** Average jobs per role × location page (verified ~34–51; planning mean). */
const ROLE_LISTINGS_PAGE_SIZE = 40;
/** Role × location pages fetched in parallel (polite: small, staggered). */
const ROLE_LISTINGS_PARALLEL_PAGES = 2;
/** Safety cap on role × location pages per run (at ~40 jobs/page ≈ 8,000 jobs). */
const ROLE_LISTINGS_MAX_PAGES = 200;
/** Distinct job pages seen with nothing new — treat the pool as exhausted. */
const ROLE_LISTINGS_EMPTY_GROUPS_LIMIT = 2;

/** Enrichment concurrency for company lead details (512 MB default memory). */
const LEAD_CONCURRENCY = 3;
/** Enrich in batches sized to what one push window will consume. */
const LEAD_BATCH = 5;

/**
 * Map a free-text keyword to a verified role slug when it clearly names one
 * ("engineering" → software-engineer). Unrecognized keywords yield null —
 * they stay on rows as context but never become collection paths.
 */
function keywordToRoleSlug(keyword: string): string | null {
    const k = keyword.trim().toLowerCase().replace(/\s+/g, '-');
    if ((ROLE_SLUGS as readonly string[]).includes(k)) return k;
    const aliases: Record<string, string> = {
        engineering: 'software-engineer',
        engineer: 'software-engineer',
        developers: 'software-engineer',
        development: 'software-engineer',
        design: 'designer',
        'product-design': 'designer',
        'product-management': 'product-manager',
        growth: 'marketing',
        content: 'marketing',
        support: 'customer-support',
        'customer-success': 'customer-support',
        data: 'data-analyst',
        'machine-learning': 'data-scientist',
        ml: 'data-scientist',
        ai: 'data-scientist',
    };
    return aliases[k] ?? null;
}

interface ApolloRef {
    __ref?: string;
}

interface ApolloState {
    data?: Record<string, Record<string, unknown>>;
    ROOT_QUERY?: Record<string, unknown>;
}

interface FeedPage {
    props?: {
        pageProps?: {
            apolloState?: ApolloState;
        };
    };
}

/** Extract the server-rendered payload from the feed page. */
export function extractFeedPayload(html: string): FeedPage | null {
    const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!match) return null;
    try {
        return JSON.parse(match[1]) as FeedPage;
    } catch {
        return null;
    }
}

export interface FeedEntities {
    jobs: JobRecord[];
    companies: CompanyRecord[];
}

/** Canonical job role slugs (verified role × location listing paths). */
const ROLE_SLUGS = [
    'software-engineer',
    'frontend-engineer',
    'backend-engineer',
    'data-engineer',
    'data-analyst',
    'data-scientist',
    'devops-engineer',
    'mobile-engineer',
    'designer',
    'product-manager',
    'project-manager',
    'marketing',
    'sales',
    'account-manager',
    'customer-support',
    'finance',
    'recruiter',
] as const;

/** Location slugs the role × location listings accept (verified paths). */
const ROLE_LOCATION_SLUGS = ['united-states', 'united-kingdom', 'germany', 'france', 'india'] as const;

/** Most frequent non-null value (used to inherit job locations onto companies). */
function mostCommon(values: (string | null)[]): string | null {
    const counts = new Map<string, number>();
    for (const v of values) {
        if (!v) continue;
        counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    let best: string | null = null;
    let bestCount = 0;
    for (const [v, n] of counts.entries()) {
        if (n > bestCount) {
            best = v;
            bestCount = n;
        }
    }
    return best;
}

/** Parse jobs and companies out of the feed payload (pure function). */
export function parseFeedEntities(html: string, searchQuery: string): FeedEntities {
    const page = extractFeedPayload(html);
    const data = page?.props?.pageProps?.apolloState?.data;
    if (!data) return { jobs: [], companies: [] };

    const scrapedAt = new Date().toISOString();

    // First pass: collect startup entities.
    const startupMap = new Map<string, Record<string, unknown>>();
    for (const [key, value] of Object.entries(data)) {
        if (key.startsWith('Startup:') && value && typeof value === 'object') {
            const id =
                typeof value.id === 'string' || typeof value.id === 'number'
                    ? String(value.id)
                    : key.split(':')[1];
            if (id) startupMap.set(id, value);
        }
    }

    // Second pass: job listings joined to their startup.
    const jobs: JobRecord[] = [];
    for (const [key, value] of Object.entries(data)) {
        if (!key.startsWith('JobListing:') || !value || typeof value !== 'object') continue;

        const startupRef = (value.startup as ApolloRef | undefined)?.__ref;
        const startupId = startupRef ? startupRef.split(':')[1] : undefined;
        const startup = startupId ? startupMap.get(startupId) : undefined;

        const remoteConfigRef = (value.remoteConfig as ApolloRef | undefined)?.__ref;
        const remoteConfig = remoteConfigRef ? data[remoteConfigRef] : undefined;
        const workplaceType =
            (typeof remoteConfig?.kind === 'string' ? remoteConfig.kind : undefined) ??
            (value.remote === true ? 'REMOTE' : 'ONSITE');

        const jobId = value.id != null ? String(value.id) : key.split(':')[1];
        const title = typeof value.title === 'string' ? value.title : '';
        const companyName =
            (typeof startup?.name === 'string' ? startup.name : undefined) ??
            (typeof value.companyName === 'string' ? value.companyName : '');

        const job = emptyJobRecord();
        job.jobId = jobId;
        job.title = title || null;
        job.companyName = companyName || null;
        const startupSlug = typeof startup?.slug === 'string' ? startup.slug : undefined;
        job.companyProfileUrl = startupSlug ? `https://wellfound.com/company/${startupSlug}` : null;
        job.jobUrl = jobId ? `https://wellfound.com/jobs/${jobId}` : null;
        const locationNames = Array.isArray(value.locationNames) ? value.locationNames.map(String) : [];
        job.location = locationNames.length ? locationNames.join(', ') : null;
        job.remote = typeof value.remote === 'boolean' ? value.remote : null;
        job.workplaceType = workplaceType;
        job.salary = typeof value.compensation === 'string' && value.compensation ? value.compensation : null;
        const liveStartAt = typeof value.liveStartAt === 'number' ? value.liveStartAt : null;
        job.postedAt = liveStartAt ? new Date(liveStartAt * 1000).toISOString() : null;
        job.searchQuery = searchQuery || null;
        job.scrapedAt = scrapedAt;

        if (job.title && job.companyName) jobs.push(job);
    }

    // Third pass: company rows from startup entities.
    const companies: CompanyRecord[] = [];
    for (const [id, startup] of startupMap.entries()) {
        const name = typeof startup.name === 'string' ? startup.name : '';
        const slug = typeof startup.slug === 'string' ? startup.slug : '';
        if (!name) continue;

        const markets = Array.isArray(startup.marketTaggings)
            ? (startup.marketTaggings as ApolloRef[])
                  .map((ref) => {
                      const tag = ref?.__ref ? data[ref.__ref] : undefined;
                      const display = tag?.displayName ?? tag?.name;
                      return typeof display === 'string' ? display : undefined;
                  })
                  .filter((v): v is string => Boolean(v))
            : [];

        const locations = Array.isArray(startup.locationTaggings)
            ? (startup.locationTaggings as ApolloRef[])
                  .map((ref) => {
                      const tag = ref?.__ref ? data[ref.__ref] : undefined;
                      const display = tag?.displayName ?? tag?.name;
                      return typeof display === 'string' ? display : undefined;
                  })
                  .filter((v): v is string => Boolean(v))
            : [];

        const company = emptyCompanyRecord();
        company.companyId = id;
        company.name = name;
        company.profileUrl = slug ? `https://wellfound.com/company/${slug}` : null;
        company.description =
            typeof startup.highConcept === 'string' && startup.highConcept ? startup.highConcept : null;
        company.location = locations.length ? locations.join(', ') : null;
        company.markets = markets;
        company.companySize =
            typeof startup.companySize === 'string' && startup.companySize ? startup.companySize : null;
        company.logoUrl = typeof startup.logoUrl === 'string' && startup.logoUrl ? startup.logoUrl : null;
        company.searchQuery = searchQuery || null;
        company.scrapedAt = scrapedAt;
        companies.push(company);
    }

    return { jobs, companies };
}

/**
 * Parse one startup-directory page (richer entities: description, badges,
 * markets, size, and an open-jobs count). Pure function.
 */
export function parseDirectoryPage(html: string, searchQuery: string): CompanyRecord[] {
    const page = extractFeedPayload(html);
    const data = page?.props?.pageProps?.apolloState?.data;
    if (!data) return [];

    const scrapedAt = new Date().toISOString();
    const companies: CompanyRecord[] = [];

    for (const [key, value] of Object.entries(data)) {
        if (!key.startsWith('StartupResult:') || !value || typeof value !== 'object') continue;

        const name = typeof value.name === 'string' ? value.name : '';
        const slug = typeof value.slug === 'string' ? value.slug : '';
        if (!name) continue;

        const markets = Array.isArray(value.marketTaggings)
            ? (value.marketTaggings as ApolloRef[])
                  .map((ref) => {
                      const tag = ref?.__ref ? data[ref.__ref] : undefined;
                      const display = tag?.displayName ?? tag?.name;
                      return typeof display === 'string' ? display : undefined;
                  })
                  .filter((v): v is string => Boolean(v))
            : [];

        const locations = Array.isArray(value.locationTaggings)
            ? (value.locationTaggings as ApolloRef[])
                  .map((ref) => {
                      const tag = ref?.__ref ? data[ref.__ref] : undefined;
                      const display = tag?.displayName ?? tag?.name;
                      return typeof display === 'string' ? display : undefined;
                  })
                  .filter((v): v is string => Boolean(v))
            : [];

        const badges = Array.isArray(value.badges)
            ? (value.badges as ApolloRef[])
                  .map((ref) => {
                      const badgeKey = ref?.__ref;
                      if (!badgeKey) return undefined;
                      // Badge keys look like Badge:ACTIVELY_HIRING or Badge:GROWING_FAST-<id>.
                      const raw = badgeKey.split(':')[1] ?? '';
                      return raw.split('-')[0] || undefined;
                  })
                  .filter((v): v is string => Boolean(v))
            : [];

        const company = emptyCompanyRecord();
        company.companyId = typeof value.id === 'string' || typeof value.id === 'number' ? String(value.id) : key.split(':')[1];
        company.name = name;
        company.profileUrl = slug ? `https://wellfound.com/company/${slug}` : null;
        company.description =
            typeof value.highConcept === 'string' && value.highConcept
                ? value.highConcept
                : typeof value.description === 'string' && value.description
                    ? value.description.slice(0, 500)
                    : null;
        company.location = locations.length ? locations.join(', ') : null;
        company.markets = markets;
        company.companySize =
            typeof value.companySize === 'string' && value.companySize
                ? value.companySize.replace(/^SIZE_/, '').replace(/_/g, '-')
                : null;
        company.badges = [...new Set(badges)];
        const counts = value.jobListingCounts as Record<string, unknown> | undefined;
        company.openJobsCount =
            typeof counts?.totalCount === 'number'
                ? counts.totalCount
                : typeof value.liveJobListingsCount === 'number'
                    ? value.liveJobListingsCount
                    : null;
        company.logoUrl = typeof value.logoUrl === 'string' && value.logoUrl ? value.logoUrl : null;
        company.searchQuery = searchQuery || null;
        company.scrapedAt = scrapedAt;
        companies.push(company);
    }

    return companies;
}

/**
 * Collect companies from the paginated startup directory (richer rows than
 * the feed; pages rotate, so the volume is not capped at the feed's pass
 * size). Pages are fetched in small parallel groups with staggered delays.
 */
async function collectDirectoryCompanies(
    client: WellfoundClient,
    input: NormalizedInput,
    ctx: RunContext,
): Promise<CompanyRecord[]> {
    const companies = new Map<string, CompanyRecord>();
    const searchQuery = input.companyKeywords.join(' ');

    // How many pages do we need? 0 = no cap → keep paginating until the
    // directory runs out or the safety cap on pages is reached.
    const target = input.feedMaxCompanies > 0 ? input.feedMaxCompanies : Number.POSITIVE_INFINITY;
    const maxPages = Math.min(
        input.feedMaxCompanies > 0 ? Math.ceil(input.feedMaxCompanies / DIRECTORY_PAGE_SIZE) : DIRECTORY_MAX_PAGES,
        DIRECTORY_MAX_PAGES,
    );

    let page = 1;
    let emptyPages = 0;
    while (page <= maxPages && companies.size < target && emptyPages < 2) {
        const pagesToFetch: number[] = [];
        for (let i = 0; i < DIRECTORY_PARALLEL_PAGES && page <= maxPages; i++) {
            pagesToFetch.push(page);
            page += 1;
        }

        const pageUrls = pagesToFetch.map((p) =>
            p === 1 ? DIRECTORY_PATH : `${DIRECTORY_PATH}?page=${p}`,
        );
        const htmls = await Promise.all(pageUrls.map((url) => client.fetchHtml(url)));

        let added = 0;
        for (const html of htmls) {
            for (const company of parseDirectoryPage(html, searchQuery)) {
                if (companies.size >= target) break;
                if (!company.companyId || companies.has(company.companyId)) continue;
                companies.set(company.companyId, company);
                added += 1;
            }
        }

        if (added === 0) {
            emptyPages += 1;
        } else {
            emptyPages = 0;
            ctx.log.info(
                `Companies directory: ${companies.size} collected (pages ${pagesToFetch[0]}–${pagesToFetch[pagesToFetch.length - 1]})`,
            );
        }

        if (htmls.every((html) => html.length < 5_000)) {
            // Every page in the group was challenged — back off before the next group.
            await sleep(3_000 + Math.floor(Math.random() * 2_000));
        }
    }

    return [...companies.values()];
}

/** Push one record through the shared dedupe + spend-guard pipeline. */
async function pushRecord(
    record: JobRecord | CompanyRecord,
    dedupeKey: string,
    ctx: RunContext,
    state: RunState,
): Promise<boolean> {
    if (!state.canContinue()) return false;
    if (state.isDuplicate(dedupeKey)) return true;
    return ctx.pushData(record, dedupeKey);
}

/**
 * Parse one role × location listing page into joined job + company records.
 * Pure function.
 */
export function parseRoleListingsPage(
    html: string,
    searchQuery: string,
): { jobs: JobRecord[]; companies: CompanyRecord[] } {
    const page = extractFeedPayload(html);
    const data = page?.props?.pageProps?.apolloState?.data;
    if (!data) return { jobs: [], companies: [] };

    const scrapedAt = new Date().toISOString();

    // Companies on the page (their highlightedJobListings refs join to jobs).
    const companyBySlug = new Map<string, CompanyRecord>();
    const companyByJobRef = new Map<string, string>();
    for (const [key, value] of Object.entries(data)) {
        if (!key.startsWith('StartupResult:') || !value || typeof value !== 'object') continue;

        const name = typeof value.name === 'string' ? value.name : '';
        const slug = typeof value.slug === 'string' ? value.slug : '';
        if (!name || !slug) continue;

        const company = emptyCompanyRecord();
        company.source = 'startup_role_listings';
        company.companyId =
            typeof value.id === 'string' || typeof value.id === 'number' ? String(value.id) : key.split(':')[1];
        company.name = name;
        company.profileUrl = `https://wellfound.com/company/${slug}`;
        company.description =
            typeof value.highConcept === 'string' && value.highConcept ? value.highConcept : null;
        company.companySize =
            typeof value.companySize === 'string' && value.companySize
                ? value.companySize.replace(/^SIZE_/, '').replace(/_/g, '-')
                : null;
        company.logoUrl = typeof value.logoUrl === 'string' && value.logoUrl ? value.logoUrl : null;
        company.searchQuery = searchQuery || null;
        company.scrapedAt = scrapedAt;
        companyBySlug.set(slug, company);

        const highlighted = Array.isArray(value.highlightedJobListings) ? value.highlightedJobListings : [];
        for (const ref of highlighted) {
            const target = typeof ref === 'string' ? ref : (ref as ApolloRef | undefined)?.__ref;
            if (typeof target === 'string' && target.startsWith('JobListingSearchResult:')) {
                if (!companyByJobRef.has(target)) companyByJobRef.set(target, slug);
            }
        }
    }

    // Jobs on the page, joined to their company via highlightedJobListings.
    const jobs: JobRecord[] = [];
    for (const [key, value] of Object.entries(data)) {
        if (!key.startsWith('JobListingSearchResult:') || !value || typeof value !== 'object') continue;

        const jobId = value.id != null ? String(value.id) : key.split(':')[1];
        const title = typeof value.title === 'string' ? value.title : '';
        if (!title) continue;

        const slug = companyByJobRef.get(key);
        const company = slug ? companyBySlug.get(slug) : undefined;

        const job = emptyJobRecord();
        job.source = 'role_listings';
        job.jobId = jobId;
        job.title = title;
        job.companyName = company?.name ?? null;
        job.companyProfileUrl = company?.profileUrl ?? null;
        job.jobUrl = `https://wellfound.com/jobs/${jobId}`;
        const locationNames = Array.isArray(value.locationNames) ? value.locationNames.map(String) : [];
        job.location = locationNames.length ? locationNames.join(', ') : null;
        job.remote = typeof value.remote === 'boolean' ? value.remote : null;
        job.workplaceType =
            job.remote === true
                ? 'REMOTE'
                : locationNames.length
                    ? 'ONSITE'
                    : null;
        job.salary = typeof value.compensation === 'string' && value.compensation ? value.compensation : null;
        const liveStartAt = typeof value.liveStartAt === 'number' ? value.liveStartAt : null;
        job.postedAt = liveStartAt ? new Date(liveStartAt * 1000).toISOString() : null;
        job.searchQuery = searchQuery || null;
        job.scrapedAt = scrapedAt;
        jobs.push(job);
    }

    // Only companies whose jobs made the cut are exported from this page.
    const companies = [...companyBySlug.values()].filter((c) =>
        jobs.some((j) => j.companyProfileUrl === c.profileUrl),
    );

    return { jobs, companies };
}

/**
 * Collect jobs (and their companies) from the paginated role × location
 * listings. Pages rotate like the startup directory, so volume is not capped
 * at the live feed's pass size. Pure pagination loop — pushes nothing.
 */
async function collectRoleListingsJobs(
    client: WellfoundClient,
    input: NormalizedInput,
    ctx: RunContext,
): Promise<{ jobs: JobRecord[]; companies: CompanyRecord[] }> {
    const jobs = new Map<string, JobRecord>();
    const companies = new Map<string, CompanyRecord>();
    const searchQuery = input.jobKeywords.join(' ');

    const target = input.feedMaxJobs > 0 ? input.feedMaxJobs : Number.POSITIVE_INFINITY;
    const maxPages = Math.min(
        input.feedMaxJobs > 0 ? Math.ceil(input.feedMaxJobs / ROLE_LISTINGS_PAGE_SIZE) : ROLE_LISTINGS_MAX_PAGES,
        ROLE_LISTINGS_MAX_PAGES,
    );

    // Role × location paths to paginate. Input keywords that name a known
    // role are honored first; the canonical roles fill the rest.
    const roleSlugs = [
        ...new Set([
            ...input.jobKeywords
                .map(keywordToRoleSlug)
                .filter((slug): slug is string => Boolean(slug)),
            ...ROLE_SLUGS,
        ]),
    ];
    const paths: string[] = [];
    outer: for (const role of roleSlugs) {
        for (const location of ROLE_LOCATION_SLUGS) {
            paths.push(`${ROLE_LISTINGS_BASE}/${role}/${location}`);
            if (paths.length >= maxPages) break outer;
        }
    }

    let fetched = 0;
    let consecutiveEmpty = 0;
    while (fetched < paths.length && jobs.size < target && consecutiveEmpty < ROLE_LISTINGS_EMPTY_GROUPS_LIMIT) {
        const group = paths.slice(fetched, fetched + ROLE_LISTINGS_PARALLEL_PAGES);
        fetched += group.length;

        const htmls = await Promise.all(group.map((path) => client.fetchHtml(path)));

        let added = 0;
        for (const html of htmls) {
            const parsed = parseRoleListingsPage(html, searchQuery);
            for (const job of parsed.jobs) {
                if (jobs.size >= target) break;
                if (input.feedRemoteOnly && job.remote !== true) continue;
                if (!job.jobId || jobs.has(job.jobId)) continue;
                jobs.set(job.jobId, job);
                added += 1;
            }
            for (const company of parsed.companies) {
                if (company.companyId && !companies.has(company.companyId)) companies.set(company.companyId, company);
            }
        }

        if (added === 0) {
            consecutiveEmpty += 1;
        } else {
            consecutiveEmpty = 0;
            ctx.log.info(
                `Job listings: ${jobs.size} collected (role pages ${fetched - group.length + 1}–${fetched})`,
            );
        }

        await sleep(800 + Math.floor(Math.random() * 700));
    }

    return { jobs: [...jobs.values()], companies: [...companies.values()] };
}

/**
 * Jobs section: paginate the role × location listings (rotating pages, no
 * fixed pass size), then top up from the live feed when the target wants
 * more than the listings yielded. Feed rows pass the same dedupe + caps.
 */
async function runRoleListingsJobs(
    input: NormalizedInput,
    client: WellfoundClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    ctx.log.info('Collecting open job listings…');
    const { jobs, companies } = await collectRoleListingsJobs(client, input, ctx);

    if (!jobs.length) {
        ctx.log.warning(
            'No jobs were collected this time. This is usually temporary — retrying later or with a proxy helps.',
        );
    }

    let pushed = 0;
    for (const job of jobs) {
        if (!state.canContinue()) return;
        const ok = await pushRecord(job, `job:${job.jobUrl}`, ctx, state);
        if (!ok) return;
        pushed += 1;
    }

    // Companies seen alongside the collected jobs (joined rows, same section).
    for (const company of companies) {
        if (!state.canContinue()) return;
        const ok = await pushRecord(company, `company:${company.profileUrl}`, ctx, state);
        if (!ok) return;
    }

    // Fallback: when the listings fell short of the requested cap, top up
    // from the live feed pass (fixed size) — dedupe keeps rows unique.
    if (input.feedMaxJobs > 0 && pushed < input.feedMaxJobs) {
        const jobQuery = input.jobKeywords.join(' ');
        const html = await client.fetchHtml(FEED_PATH, { warmup: !input.enableCompanies });
        const { jobs: feedJobs } = parseFeedEntities(html, jobQuery);
        for (const job of feedJobs) {
            if (!state.canContinue() || pushed >= input.feedMaxJobs) break;
            if (input.feedRemoteOnly && job.remote !== true) continue;
            const ok = await pushRecord(job, `job:${job.jobUrl}`, ctx, state);
            if (!ok) return;
            pushed += 1;
        }
    }
}

/**
 * Run the startup feed feature: companies come from the paginated startup
 * directory (richer rows, unbounded volume); jobs come from the paginated
 * role × location listings, with the live feed pass as a top-up fallback.
 * Each section carries its own keywords. Lead details are added when
 * available — every company is exported either way.
 */
export async function runJobsFeed(
    input: NormalizedInput,
    client: WellfoundClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    // ---- Companies section (paginated directory) ----
    if (input.enableCompanies) {
        const companies = await collectDirectoryCompanies(client, input, ctx);
        if (!companies.length) {
            ctx.log.warning(
                'No companies were collected this time. This is usually temporary — retrying later or with a proxy helps.',
            );
        }

        let pushedCompanies = 0;
        let enrichedUpTo = 0;

        for (const company of companies) {
            if (!state.canContinue()) return;

            // Lead-details pass BEFORE push (adds fields; never drops rows),
            // batched so we never enrich more than one push-window ahead.
            if (input.enableLeadDetails && pushedCompanies >= enrichedUpTo) {
                const batch = companies.slice(enrichedUpTo, enrichedUpTo + LEAD_BATCH);
                if (batch.length) {
                    ctx.log.info(`Adding lead details to ${batch.length} company(ies) when available…`);
                    await mapWithConcurrency(batch, LEAD_CONCURRENCY, async (c) => {
                        try {
                            await enrichCompanyLeadDetails(client, c);
                        } catch (error) {
                            if (error instanceof SpendingLimitReachedError) throw error;
                            // Lead details are best-effort — the row is exported either way.
                            ctx.log.warning(
                                `Lead details unavailable for ${c.name ?? 'this company'}: ${safeErrorMessage(error)}`,
                            );
                        }
                        await sleep(500 + Math.floor(Math.random() * 500));
                    });
                }
                enrichedUpTo += batch.length;
            }

            const ok = await pushRecord(company, `company:${company.profileUrl}`, ctx, state);
            if (!ok) return;
            pushedCompanies += 1;
        }
    }

    // ---- Jobs section (paginated role × location listings; live feed pass
    // is only a top-up when the requested cap exceeds what listings yield) ----
    if (!input.enableJobs) return;
    await runRoleListingsJobs(input, client, ctx, state);
}
