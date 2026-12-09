import type { JobRecord } from '../types.js';
import { cleanText, nowISO } from '../utils/fields.js';
import { extractHtidocid, normalizeShareLink } from '../utils/url.js';

function walk(node: unknown, visit: (value: unknown, path: string[]) => void, path: string[] = []): void {
    visit(node, path);
    if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i += 1) walk(node[i], visit, [...path, String(i)]);
    } else if (node && typeof node === 'object') {
        for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
            walk(value, visit, [...path, key]);
        }
    }
}

function looksLikeJobObject(obj: Record<string, unknown>): boolean {
    const keys = Object.keys(obj).map((k) => k.toLowerCase());
    const hasTitle = keys.some((k) => k.includes('title'));
    const hasCompany = keys.some((k) => k.includes('company'));
    return hasTitle && hasCompany;
}

function jobFromObject(
    obj: Record<string, unknown>,
    context: {
        searchQuery: string | null;
        searchLocation: string | null;
        searchTaskIndex: number | null;
        searchTaskLabel: string | null;
        position: number;
        page: number;
        includeRaw?: boolean;
        domain?: string;
    },
): JobRecord | null {
    const title = cleanText(
        String(obj.title ?? obj.job_title ?? obj.jobTitle ?? obj.name ?? ''),
    );
    const company = cleanText(
        String(obj.company ?? obj.company_name ?? obj.companyName ?? obj.employer ?? ''),
    );
    if (!title && !company) return null;

    const shareLink = normalizeShareLink(
        String(obj.share_link ?? obj.shareLink ?? obj.link ?? obj.url ?? '') || null,
        context.domain,
    );
    const htidocid = extractHtidocid(shareLink) ?? cleanText(String(obj.htidocid ?? obj.docid ?? ''));

    const extensions = Array.isArray(obj.extensions)
        ? obj.extensions.map((x) => cleanText(String(x))).filter(Boolean) as string[]
        : [];

    return {
        featureType: 'job',
        sourceMode: 'aggregator',
        jobId: cleanText(String(obj.job_id ?? obj.jobId ?? htidocid ?? '')),
        htidocid,
        title,
        company,
        location: cleanText(String(obj.location ?? obj.address ?? obj.city ?? '')),
        via: cleanText(String(obj.via ?? obj.source ?? '')),
        postedAt: cleanText(String(obj.posted_at ?? obj.listedAtISO ?? '')),
        postedAtLabel: cleanText(String(obj.posted_at ?? obj.postedAt ?? extensions.find((e) => /ago/i.test(e)) ?? '')),
        scheduleType: cleanText(String(obj.schedule_type ?? obj.scheduleType ?? obj.employment_type ?? '')),
        salary: cleanText(String(obj.salary ?? '')),
        workplaceType: cleanText(String(obj.work_from_home ? 'Remote' : obj.workplaceType ?? '')),
        extensions,
        description: cleanText(String(obj.description ?? obj.descriptionText ?? '')),
        descriptionHtml: null,
        jobHighlights: [],
        applyOptions: [],
        applyLink: null,
        thumbnail: null,
        shareLink,
        jobUrl: null,
        searchQuery: context.searchQuery,
        searchLocation: context.searchLocation,
        searchTaskIndex: context.searchTaskIndex,
        searchTaskLabel: context.searchTaskLabel,
        position: context.position,
        page: context.page,
        scrapedAt: nowISO(),
        raw: context.includeRaw ? obj : undefined,
    };
}

function jobFromTuple(
    tuple: unknown[],
    context: Parameters<typeof jobFromObject>[1],
): JobRecord | null {
    const title = cleanText(typeof tuple[0] === 'string' ? tuple[0] : null);
    const company = cleanText(typeof tuple[1] === 'string' ? tuple[1] : null);
    const location = cleanText(typeof tuple[2] === 'string' ? tuple[2] : null);
    const via = cleanText(typeof tuple[3] === 'string' ? tuple[3] : null);
    const shareLink = normalizeShareLink(typeof tuple[4] === 'string' ? tuple[4] : null, context.domain);
    if (!title && !company && !shareLink) return null;

    const htidocid = extractHtidocid(shareLink);
    return {
        featureType: 'job',
        sourceMode: 'aggregator',
        jobId: htidocid,
        htidocid,
        title,
        company,
        location,
        via,
        postedAt: null,
        postedAtLabel: cleanText(typeof tuple[5] === 'string' ? tuple[5] : null),
        scheduleType: null,
        salary: cleanText(typeof tuple[6] === 'string' ? tuple[6] : null),
        workplaceType: null,
        extensions: [],
        description: cleanText(typeof tuple[7] === 'string' ? tuple[7] : null),
        descriptionHtml: null,
        jobHighlights: [],
        applyOptions: [],
        applyLink: null,
        thumbnail: null,
        shareLink,
        jobUrl: null,
        searchQuery: context.searchQuery,
        searchLocation: context.searchLocation,
        searchTaskIndex: context.searchTaskIndex,
        searchTaskLabel: context.searchTaskLabel,
        position: context.position,
        page: context.page,
        scrapedAt: nowISO(),
    };
}

export function extractAfInitDataBlocks(html: string): unknown[] {
    const blocks: unknown[] = [];
    const pattern = /AF_initDataCallback\(\{key:\s*'([^']+)'[^}]*data:([\s\S]*?)\s*,\s*sideChannel/g;
    for (const match of html.matchAll(pattern)) {
        try {
            blocks.push(JSON.parse(match[2]));
        } catch {
            // skip malformed block
        }
    }
    return blocks;
}

export function parseJobsFromAfData(
    html: string,
    context: Parameters<typeof jobFromObject>[1],
): JobRecord[] {
    const jobs: JobRecord[] = [];
    const seen = new Set<string>();

    for (const block of extractAfInitDataBlocks(html)) {
        walk(block, (value) => {
            if (Array.isArray(value) && value.length >= 4) {
                const maybe = jobFromTuple(value, { ...context, position: jobs.length + 1 });
                if (maybe) {
                    const key = maybe.htidocid ?? maybe.jobId ?? `${maybe.title}|${maybe.company}`;
                    if (!seen.has(key)) {
                        seen.add(key);
                        jobs.push(maybe);
                    }
                }
            }
            if (value && typeof value === 'object' && !Array.isArray(value)) {
                const obj = value as Record<string, unknown>;
                if (looksLikeJobObject(obj)) {
                    const maybe = jobFromObject(obj, { ...context, position: jobs.length + 1 });
                    if (maybe) {
                        const key = maybe.htidocid ?? maybe.jobId ?? `${maybe.title}|${maybe.company}`;
                        if (!seen.has(key)) {
                            seen.add(key);
                            jobs.push(maybe);
                        }
                    }
                }
            }
        });
    }

    return jobs;
}

export function extractNextPageToken(html: string): string | null {
    const patterns = [
        /"next_page_token":"([^"]+)"/,
        /"nextPageToken":"([^"]+)"/,
        /next_page_token=([A-Za-z0-9_\-:%]+)/,
        /data-next-page-token="([^"]+)"/,
    ];
    for (const pattern of patterns) {
        const match = pattern.exec(html);
        if (match?.[1]) return decodeURIComponent(match[1]);
    }
    return null;
}