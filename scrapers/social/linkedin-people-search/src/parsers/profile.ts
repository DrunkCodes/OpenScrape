import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { EducationEntry, ExperienceEntry, ProfileRecord } from '../types.js';
import { cleanText, nowISO, toInt } from '../utils/fields.js';
import { extractJsonLd, findByType } from '../utils/jsonld.js';

function asArray<T = unknown>(value: unknown): T[] {
    if (Array.isArray(value)) return value as T[];
    if (value === undefined || value === null) return [];
    return [value as T];
}

function nameOf(value: unknown): string | null {
    if (!value) return null;
    if (typeof value === 'string') return cleanText(value);
    if (typeof value === 'object') return cleanText(String((value as Record<string, unknown>).name ?? ''));
    return null;
}

const BADGE_HEADLINE_RE =
    /^(creator|top voice|linkedin creator|influencer|premium member|hiring|open to work|speaker|author)(,|\s|$)/i;

function isBadgeHeadline(text: string | null | undefined): boolean {
    if (!text) return false;
    return BADGE_HEADLINE_RE.test(text.trim());
}

interface OgProfileMeta {
    titleLine: string | null;
    title: string | null;
    company: string | null;
    location: string | null;
    summary: string | null;
    connectionsCount: number | null;
    education: EducationEntry[];
    experienceCompanies: string[];
}

function extractOpenGraph($: CheerioAPI): { title: string | null; description: string | null } {
    return {
        title: cleanText($('meta[property="og:title"]').attr('content') ?? ''),
        description: cleanText($('meta[property="og:description"]').attr('content') ?? ''),
    };
}

/** Parse "Title at Company" or "Title | Company" from a headline line. */
export function parseTitleCompany(line: string | null | undefined): { title: string | null; company: string | null } {
    const text = cleanText(line ?? '');
    if (!text) return { title: null, company: null };

    const atMatch = /^(.+?)\s+at\s+(.+)$/i.exec(text);
    if (atMatch) {
        return { title: cleanText(atMatch[1]), company: cleanText(atMatch[2]) };
    }

    const pipeParts = text.split('|').map((p) => cleanText(p)).filter(Boolean);
    if (pipeParts.length >= 2) {
        return { title: pipeParts[0] ?? null, company: pipeParts[1] ?? null };
    }

    return { title: text, company: null };
}

function parseOgProfile(ogTitle: string | null, ogDescription: string | null): OgProfileMeta {
    let titleLine: string | null = null;
    if (ogTitle) {
        const stripped = ogTitle.replace(/\s*\|\s*LinkedIn\s*$/i, '').trim();
        const dashIdx = stripped.indexOf(' - ');
        titleLine = dashIdx >= 0 ? cleanText(stripped.slice(dashIdx + 3)) : null;
    }

    let summary: string | null = null;
    let location: string | null = null;
    let connectionsCount: number | null = null;
    const education: EducationEntry[] = [];
    const experienceCompanies: string[] = [];

    if (ogDescription) {
        const parts = ogDescription.split(' · ').map((p) => cleanText(p)).filter((p): p is string => Boolean(p));
        if (parts[0] && !titleLine) titleLine = parts[0];
        summary = parts.find((p) => p.length > 40 && !/^(experience|location|education):/i.test(p)) ?? parts[1] ?? null;
        const locPart = parts.find((p) => /^location:/i.test(p));
        if (locPart) location = cleanText(locPart.replace(/^location:\s*/i, ''));
        const eduPart = parts.find((p) => /^education:/i.test(p));
        if (eduPart) {
            for (const school of eduPart.replace(/^education:\s*/i, '').split(',').map((s) => cleanText(s)).filter(Boolean)) {
                education.push({ school });
            }
        }
        const expPart = parts.find((p) => /^experience:/i.test(p));
        if (expPart) {
            for (const company of expPart.replace(/^experience:\s*/i, '').split(',').map((s) => cleanText(s)).filter((s): s is string => Boolean(s))) {
                experienceCompanies.push(company);
            }
        }
        const connPart = parts.find((p) => /connections?\s+on\s+linkedin/i.test(p));
        if (connPart) connectionsCount = toInt(connPart.replace(/[^\d+]/g, '').replace('+', ''));
    }

    const parsed = parseTitleCompany(titleLine);
    return {
        titleLine,
        title: parsed.title,
        company: parsed.company,
        location,
        summary,
        connectionsCount,
        education,
        experienceCompanies,
    };
}

function collectContactStrings(value: unknown): string[] {
    return asArray<string>(value).map((v) => cleanText(String(v))).filter(Boolean) as string[];
}

