import * as cheerio from 'cheerio';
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

/** Parse a public profile page (no auth) using its JSON-LD Person block. */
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

    const experience: ExperienceEntry[] = worksFor.map((w) => ({
        title: null,
        company: nameOf(w),
        companyUrl: (w['url'] as string) ?? null,
    }));
    const education: EducationEntry[] = alumniOf.map((a) => ({
        school: nameOf(a),
    }));

    return {
        featureType: 'profile',
        publicIdentifier: publicId,
        urn: null,
        profileUrl,
        firstName: firstName ? cleanText(firstName) : null,
        lastName: rest.length ? cleanText(rest.join(' ')) : null,
        fullName,
        headline: cleanText(String(person['disambiguatingDescription'] ?? jobTitles[0] ?? '')),
        summary: cleanText(String(person['description'] ?? '')),
        location: cleanText(String(address?.['addressLocality'] ?? '')),
        country: cleanText(String(address?.['addressCountry'] ?? '')),
        industry: null,
        currentTitle: jobTitles[0] ?? null,
        currentCompany: nameOf(worksFor[0]),
        connectionsCount: null,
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
        corporateEmails: [],
        wikidata: null,
        github: null,
        source: 'public',
        searchQuery: options.searchQuery ?? null,
        scrapedAt: nowISO(),
        raw: options.includeRaw ? person : undefined,
    };
}

/**
 * Parse the authenticated Voyager `profileView` response. This endpoint returns a
 * rich, denormalized object with profile, positions, educations, skills, languages,
 * and certifications. Field access is defensive because the schema evolves.
 */
export function parseVoyagerProfile(
    data: Record<string, unknown>,
    profileUrl: string,
    options: { includeRaw?: boolean; searchQuery?: string | null } = {},
): ProfileRecord {
    const profile = (data['profile'] as Record<string, unknown>) ?? data;
    const positions = collectElements(data['positionView']) ;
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

    return {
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
        headline: cleanText(String(profile['headline'] ?? '')),
        summary: cleanText(String(profile['summary'] ?? '')),
        location: cleanText(String(location ?? '')),
        country: null,
        industry: cleanText(String(profile['industryName'] ?? '')),
        currentTitle: firstPosition ? cleanText(String(firstPosition['title'] ?? '')) : null,
        currentCompany: firstPosition ? cleanText(String(firstPosition['companyName'] ?? '')) : null,
        connectionsCount: toInt(data['connectionsCount'] ?? profile['connectionsCount']),
        followersCount: toInt(data['followersCount'] ?? profile['followersCount']),
        pictureUrl: extractPicture(profile),
        experience,
        education,
        skills,
        languages,
        certifications,
        websites: [],
        corporateEmails: [],
        wikidata: null,
        github: null,
        source: 'voyager',
        searchQuery: options.searchQuery ?? null,
        scrapedAt: nowISO(),
        raw: options.includeRaw ? data : undefined,
    };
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
