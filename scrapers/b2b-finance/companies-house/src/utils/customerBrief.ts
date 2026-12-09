/**
 * One-sentence customer brief.
 *
 * People describe a prospect list the way they would describe it to a
 * colleague: "active plumbers in Leeds with websites". This turns that sentence
 * into the individual settings the Actor actually uses — industry, location,
 * company status, incorporation window, size, and the extras worth collecting.
 *
 * Everything it decides is reported back in the run log, and it only ever fills
 * in settings the user left empty. Explicit fields always win.
 */

export interface BriefFindings {
    /** Plain-English industry phrase, when one was described. */
    industry?: string;
    /** City, region, or address fragment. */
    location?: string;
    /** Register status value: active, dissolved, liquidation, administration. */
    status?: string;
    /** True when the brief asked for every status, e.g. "including dissolved". */
    statusExplicitlyAny?: boolean;
    /** Start of the incorporation window (YYYY-MM-DD). */
    incorporatedFrom?: string;
    /** End of the incorporation window (YYYY-MM-DD). */
    incorporatedTo?: string;
    /** How many companies the brief asked for. */
    maxResults?: number;
    /** Extras the brief implied — applied to whichever search section is on. */
    contactDetails?: boolean;
    fullDetails?: boolean;
    enableOfficers?: boolean;
    enableFilingHistory?: boolean;
    enableCharges?: boolean;
    enableSignificantControl?: boolean;
    /** Human-readable account of what was understood. */
    notes: string[];
}

/** Phrases that mark the end of a location, e.g. "in Leeds **with** websites". */
const LOCATION_STOP =
    /\b(with|who|that|which|and|where|having|plus|to|for|about|need|needing|so|because|offering|incorporated|formed|registered|started|created|established|since|after|from|before|prior|last|past|previous|over|under|only|showing|including)\b/;

/**
 * Filler that is never part of an industry phrase. Deliberately excludes "web"
 * so "web design" survives, and keeps sector words like "cleaning" and
 * "design" intact.
 */
const INDUSTRY_NOISE = [
    /* status */
    /\b(active|live|trading|operating|dissolved|closed|insolvent|liquidation|liquidating|administration|receivership)\b/g,
    /* how recently */
    /\b(incorporated|formed|started|created|established|since|after|before|prior|older|than|last|past|previous|years|year|new|newly|recent|recently|startups?|start-ups?)\b/g,
    /* how many */
    /\b(only|plus|over|under|more|less|top|best|biggest|largest|smallest|older|younger)\b/g,
    /* extras worth collecting */
    /\b(websites?|emails?|e-?mails?|phones?|telephones?|contact|contacts|details?|socials?|social|media|linkedin|facebook|instagram|twitter|officers?|directors?|decision|makers?|secretary|secretaries|filings?|history|accounts|annual|returns?|charges?|mortgages?|insolvency|insolvencies|owners?|ownership|psc|shareholders?|beneficial|full|complete|detailed|profiles?|enrich|enriched|reachable)\b/g,
    /\bcompanies\b/g,
    /\bcompany\b/g,
    /\bbusinesses\b/g,
    /\bbusiness\b/g,
    /\bfirms\b/g,
    /\bprospects?\b/g,
    /\bleads?\b/g,
    /\bresults?\b/g,
    /\bclients?\b/g,
    /\bcustomers?\b/g,
    /\blist\b/g,
    /\bfind\b/g,
    /\bsearch\b/g,
    /\bscrape\b/g,
    /\bcollect\b/g,
    /\bget\b/g,
    /\bme\b/g,
    /\bsome\b/g,
    /\ball\b/g,
    /\bthe\b/g,
    /\bthat\b/g,
    /\bwho\b/g,
    /\bwhich\b/g,
    /\bbased\b/g,
    /\blocated\b/g,
    /\bregistered\b/g,
    /\boperating\b/g,
    /\bworking\b/g,
    /\bwith\b/g,
    /\bwithout\b/g,
    /\bhaving\b/g,
    /\bhave\b/g,
    /\bneed\b/g,
    /\bwant\b/g,
    /\blooking\b/g,
    /\bfor\b/g,
    /\bin\b/g,
    /\bnear\b/g,
    /\baround\b/g,
    /\bacross\b/g,
    /\bup\b/g,
    /\bto\b/g,
    /\bonly\b/g,
    /\bplus\b/g,
];