function finalizeProfileFields(
    record: ProfileRecord,
    og: OgProfileMeta,
    jobTitles: string[],
): void {
    if (!record.experience.length && jobTitles.length) {
        record.experience = jobTitles.map((title) => ({ title, company: null }));
    } else if (jobTitles.length) {
        record.experience = record.experience.map((exp, index) => ({
            ...exp,
            title: exp.title ?? jobTitles[index] ?? null,
        }));
    }

    const firstExp = record.experience[0];
    const fromHeadline = parseTitleCompany(record.headline);

    record.currentTitle =
        og.title
        ?? fromHeadline.title
        ?? record.currentTitle
        ?? firstExp?.title
        ?? (jobTitles.length ? jobTitles.join(', ') : null);

    record.currentCompany =
        record.currentCompany
        ?? og.company
        ?? firstExp?.company
        ?? fromHeadline.company
        ?? null;

    if (!record.headline || isBadgeHeadline(record.headline)) {
        record.headline =
            og.titleLine
            ?? (jobTitles.length ? jobTitles.join(', ') : null)
            ?? (record.currentTitle && record.currentCompany
                ? `${record.currentTitle} at ${record.currentCompany}`
                : record.currentTitle)
            ?? record.headline;
    }

    if (!record.summary && og.summary) record.summary = og.summary;
    if (!record.location && og.location) record.location = og.location;
    if (!record.connectionsCount && og.connectionsCount) record.connectionsCount = og.connectionsCount;
    if (!record.education.length && og.education.length) record.education = og.education;
    if (!record.experience.length && og.experienceCompanies.length) {
        record.experience = og.experienceCompanies.map((company) => ({ title: null, company }));
    }
}

/** Merge a richer authenticated record into a public baseline without losing contact fields. */
export function mergeProfileRecords(base: ProfileRecord, richer: ProfileRecord): ProfileRecord {
    const pick = <T>(rich: T | null | undefined, fallback: T | null | undefined): T | null =>
        rich !== null && rich !== undefined && rich !== '' ? rich : (fallback ?? null);

    return {
        ...base,
        ...richer,
        publicIdentifier: pick(richer.publicIdentifier, base.publicIdentifier),
        urn: pick(richer.urn, base.urn),
        fullName: pick(richer.fullName, base.fullName) ?? base.fullName,
        firstName: pick(richer.firstName, base.firstName),
        lastName: pick(richer.lastName, base.lastName),
        headline: pick(richer.headline, base.headline),
        summary: pick(richer.summary, base.summary),
        location: pick(richer.location, base.location),
        country: pick(richer.country, base.country),
        industry: pick(richer.industry, base.industry),
        currentTitle: pick(richer.currentTitle, base.currentTitle),
        currentCompany: pick(richer.currentCompany, base.currentCompany),
        connectionsCount: richer.connectionsCount ?? base.connectionsCount,
        followersCount: richer.followersCount ?? base.followersCount,
        pictureUrl: pick(richer.pictureUrl, base.pictureUrl),
        experience: richer.experience.length ? richer.experience : base.experience,
        education: richer.education.length ? richer.education : base.education,
        skills: richer.skills.length ? richer.skills : base.skills,
        languages: richer.languages.length ? richer.languages : base.languages,
        certifications: richer.certifications.length ? richer.certifications : base.certifications,
        websites: [...new Set([...base.websites, ...richer.websites])],
        emails: [...new Set([...base.emails, ...richer.emails])],
        phoneNumber: richer.phoneNumber ?? base.phoneNumber,
        socialLinks: { ...base.socialLinks, ...richer.socialLinks },
        contactPageUrl: richer.contactPageUrl ?? base.contactPageUrl,
        currentCompanyInfo: richer.currentCompanyInfo ?? base.currentCompanyInfo,
        wikidata: richer.wikidata ?? base.wikidata,
        github: richer.github ?? base.github,
        source: 'voyager',
        searchQuery: base.searchQuery ?? richer.searchQuery,
        scrapedAt: nowISO(),
        raw: richer.raw ?? base.raw,
    };
}

