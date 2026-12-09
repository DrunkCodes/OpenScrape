/**
 * Plain-English industry lookup.
 *
 * People think in trades and sectors — "plumbing", "coffee shop", "software" —
 * while the register indexes every company under its published industry codes.
 * This module bridges the two: it matches what a user types against the
 * official industry descriptions, backed by a small synonym layer for everyday
 * trade words and a curated sector list for one-click discovery.
 */

import { SIC_CODES, type SicCodeEntry } from '../data/sicCodes.js';

/** Shell entities rather than trading businesses — never worth a search. */
const NON_BUSINESS_CODES = new Set(['74990', '98000', '98100', '98200', '99000', '99999']);

/** Words that carry no industry signal. */
const STOPWORDS = new Set([
    'a', 'an', 'and', 'the', 'of', 'for', 'in', 'to', 'with', 'on', 'by', 'or', 'at', 'from',
    'n', 'e', 'c', 'nec', 'other', 'others', 'services', 'service', 'activities', 'activity', 'company', 'business',
]);

/**
 * Everyday words mapped to the vocabulary the official descriptions actually
 * use — people say "plumber", the reference says "Plumbing".
 */
const SYNONYMS: Record<string, string[]> = {
    plumber: ['plumbing'],
    electrician: ['electrical installation'],
    builder: ['construction buildings'],
    roofer: ['roofing'],
    joiner: ['joinery'],
    plasterer: ['plastering'],
    decorator: ['painting'],
    glazier: ['glazing'],
    scaffolder: ['scaffold'],
    surveyor: ['quantity surveying'],
    architect: ['architectural'],
    engineer: ['engineering'],
    software: ['software development'],
    developer: ['software development'],
    programmer: ['software development'],
    it: ['information technology', 'computer'],
    tech: ['software development', 'information technology'],
    saas: ['software development'],
    website: ['web portals', 'software development'],
    seo: ['advertising', 'market research'],
    marketing: ['advertising', 'market research'],
    marketer: ['advertising'],
    pr: ['public relations'],
    branding: ['advertising', 'specialised design'],
    designer: ['specialised design'],
    accountant: ['accounting'],
    bookkeeper: ['bookkeeping'],
    bookkeeping: ['bookkeeping'],
    tax: ['tax consultancy'],
    lawyer: ['solicitors', 'barristers', 'legal'],
    solicitor: ['solicitors'],
    attorney: ['legal'],
    legal: ['legal'],
    consultant: ['management consultancy'],
    consulting: ['management consultancy'],
    dentist: ['dental'],
    doctor: ['medical practice'],
    gp: ['general medical practice'],
    clinic: ['medical practice'],
    therapist: ['physical well-being', 'human health'],
    physio: ['human health'],
    nurse: ['nursing'],
    carer: ['social work', 'residential care'],
    nursery: ['child day-care'],
    daycare: ['child day-care'],
    cafe: ['cafes', 'restaurants'],
    coffee: ['cafes', 'restaurants'],
    restaurant: ['restaurants'],
    takeaway: ['take-away'],
    pub: ['public houses'],
    bar: ['bars'],
    hotel: ['hotels'],
    bnb: ['accommodation'],
    catering: ['event catering'],
    chef: ['food services'],
    shop: ['retail sale in non-specialised stores', 'retail sale via mail order'],
    store: ['retail sale in non-specialised stores', 'retail sale via mail order'],
    ecommerce: ['mail order', 'internet'],
    online: ['internet'],
    dropshipping: ['mail order', 'retail sale'],
    hairdresser: ['hairdressing'],
    barber: ['hairdressing'],
    salon: ['hairdressing', 'beauty'],
    beauty: ['beauty'],
    spa: ['physical well-being', 'beauty'],
    masseuse: ['physical well-being'],
    gym: ['fitness facilities'],
    pt: ['fitness facilities', 'sports and recreation education'],
    coach: ['sports and recreation education', 'management consultancy'],
    cleaner: ['cleaning'],
    cleaning: ['cleaning'],
    janitorial: ['cleaning'],
    courier: ['freight transport by road'],
    delivery: ['freight transport by road'],
    haulage: ['freight transport by road'],
    removals: ['freight transport by road'],
    warehouse: ['warehousing'],
    trucking: ['freight transport by road'],
    mechanic: ['maintenance and repair of motor vehicles'],
    garage: ['maintenance and repair of motor vehicles'],
    car: ['motor vehicles'],
    dealer: ['sale of cars', 'motor vehicles'],
    photographer: ['photographic'],
    videographer: ['video production'],
    translator: ['translation'],
    vet: ['veterinary'],
    security: ['security'],
    recruiter: ['employment placement'],
    recruitment: ['employment placement', 'temporary employment'],
    staffing: ['employment placement', 'human resources'],
    estate: ['real estate'],
    lettings: ['letting'],
    landlord: ['letting', 'real estate'],
    removalscompany: ['freight transport by road'],
    funeral: ['funeral'],
    travel: ['travel agency', 'tour operator'],
    tutor: ['education'],
    training: ['education', 'educational support'],
    manufacturer: ['manufacture'],
    exporter: ['wholesale'],
    wholesaler: ['wholesale'],
    childcare: ['child day-care'],
    solar: ['electrical installation', 'plumbing, heat and air-conditioning installation'],
    panels: ['electrical installation'],
    renewal: ['electrical installation'],

    /*
     * Whole-phrase entries. A multi-word phrase is matched against these
     * before any single-word expansion runs, so "coffee shop" is read as one
     * request for cafés rather than "shop" pulled out of context.
     */
    'coffee shop': ['cafes', 'restaurants'],
    'coffee house': ['cafes', 'restaurants'],
    'tea room': ['cafes'],
    'sandwich shop': ['take-away', 'cafes'],
    'fish and chips': ['take-away'],
    'online store': ['mail order', 'internet'],
    'web design': ['web portals', 'specialised design'],
    'web development': ['software development'],
    'it support': ['information technology', 'computer facilities management'],
    'digital marketing': ['advertising', 'market research'],
    'marketing agency': ['advertising agencies', 'media representation'],
    'recruitment agency': ['employment placement', 'temporary employment'],
    'estate agent': ['real estate agencies'],
    'letting agent': ['real estate agencies'],
    'hair salon': ['hairdressing'],
    'beauty salon': ['hairdressing', 'beauty'],
    'nail salon': ['hairdressing', 'beauty'],
    'car wash': ['maintenance and repair of motor vehicles'],
    'car dealer': ['sale of cars'],
    'office cleaning': ['general cleaning of buildings'],
    'solar panels': ['electrical installation', 'plumbing, heat and air-conditioning installation'],
    'renewable energy': ['electrical installation'],
    'artificial intelligence': ['software development', 'information technology'],
    logistics: ['freight transport by road', 'warehousing'],
    haulier: ['freight transport by road'],
    'property developer': ['development of building projects'],
    'wedding venue': ['hotels', 'other accommodation'],
    'nursing home': ['residential nursing care facilities'],
    'care home': ['residential care activities for the elderly'],
    'driving school': ['driving school activities'],
    'travel agent': ['travel agency'],
    'training provider': ['other education', 'educational support'],
};

