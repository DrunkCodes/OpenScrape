import type { Page } from 'playwright';
import type { ApplyOption } from '../types.js';
import { extractHtidocid } from './url.js';

const PANEL_WAIT_MS = 350;

export interface JobLinkEnrichment {
    applyLink: string | null;
    jobUrl: string | null;
    applyOptions: ApplyOption[];
    description: string | null;
}

const EMPLOYER_HOST = /linkedin\.com|indeed\.com|glassdoor\.com|greenhouse\.io|lever\.co|workday|myworkdayjobs|smartrecruiters|jobvite|icims|bamboohr|ashbyhq|jobs\.|careers\./i;
const APPLY_HINT = /apply|career|job|viewjob|posting/i;

function decodeGoogleRedirect(href: string): string {
    if (!href.includes('/url?')) return href;
    const match = /[?&]q=([^&]+)/.exec(href);
    return match ? decodeURIComponent(match[1]) : href;
}

function isEmployerUrl(href: string): boolean {
    if (!href || href.startsWith('javascript:')) return false;
    if (/google\.com|google\.[a-z.]+\/|gstatic\.com|youtube\.com|maps\.google/i.test(href)) return false;
    if (/utm_campaign=google_jobs_apply|linkedin\.com\/jobs|indeed\.com\/viewjob|glassdoor\.com/i.test(href)) return true;
    return EMPLOYER_HOST.test(href) || APPLY_HINT.test(href);
}

function pickBestLink(options: ApplyOption[]): ApplyOption | null {
    if (!options.length) return null;
    const ranked = [...options].sort((a, b) => {
        const score = (link: string | null, title: string | null) => {
            if (!link) return 0;
            if (/linkedin\.com\/jobs/i.test(link)) return 5;
            if (/indeed\.com\/viewjob/i.test(link)) return 4;
            if (/glassdoor\.com/i.test(link)) return 4;
            if (/google_jobs_apply/i.test(link)) return 3;
            if (EMPLOYER_HOST.test(link)) return 2;
            if (/apply/i.test(title ?? '')) return 2;
            return 1;
        };
        return score(b.link, b.title) - score(a.link, a.title);
    });
    return ranked[0] ?? null;
}

export async function extractLinksFromPanel(page: Page): Promise<Pick<JobLinkEnrichment, 'applyLink' | 'jobUrl' | 'applyOptions'>> {
    const raw = await page.locator('a[href]').evaluateAll((anchors) => {
        const seen = new Set<string>();
        const out: Array<{ title: string; link: string }> = [];

        for (const anchor of anchors) {
            let href = anchor.href;
            if (!href) continue;
            if (href.includes('/url?')) {
                const match = /[?&]q=([^&]+)/.exec(href);
                if (match) href = decodeURIComponent(match[1]);
            }
            href = href.split('#')[0];
            if (seen.has(href)) continue;
            seen.add(href);

            const text = (anchor.textContent || anchor.getAttribute('aria-label') || '').trim();
            out.push({ title: text || 'Apply', link: href });
        }
        return out;
    });

    const applyOptions = raw
        .map((item) => ({ title: item.title, link: decodeGoogleRedirect(item.link) }))
        .filter((item) => isEmployerUrl(item.link) && /apply|linkedin|indeed|glassdoor|career|job|viewjob/i.test(`${item.title} ${item.link}`))
        .slice(0, 8);

    const best = pickBestLink(applyOptions);
    const link = best?.link ?? null;

    return {
        applyLink: link,
        jobUrl: link,
        applyOptions,
    };
}

export function mergeLinkEnrichment(
    job: import('../types.js').JobRecord,
    enrichments?: Record<string, JobLinkEnrichment>,
): import('../types.js').JobRecord {
    const key = job.htidocid ?? job.jobId;
    if (!key || !enrichments?.[key]) return job;

    const enriched = enrichments[key];
    return {
        ...job,
        applyLink: enriched.applyLink,
        jobUrl: enriched.jobUrl,
        applyOptions: enriched.applyOptions.length ? enriched.applyOptions : job.applyOptions,
        description: enriched.description ?? job.description,
    };
}

async function enrichCardAtIndex(page: Page, cardIndex: number): Promise<{ htidocid: string; enrichment: JobLinkEnrichment } | null> {
    const card = page.locator('[data-share-url]').nth(cardIndex);
    const shareUrl = await card.getAttribute('data-share-url');
    const htidocid = extractHtidocid(shareUrl ?? undefined);
    if (!htidocid) return null;

    await card.scrollIntoViewIfNeeded().catch(() => undefined);
    await card.click({ timeout: 6000 }).catch(() => undefined);
    await page.waitForTimeout(PANEL_WAIT_MS);
    await page.locator('a[href*="linkedin"], a[href*="indeed"], a[href*="glassdoor"], a[href*="apply"]')
        .first()
        .waitFor({ state: 'attached', timeout: 1500 })
        .catch(() => undefined);

    const links = await extractLinksFromPanel(page);
    return {
        htidocid,
        enrichment: {
            ...links,
            description: null,
        },
    };
}

/** Click each job card on the already-loaded search page and stream apply links. */
export async function enrichJobLinksOnPage(
    page: Page,
    maxJobs: number,
    onJobEnriched?: (htidocid: string, enrichment: JobLinkEnrichment, index: number) => Promise<void>,
    shouldContinue?: () => boolean | Promise<boolean>,
): Promise<Record<string, JobLinkEnrichment>> {
    const enrichments: Record<string, JobLinkEnrichment> = {};
    const count = await page.locator('[data-share-url]').count();
    const limit = Math.min(count, Math.max(1, maxJobs));

    for (let index = 0; index < limit; index += 1) {
        if (shouldContinue && !(await shouldContinue())) break;

        const result = await enrichCardAtIndex(page, index);
        if (!result) continue;

        enrichments[result.htidocid] = result.enrichment;
        if (onJobEnriched) {
            await onJobEnriched(result.htidocid, result.enrichment, index);
        }
    }

    return enrichments;
}