/** Parse a public profile page (no auth) using JSON-LD and Open Graph metadata. */
export function parsePublicProfile(
    html: string,
    profileUrl: string,
    options: { includeRaw?: boolean; searchQuery?: string | null } = {},
): ProfileRecord | null {
    const $ = cheerio.load(html);
    const blocks = extractJsonLd($);
    const person = findByType(blocks, 'Person');
    if (!person) return null;

    const address = person['address'] as Record<string, unknown> | undefined;
    const worksFor = asArray<Record<string, unknown>>(person['worksFor']);
    const alumniOf = asArray<Record<string, unknown>>(person['alumniOf']);
    const jobTitles = asArray<string>(person['jobTitle']).map((t) => cleanText(t)).filter(Boolean) as string[];
    const meta = extractOpenGraph($);
    const og = parseOgProfile(meta.title, meta.description);

    const interaction = asArray<Record<string, unknown>>(person['interactionStatistic']);
    let followers: number | null = null;
    for (const stat of interaction) {
        const desc = String(stat['name'] ?? stat['interactionType'] ?? '').toLowerCase();
        if (desc.includes('follow')) followers = toInt(stat['userInteractionCount']);
    }

    const publicId = /linkedin\.com\/in\/([^/?#]+)/i.exec(String(person['url'] ?? profileUrl))?.[1] ?? null;
    const fullName = cleanText(String(person['name'] ?? ''));
    const [firstName, ...rest] = (fullName ?? '').split(' ');
    const websites = asArray<string>(person['sameAs'])
        .map((s) => String(s))
        .filter((s) => /^https?:\/\//i.test(s) && !/linkedin\.com/i.test(s));

    const emails = collectContactStrings(person['email']);
    const phoneCandidates = [
        ...collectContactStrings(person['telephone']),
        ...collectContactStrings(person['phone']),
    ];
    const phoneNumber = phoneCandidates[0] ?? null;

    const experience: ExperienceEntry[] = worksFor.map((w, index) => ({
        title: jobTitles[index] ?? null,
        company: nameOf(w),
        companyUrl: (w['url'] as string) ?? null,
    }));
    const education: EducationEntry[] = alumniOf
        .filter((a) => {
            const url = String((a as Record<string, unknown>)['url'] ?? '');
            const name = nameOf(a) ?? '';
            return /\/school\//i.test(url)
                || /university|college|institute|school|academy/i.test(name);
        })
        .map((a) => ({
            school: nameOf(a),
        }));

    const disambig = cleanText(String(person['disambiguatingDescription'] ?? ''));
    const headline = isBadgeHeadline(disambig)
        ? (og.titleLine ?? (jobTitles.length ? jobTitles.join(', ') : null))
        : (disambig || og.titleLine || (jobTitles.length ? jobTitles[0] : null));

    const record: ProfileRecord = {
        featureType: 'profile',
        publicIdentifier: publicId,
        urn: null,
        profileUrl,
        firstName: firstName ? cleanText(firstName) : null,
        lastName: rest.length ? cleanText(rest.join(' ')) : null,
        fullName,
        headline,
        summary: cleanText(String(person['description'] ?? '')) || og.summary,
        location: cleanText(String(address?.['addressLocality'] ?? '')) || og.location,
        country: cleanText(String(address?.['addressCountry'] ?? '')),
        industry: null,
        currentTitle: og.title ?? jobTitles[0] ?? experience[0]?.title ?? null,
        currentCompany: nameOf(worksFor[0]) ?? og.company ?? experience[0]?.company ?? null,
        connectionsCount: og.connectionsCount,
        followersCount: followers,
        pictureUrl: typeof person['image'] === 'object'
            ? (((person['image'] as Record<string, unknown>)['contentUrl'] as string) ?? null)
            : (person['image'] as string) ?? null,
        experience,
        education,
        skills: [],
        languages: asArray<Record<string, unknown>>(person['knowsLanguage']).map((l) => nameOf(l)).filter(Boolean) as string[],
        certifications: asArray<string>(person['awards']).map((a) => cleanText(a)).filter(Boolean) as string[],
        websites,
        emails,
        phoneNumber,
        socialLinks: {},
        contactPageUrl: null,
        contactDiscovery: null,
        wikidata: null,
        github: null,
        source: 'public',
        searchQuery: options.searchQuery ?? null,
        scrapedAt: nowISO(),
        raw: options.includeRaw ? person : undefined,
    };

    finalizeProfileFields(record, og, jobTitles);
    return record;
}

/**
 * Parse the authenticated profile API response.
 * Field access is defensive because the schema evolves.
 */
export function parseVoyagerProfile(
    data: Record<string, unknown>,
    profileUrl: string,
    options: { includeRaw?: boolean; searchQuery?: string | null } = {},
): ProfileRecord {
    const profile = (data['profile'] as Record<string, unknown>) ?? data;
    const positions = collectElements(data['positionView']);
    const educations = collectElements(data['educationView']);
    const skills = collectElements(data['skillView']).map((s) => cleanText(String(s['name'] ?? ''))).filter(Boolean) as string[];
    const languages = collectElements(data['languageView']).map((l) => cleanText(String(l['name'] ?? ''))).filter(Boolean) as string[];
    const certifications = collectElements(data['certificationView']).map((c) => cleanText(String(c['name'] ?? ''))).filter(Boolean) as string[];

    const experience: ExperienceEntry[] = positions.map((p) => ({
        title: cleanText(String(p['title'] ?? '')),
        company: cleanText(String(p['companyName'] ?? '')),
        location: cleanText(String(p['locationName'] ?? '')),
        description: cleanText(String(p['description'] ?? '')),
        dateRange: formatDateRange(p['timePeriod']),
    }));
    const education: EducationEntry[] = educations.map((e) => ({
        school: cleanText(String(e['schoolName'] ?? '')),
        degree: cleanText(String(e['degreeName'] ?? '')),
        field: cleanText(String(e['fieldOfStudy'] ?? '')),
        dateRange: formatDateRange(e['timePeriod']),
    }));

    const location = profile['geoLocationName'] ?? profile['locationName'];
    const firstPosition = positions[0];
    const headline = cleanText(String(profile['headline'] ?? ''));
    const fromHeadline = parseTitleCompany(headline);

    const record: ProfileRecord = {
        featureType: 'profile',
        publicIdentifier: (profile['miniProfile'] as Record<string, unknown>)?.['publicIdentifier'] as string
            ?? (profile['publicIdentifier'] as string)
            ?? /linkedin\.com\/in\/([^/?#]+)/i.exec(profileUrl)?.[1]
            ?? null,
        urn: (profile['entityUrn'] as string) ?? null,
        profileUrl,
        firstName: cleanText(String(profile['firstName'] ?? '')),
        lastName: cleanText(String(profile['lastName'] ?? '')),
        fullName: cleanText(`${profile['firstName'] ?? ''} ${profile['lastName'] ?? ''}`),
        headline,
        summary: cleanText(String(profile['summary'] ?? '')),
        location: cleanText(String(location ?? '')),
        country: null,
        industry: cleanText(String(profile['industryName'] ?? '')),
        currentTitle: firstPosition ? cleanText(String(firstPosition['title'] ?? '')) : fromHeadline.title,
        currentCompany: firstPosition ? cleanText(String(firstPosition['companyName'] ?? '')) : fromHeadline.company,
        connectionsCount: toInt(data['connectionsCount'] ?? profile['connectionsCount']),
        followersCount: toInt(data['followersCount'] ?? profile['followersCount']),
        pictureUrl: extractPicture(profile),
        experience,
        education,
        skills,
        languages,
        certifications,
        websites: [],
        emails: [],
        phoneNumber: null,
        socialLinks: {},
        contactPageUrl: null,
        contactDiscovery: null,
        wikidata: null,
        github: null,
        source: 'voyager',
        searchQuery: options.searchQuery ?? null,
        scrapedAt: nowISO(),
        raw: options.includeRaw ? data : undefined,
    };

    finalizeProfileFields(record, {
        titleLine: headline,
        title: record.currentTitle,
        company: record.currentCompany,
        location: null,
        summary: null,
        connectionsCount: null,
        education: [],
        experienceCompanies: [],
    }, []);
    return record;
}

function collectElements(view: unknown): Record<string, unknown>[] {
    if (!view || typeof view !== 'object') return [];
    const elements = (view as Record<string, unknown>)['elements'];
    return Array.isArray(elements) ? (elements as Record<string, unknown>[]) : [];
}

function formatDateRange(timePeriod: unknown): string | null {
    if (!timePeriod || typeof timePeriod !== 'object') return null;
    const tp = timePeriod as Record<string, unknown>;
    const start = tp['startDate'] as Record<string, unknown> | undefined;
    const end = tp['endDate'] as Record<string, unknown> | undefined;
    const fmt = (d?: Record<string, unknown>) => (d ? `${d['month'] ?? ''}/${d['year'] ?? ''}`.replace(/^\//, '') : '');
    const s = fmt(start);
    const e = end ? fmt(end) : 'Present';
    if (!s && !e) return null;
    return `${s} - ${e}`.trim();
}

function extractPicture(profile: Record<string, unknown>): string | null {
    const pic = profile['miniProfile'] as Record<string, unknown> | undefined;
    const picture = (pic?.['picture'] ?? profile['picture']) as Record<string, unknown> | undefined;
    const artifacts = (picture?.['com.linkedin.common.VectorImage'] as Record<string, unknown> | undefined)?.['rootUrl'];
    return artifacts ? String(artifacts) : null;
}