const SUFFIXES = [
    'encies', 'ments', 'ances', 'ings', 'ions', 'ancy', 'ency', 'ance', 'ment',
    'ies', 'ied', 'ers', 'ing', 'ion', 'als', 'ed', 'es', 'er', 'al', 's', 'y',
];

/** Light suffix stripping so "plumber" and "plumbing" land on the same stem. */
function stem(word: string): string {
    for (const suffix of SUFFIXES) {
        if (word.length - suffix.length >= 4 && word.endsWith(suffix)) {
            return word.slice(0, -suffix.length);
        }
    }
    return word;
}

function normalizeText(value: string): string {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

/**
 * "coffee shops" and "coffee shop" must lead to the same answer, so a lookup
 * falls back to the singular form before giving up.
 */
function singularize(value: string): string {
    return normalizeText(value)
        .split(' ')
        .map((word) => (word.length >= 5 && word.endsWith('es') ? word.slice(0, -2) : word.length >= 4 && word.endsWith('s') ? word.slice(0, -1) : word))
        .join(' ');
}

function tokensOf(value: string): string[] {
    return normalizeText(value)
        .split(' ')
        .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

function stemsMatch(a: string, b: string): boolean {
    if (a === b) return true;
    if (a.length < 4 || b.length < 4) return false;
    return a.startsWith(b) || b.startsWith(a);
}

interface PreparedCode extends SicCodeEntry {
    words: string[];
    stems: string[];
    /** Description padded with spaces so whole-word phrase tests are exact. */
    padded: string;
}

const PREPARED: PreparedCode[] = SIC_CODES.filter((entry) => !NON_BUSINESS_CODES.has(entry.code)).map((entry) => {
    const words = normalizeText(entry.description).split(' ').filter(Boolean);
    return {
        ...entry,
        words,
        stems: words.map(stem),
        padded: ` ${normalizeText(entry.description)} `,
    };
});

const BY_CODE = new Map(SIC_CODES.map((entry) => [entry.code, entry]));

/** Official description for a code, when it is in the published reference. */
export function lookupSicCode(code: string): SicCodeEntry | undefined {
    return BY_CODE.get(code);
}

export interface IndustryMatch extends SicCodeEntry {
    score: number;
    /** The phrase (keyword or synonym) that produced the match. */
    matchedBy: string;
}

/**
 * Weak single-word coincidences (an incidental shared stem, say) score in the
 * twenties. Only real description matches clear this bar.
 */
const MIN_SCORE = 30;

/** How strongly one phrase describes one code. */
function scorePhrase(phrase: string, target: PreparedCode): number {
    const normalized = normalizeText(phrase);
    if (!normalized) return 0;

    let score = 0;
    if (target.padded.includes(` ${normalized} `)) {
        score += 60;
        if (target.padded.startsWith(` ${normalized} `)) score += 25;
    }

    const phraseTokens = tokensOf(phrase);
    if (!phraseTokens.length) return score;

    const matched = phraseTokens.filter((token) => {
        const tokenStem = stem(token);
        return target.stems.some((candidate) => stemsMatch(candidate, tokenStem));
    }).length;

    if (!matched) return score;
    score += matched * 8;
    if (matched === phraseTokens.length) score += 15;
    return score;
}

/**
 * Every phrase worth testing for a keyword: itself, plus synonyms. A whole
 * phrase match wins outright — otherwise each word is expanded on its own,
 * matching the raw word first and then its stem so "plumbers" finds
 * "plumber".
 */
function phrasesFor(keyword: string): string[] {
    const normalized = normalizeText(keyword);
    const whole = SYNONYMS[normalized] ?? SYNONYMS[singularize(keyword)];
    if (whole) return [keyword, ...whole];

    const phrases = new Set<string>([keyword]);
    for (const token of normalized.split(' ').filter(Boolean)) {
        for (const synonym of synonymsFor(token)) phrases.add(synonym);
    }
    return [...phrases];
}

/** Follow a word back to a known everyday term, through plurals and suffixes. */
function synonymsFor(token: string): string[] {
    const candidates = [
        token,
        stem(token),
        token.replace(/(?:es|s)$/, ''),
        stem(token.replace(/(?:es|s)$/, '')),
    ];
    for (const candidate of candidates) {
        if (candidate.length < 3) continue;
        const found = SYNONYMS[candidate];
        if (found) return found;
    }
    return [];
}

/**
 * Best industry codes for a plain-English keyword, most relevant first.
 * Returns an empty array when nothing in the reference describes it.
 */
export function resolveIndustryKeyword(keyword: string, limit = 3): IndustryMatch[] {
    const phrases = phrasesFor(keyword);
    if (!phrases.length) return [];

    const matches: IndustryMatch[] = [];
    for (const target of PREPARED) {
        let best = 0;
        let matchedBy = '';
        for (const phrase of phrases) {
            const score = scorePhrase(phrase, target);
            if (score > best) {
                best = score;
                matchedBy = phrase;
            }
        }
        if (best >= MIN_SCORE) {
            matches.push({ code: target.code, description: target.description, section: target.section, score: best, matchedBy });
        }
    }

    matches.sort((a, b) => b.score - a.score || a.description.length - b.description.length || a.code.localeCompare(b.code));
    return matches.slice(0, Math.max(1, limit));
}

export interface IndustryPreset {
    /** Stable value stored by the input form. */
    key: string;
    /** Label shown in the picker. */
    label: string;
    /** Published industry codes covered by this sector. */
    codes: string[];
}

/** Curated sectors — one click instead of knowing a single industry code. */
export const INDUSTRY_PRESETS: IndustryPreset[] = [
    { key: 'it_software', label: 'IT & software', codes: ['62012', '62020', '62090'] },
    { key: 'online_retail', label: 'Online retail & e-commerce', codes: ['47910'] },
    { key: 'marketing_advertising', label: 'Marketing & advertising', codes: ['73110', '73120', '73200', '70210'] },
    { key: 'design_media', label: 'Design, media & photography', codes: ['74100', '74201', '74202', '59112'] },
    { key: 'construction', label: 'Construction & building', codes: ['41100', '41201', '41202', '43999'] },
    { key: 'trades', label: 'Trades & home services', codes: ['43210', '43220', '43290', '43910'] },
    { key: 'property', label: 'Property & real estate', codes: ['68100', '68209', '68310', '68320'] },
    { key: 'recruitment', label: 'Recruitment & staffing', codes: ['78109', '78200', '78300'] },
    { key: 'accounting', label: 'Accounting & bookkeeping', codes: ['69201', '69202', '69203'] },
    { key: 'legal', label: 'Legal services', codes: ['69101', '69102', '69109'] },
    { key: 'consulting', label: 'Management consulting', codes: ['70229', '70221', '70100'] },
    { key: 'engineering', label: 'Engineering & technical consulting', codes: ['71121', '71122', '71129', '71200'] },
    { key: 'architecture', label: 'Architecture & planning', codes: ['71111', '71112'] },
    { key: 'environmental', label: 'Environmental consulting & testing', codes: ['74901', '71200'] },
    { key: 'healthcare', label: 'Healthcare & medical practices', codes: ['86210', '86220', '86230', '86900'] },
    { key: 'care', label: 'Care homes & social care', codes: ['87100', '87300', '87900', '88100'] },
    { key: 'childcare', label: 'Childcare & nurseries', codes: ['88910'] },
    { key: 'restaurants', label: 'Restaurants, cafés & takeaways', codes: ['56101', '56102', '56103', '56290'] },
    { key: 'pubs_hotels', label: 'Pubs, hotels & accommodation', codes: ['56301', '56302', '55100', '55900'] },
    { key: 'catering_events', label: 'Catering & events', codes: ['56210', '82301', '82302'] },
    { key: 'retail_shops', label: 'Retail shops', codes: ['47110', '47190'] },
    { key: 'automotive', label: 'Motor trade & vehicle repair', codes: ['45111', '45112', '45200', '45400'] },
    { key: 'logistics', label: 'Freight, logistics & warehousing', codes: ['49410', '52101', '52102', '52103'] },
    { key: 'cleaning', label: 'Cleaning & facilities management', codes: ['81210', '81222', '81100', '81299'] },
    { key: 'security', label: 'Security & investigation', codes: ['80100', '80200', '80300'] },
    { key: 'beauty', label: 'Hairdressing, beauty & wellness', codes: ['96020', '96040'] },
    { key: 'fitness', label: 'Fitness & sports facilities', codes: ['93110', '93130'] },
    { key: 'education', label: 'Education & training', codes: ['85510', '85590', '85600'] },
    { key: 'travel', label: 'Travel agencies & tour operators', codes: ['79110', '79120', '79901'] },
    { key: 'veterinary', label: 'Veterinary services', codes: ['75000'] },
    { key: 'funeral', label: 'Funeral services', codes: ['96030'] },
];

// Both the key and the label are accepted, so a user can type "IT & software"
// or the underlying "it_software" and get the same curated codes.
const PRESETS_BY_ALIAS = new Map<string, IndustryPreset>();
for (const preset of INDUSTRY_PRESETS) {
    for (const form of [normalizeText(preset.key), normalizeText(preset.label)]) {
        PRESETS_BY_ALIAS.set(form, preset);
        PRESETS_BY_ALIAS.set(singularize(form), preset);
    }
}

/** Look a sector up by anything a user might type — key, label, or shorthand. */
export function resolveIndustryPreset(value: string | undefined): IndustryPreset | undefined {
    const needle = normalizeText(value ?? '');
    if (!needle) return undefined;
    return (
        PRESETS_BY_ALIAS.get(needle) ??
        PRESETS_BY_ALIAS.get(needle.replace(/ /g, '_')) ??
        PRESETS_BY_ALIAS.get(singularize(needle))
    );
}