const STATUS_PATTERNS: Array<[RegExp, string]> = [
    [/\b(active|live|trading|still trading|operating)\b/i, 'active'],
    [/\b(dissolved|closed down|struck off)\b/i, 'dissolved'],
    [/\b(liquidation|liquidating|insolvent|insolvency)\b/i, 'liquidation'],
    [/\badministration\b/i, 'administration'],
];

const CONTACT_WORDS = /\b(websites?|emails?|e-mails?|phone|phones|telephone|contact details?|contactable|socials?|social media)\b/i;
const OFFICER_WORDS = /\b(officers?|directors?|decision[- ]makers?|decision makers?|secretar(y|ies)|people|contacts?)\b/i;
const FILING_WORDS = /\b(filings?|filing history|accounts|annual returns?)\b/i;
const CHARGE_WORDS = /\b(charges?|mortgages?|secured lending|insolvency|insolvencies)\b/i;
const OWNERSHIP_WORDS = /\b(owners?|ownership|psc|persons with significant control|beneficial owners?|shareholders?)\b/i;
const ENRICH_WORDS = /\b(full details|enrich|enriched|complete profiles?|full profiles?|detailed profiles?)\b/i;

/**
 * Fragments that have already been turned into a setting — removed from the
 * sentence so they cannot leak into the industry phrase.
 */
