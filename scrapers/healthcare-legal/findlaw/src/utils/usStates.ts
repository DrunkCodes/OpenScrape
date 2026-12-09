/**
 * State names and abbreviations both appear in listings, so the `state` field is
 * normalised to the two-letter code — rows stay filterable whichever source the
 * location came from.
 */
const STATE_CODES: Record<string, string> = {
    alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA',
    colorado: 'CO', connecticut: 'CT', delaware: 'DE', 'district of columbia': 'DC',
    florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL',
    indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA',
    maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN',
    mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV',
    'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY',
    'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK',
    oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC',
    'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT',
    virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI',
    wyoming: 'WY', 'puerto rico': 'PR',
};

const CODE_SET = new Set(Object.values(STATE_CODES));

/** Returns the two-letter code for a state name or abbreviation, else the input unchanged. */
export function toStateCode(value: string | null | undefined): string | null {
    const raw = (value ?? '').trim();
    if (!raw) return null;
    const upper = raw.toUpperCase();
    if (upper.length === 2 && CODE_SET.has(upper)) return upper;
    return STATE_CODES[raw.toLowerCase().replace(/\s+/g, ' ')] ?? raw;
}

/** Title-cases a slug or lower-case place name ("coral-gables" → "Coral Gables"). */
export function toPlaceName(value: string | null | undefined): string | null {
    const raw = (value ?? '').trim();
    if (!raw) return null;
    return raw
        .replace(/[-_]+/g, ' ')
        .toLowerCase()
        .replace(/\b[a-z]/g, (c) => c.toUpperCase())
        .replace(/\bDc\b/g, 'DC');
}