const REMOVABLE_FRAGMENTS = [
    /\b(?:up to|at least|as many as)?\s*\d{1,4}\s+(?:companies|businesses|firms|results|leads|prospects)\b/i,
    /\b(?:in|near|around|across|within)\s+[a-z][a-z\s'.-]{1,40}/i,
    /\b(?:last|past|previous)\s+\d{1,2}\s+years?\b/i,
    /\b(?:incorporated|formed|registered|started|created|trading|established|since|after|from)\s+(?:in\s+)?(?:19|20)\d{2}\b/i,
    /\b(?:before|prior to|up to|older than)\s+(?:19|20)\d{2}\b/i,
];

/** Clean a captured location: drop filler, region noise, and trailing punctuation. */
function cleanLocation(value: string): string {
    let text = value.trim().replace(/[.,;!?]+$/, '').replace(/\s+/g, ' ');
    text = text.replace(/^(the|a|an)\s+/i, '').trim();
    // "all of the UK" style entries are not a location filter.
    if (/^(uk|u\.k\.|united kingdom|great britain|britain|england|scotland|wales|northern ireland)$/i.test(text)) return '';
    return text;
}

function extractLocation(sentence: string): { location?: string; remainder: string } {
    const match = /\b(?:in|near|around|across|within)\s+([a-z][a-z\s'.-]{1,40})/i.exec(sentence);
    if (!match) return { remainder: sentence };

    const raw = match[1];
    const stop = LOCATION_STOP.exec(raw);
    const candidate = cleanLocation(stop ? raw.slice(0, stop.index) : raw);
    if (!candidate) {
        // e.g. "in the UK" — recognised, but not a usable location filter.
        return { location: '', remainder: sentence.replace(match[0], ' ') };
    }
    return { location: candidate, remainder: sentence.replace(match[0], ' ') };
}

function cleanIndustry(value: string): string | undefined {
    let text = value.replace(/[^a-z0-9\s&+'-]/gi, ' ');
    for (const pattern of INDUSTRY_NOISE) text = text.replace(pattern, ' ');
    // A stray number ("/ 25") is never part of an industry name.
    text = text.replace(/\b\d+\b/g, ' ');
    text = text.replace(/\s+/g, ' ').trim();
    return text.length >= 3 ? text : undefined;
}

/** Turn one sentence into search settings, plus a note for each decision. */
export function parseCustomerBrief(brief: string, now = new Date()): BriefFindings {
    const findings: BriefFindings = { notes: [] };
    const sentence = String(brief ?? '').trim();
    if (!sentence) return findings;

    // ── Company status ───────────────────────────────────────
    if (/\b(any status|all statuses|including dissolved|active or dissolved|both active and dissolved|whether active)\b/i.test(sentence)) {
        findings.statusExplicitlyAny = true;
        findings.notes.push('Brief → company status: active and dissolved');
    } else {
        for (const [pattern, status] of STATUS_PATTERNS) {
            if (pattern.test(sentence)) {
                findings.status = status;
                break;
            }
        }
    }

    // ── Incorporation window ─────────────────────────────────
    const year = now.getFullYear();
    const lastYears = /\b(?:last|past|previous)\s+(\d{1,2})\s+years?\b/i.exec(sentence);
    const sinceYear = /\b(?:incorporated|formed|registered|started|created|trading|established|since|after|from)\s+(?:in\s+)?((?:19|20)\d{2})\b/i.exec(sentence);
    const beforeYear = /\b(?:before|prior to|up to|older than)\s+((?:19|20)\d{2})\b/i.exec(sentence);

    if (lastYears) {
        const years = Math.min(Math.max(Number.parseInt(lastYears[1], 10), 1), 50);
        findings.incorporatedFrom = `${year - years}-01-01`;
    } else if (sinceYear) {
        findings.incorporatedFrom = `${sinceYear[1]}-01-01`;
    }

    if (beforeYear) {
        findings.incorporatedTo = `${beforeYear[1]}-12-31`;
    } else if (/\b(new|newly formed|recently formed|recent|start-?ups?|young|early stage|early-stage)\b/i.test(sentence)) {
        findings.incorporatedFrom ??= `${year - 2}-01-01`;
    }

    // ── How many ─────────────────────────────────────────────
    const count = /\b(?:up to\s+)?(\d{1,4})\s+(?:companies|businesses|firms|results|leads|prospects)\b/i.exec(sentence);
    if (count) {
        const value = Number.parseInt(count[1], 10);
        if (value >= 1) findings.maxResults = Math.min(value, 500);
    }

    // ── Location ─────────────────────────────────────────────
    const { location, remainder } = extractLocation(sentence);
    if (location !== undefined) {
        if (location) findings.location = location;
        else findings.notes.push('Brief → location: recognised, but the whole UK needs no location filter');
    }

    // ── Industry: whatever is left once the knobs are taken out ──
    let working = remainder;
    for (const fragment of REMOVABLE_FRAGMENTS) working = working.replace(fragment, ' ');
    const industry = cleanIndustry(working);
    if (industry) findings.industry = industry;

    // ── Extras worth collecting ──────────────────────────────
    if (CONTACT_WORDS.test(sentence)) findings.contactDetails = true;
    if (OFFICER_WORDS.test(sentence)) findings.enableOfficers = true;
    if (FILING_WORDS.test(sentence)) findings.enableFilingHistory = true;
    if (CHARGE_WORDS.test(sentence)) findings.enableCharges = true;
    if (OWNERSHIP_WORDS.test(sentence)) findings.enableSignificantControl = true;
    if (ENRICH_WORDS.test(sentence)) findings.fullDetails = true;

    // ── Report ───────────────────────────────────────────────
    if (findings.industry) findings.notes.push(`Brief → industry: "${findings.industry}"`);
    if (findings.location) findings.notes.push(`Brief → location: "${findings.location}"`);
    if (findings.status) findings.notes.push(`Brief → company status: ${findings.status}`);
    if (findings.incorporatedFrom) findings.notes.push(`Brief → incorporated from ${findings.incorporatedFrom}`);
    if (findings.incorporatedTo) findings.notes.push(`Brief → incorporated up to ${findings.incorporatedTo}`);
    if (findings.maxResults) findings.notes.push(`Brief → up to ${findings.maxResults} companies`);

    const extras: string[] = [];
    if (findings.fullDetails) extras.push('full company details');
    if (findings.contactDetails) extras.push('contact details');
    if (findings.enableOfficers) extras.push('officers & directors');
    if (findings.enableFilingHistory) extras.push('filing history');
    if (findings.enableCharges) extras.push('charges & insolvency');
    if (findings.enableSignificantControl) extras.push('ownership');
    if (extras.length) findings.notes.push(`Brief → also collecting: ${extras.join(', ')}`);

    return findings;
}
