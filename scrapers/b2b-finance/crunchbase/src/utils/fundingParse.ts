/**
 * Shared funding-news parser — turns funding announcements into structured
 * company leads. Pure TS, zero dependencies. Emits one FundingMention per
 * distinct company found in an article (multi-company roundups produce
 * multiple leads).
 */

export interface FundingMention {
    company: string;
    amountUsd: number | null;
    amountDisplay: string | null;
    stage: string | null;
    investors: string[];
    sentence: string;
    isPrimary: boolean;
    /** True when the raise is an investment-firm raising its own fund (skip as a company lead). */
    isInvestorFund?: boolean;
    /** Lead investor when the headline names one ("Sequoia leads $1B round for X"). */
    leadInvestor?: string;
}

const RAISE_VERBS =
    /(raises|raised|secures|secured|lands|landed|closes|closed|picks up|picked up|grabs|grabbed|scores|scored|banks|banked|bags|bagged|nabs|nabbed|wins|won|announces|announced|notches|notched|nets|netted)\b/i;

/** Normalize a money amount in text to USD + a display string. */
export function parseAmount(text: string): { usd: number; display: string } | null {
    if (!text) return null;
    const patterns: Array<{ re: RegExp; mult: number }> = [
        { re: /\$\s*([\d][\d,.]*)\s*(billion|bn|b)\b/i, mult: 1_000_000_000 },
        { re: /\$\s*([\d][\d,.]*)\s*(million|mn|m)\b/i, mult: 1_000_000 },
        { re: /\$\s*([\d][\d,.]*)\s*(thousand|k)\b/i, mult: 1_000 },
        { re: /\$\s*([\d][\d,.]*)/, mult: 1 },
        { re: /(?:usd|us\$)\s*([\d][\d,.]*)\s*(billion|million|m|b)?\b/i, mult: 1 },
    ];
    for (const p of patterns) {
        const m = p.re.exec(text);
        if (!m) continue;
        const num = Number.parseFloat(m[1].replace(/,/g, ''));
        if (!Number.isFinite(num)) continue;
        let mult = p.mult;
        if (p.re.source.includes('usd')) {
            const unit = (m[2] ?? '').toLowerCase();
            if (unit === 'b' || unit === 'billion') mult = 1_000_000_000;
            else if (unit === 'm' || unit === 'million') mult = 1_000_000;
        }
        const usd = Math.trunc(num * mult);
        if (usd <= 0) continue;
        let unit = (m[2] ?? '').toLowerCase();
        if (unit === 'm' || unit === 'mn') unit = 'million';
        else if (unit === 'b' || unit === 'bn') unit = 'billion';
        else if (unit === 'k') unit = 'thousand';
        return { usd, display: `$${m[1].replace(/,/g, '')}${unit ? ` ${unit}` : ''}` };
    }
    return null;
}

/** Normalize a funding stage mention to a canonical label. */
export function parseStage(text: string): string | null {
    if (!text) return null;
    const m = /\b(pre[- ]seed|seed|series\s*[a-zA-Z]|series[- ][a-zA-Z]|growth(?: round)?|late[- ]stage|venture(?: round| debt)?|debt(?: round)?|grant|acquisition financing)\b/i.exec(text);
    if (!m) return null;
    let s = m[1].trim();
    if (/^series/i.test(s)) {
        const letter = /series[- ]([a-zA-Z])/i.exec(s)?.[1];
        if (letter) s = `Series ${letter.toUpperCase()}`;
    } else {
        s = s
            .split(/[\s-]+/)
            .map((w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w))
            .join(' ');
    }
    return s;
}

function cleanInvestorList(raw: string): string[] {
    const out: string[] = [];
    const parts = raw.split(/\s*,\s*|\s+and\s+|\s*&\s*|\s*\+\s*/i);
    for (const p of parts) {
        const t = p
            .replace(/^(including|such as|among others|and others|others|led by|co-led by|backed by|from|and)\s*/i, '')
            // Cut trailing clause words so the name ends clean: "Felicis prior to the acquisition"
            .replace(/\s+(?:prior to|before|after|during|as part of|in the|in a|in its|at the|with the|to the|from the|and others|among others|including|with participation from|round|deal|acquisition|announcement|transaction)\b.*$/i, '')
            .replace(/[.;:]+$/, '')
            .trim();
        if (!t || t.length < 2) continue;
        if (/^(and|or|others|among others|etc\.?)$/i.test(t)) continue;
        // Investor names start uppercase unless they're known lowercase brands (a16z, yc…)
        if (!/^[A-Z0-9]/.test(t) && !/^(a16z|yc|sv angel|gsv|ggv|first round|homebrew|lux|usv|nfx)/i.test(t)) continue;
        if (!out.includes(t)) out.push(t);
    }
    return out.slice(0, 12);
}

/** Extract investor names from a sentence. */
export function extractInvestors(sentence: string): string[] {
    if (!sentence) return [];
    const out: string[] = [];
    const patterns = [
        /led by\s+([^.;,]+)/i,
        /co-led by\s+([^.;,]+)/i,
        /backed by\s+([^.;,]+)/i,
        /with participation from\s+([^.;]+)/i,
        /from investors[,\s]+including\s+([^.;]+)/i,
        /(?:investors|backers)[,\s]+(?:including|such as)\s+([^.;]+)/i,
        /(?:investors|backers)\s+(?:include|included)\s+([^.;]+)/i,
    ];
    for (const p of patterns) {
        const m = p.exec(sentence);
        if (!m) continue;
        for (const inv of cleanInvestorList(m[1])) {
            if (!out.includes(inv)) out.push(inv);
        }
    }
    return out;
}

const COMPANY_WORD = "[A-Z0-9][\\w&.'-]*";
const COMPANY_NAME = `${COMPANY_WORD}(?:\\s+${COMPANY_WORD})*`;

/**
 * Extract the primary company from a funding headline.
 * Handles: "X raises $25M…", "X announces $120M Series C", "X backs Y",
 * "Y Combinator-backed X raises…", "Exclusive: X secures…".
 */
function isValidCompanyName(name: string): boolean {
    const words = name.split(/\s+/);
    if (!words.length || words.length > 5) return false;
    if (words.some((w) => NON_BRAND_WORDS.has(w.toLowerCase()))) return false;
    // Reject single-letter remnants (series letters: "Series B") and generic descriptors
    if (words[0].length < 2) return false;
    if (/\b[a-z]+-based\b/i.test(name)) return false;
    return true;
}

export function companyFromHeadline(headline: string): { company: string | null; investor?: string; verb?: string } {
    let h = String(headline || '').trim();
    h = h.replace(/^(exclusive|breaking|watch):\s*/i, '');
    h = h.replace(/^([a-z0-9 .-]+\s+-backed)\s+/i, ''); // "Y Combinator-backed X"
    h = h.replace(/^\$[\d.,]+\s*(million|billion|m|b)?\s*(round|raise|for)\s+/i, '');
    // "Sequoia's Shaun Maguire leads…" — remember the possessive as the lead investor
    let leadInvestor: string | undefined;
    const poss = /^([A-Z][\w&.'-]*)'s\s+/.exec(h);
    if (poss) {
        leadInvestor = poss[1];
        h = h.slice(poss[0].length); // "India's Yulu raises…" → "Yulu raises…"
    }
    h = h.replace(/^(?:[A-Z][\w.'-]+(?:-|\s+|,\s+))*[A-Z][\w.'-]+-based\s+/i, ''); // "San Francisco-based X raises…" → "X raises…"

    // "X leads $1B round for Y" / "X leads round into Y" → investor X, company Y
    // Company is the last capitalized sequence in the tail (descriptors like
    // "nuclear startup" sit before it: "round for nuclear startup Valar Atomics").
    const leads = new RegExp(
        `^(${COMPANY_NAME})\\s+leads?\\s+(?:\\$[\\d.,]+\\s*(?:million|billion|m|b)?\\w*\\s+)?round\\s+(?:for|into|in)\\s+(.+)$`,
        'i',
    ).exec(h);
    if (leads) {
        const tail = leads[2].trim();
        const capSeq = tail.match(/([A-Z][\w&.'-]+(?:\s+[A-Z][\w&.'-]+)*)/g) ?? [];
        const company = capSeq[capSeq.length - 1];
        if (company && isValidCompanyName(company)) {
            return { company, investor: leadInvestor || leads[1], verb: 'leads' };
        }
    }

    // "X backs Y to …" → investor X funds company Y
    const backs = new RegExp(`^(${COMPANY_NAME})\\s+backs\\s+(${COMPANY_NAME})`, 'i').exec(h);
    if (backs && isValidCompanyName(backs[2])) return { company: backs[2], investor: backs[1], verb: 'backs' };

    const m = new RegExp(`^(${COMPANY_NAME})\\s+(${RAISE_VERBS.source})(?:\\s+(?:a|an|another|new|its|their|fresh))?`, 'i').exec(h);
    if (m) {
        const company = m[1];
        if (isValidCompanyName(company)) return { company, verb: m[2] };
    }

    // "X closes $25M round" variant already covered by verbs; "X, Y raise …" multi
    return { company: null };
}

/** Is this raise actually an investment firm raising its own fund (not a company)? */
export function isInvestorFundRaise(sentence: string): boolean {
    if (!sentence) return false;
    const s = String(sentence);
    // Money followed (within ~60 chars) by a "fund" noun — but not the infinitive
    // "to fund" ("raised $10M to fund expansion" is a company raising money).
    return /\$\s*[\d][\d,.]*\s*(?:million|billion|m|b)?[\w\s,'.-]{0,60}?(?<!to\s)funds?\b/i.test(s);
}

const SENTENCE_SPLIT = /(?<=[.!?])\s+(?=[A-Z"“])/;

const NON_BRAND_WORDS = new Set([
    'the', 'a', 'an', 'to', 'for', 'and', 'with', 'of', 'from', 'at', 'in', 'on',
    'its', 'their', 'his', 'her', 'this', 'that', 'these', 'those', 'our', 'it', 'they',
    'we', 'you', 'what', 'who', 'why', 'how', 'into', 'after', 'before', 'over',
    'under', 'between', 'during', 'by', 'as', 'or', 'but', 'so', 'if', 'then', 'than',
    'when', 'where', 'which', 'there', 'here', 'meanwhile', 'however', 'today',
    'yesterday', 'earlier', 'later', 'now', 'plus', 'also', 'already', 'still',
    'recently', 'additionally', 'notably', 'separately', 'elsewhere', 'both',
    'further', 'more', 'most', 'one', 'two', 'three', 'four', 'five', 'six', 'seven',
    'eight', 'nine', 'ten', 'dozens', 'hundreds', 'thousands', 'million', 'billion',
    'couple', 'few', 'several', 'many', 'much', 'some', 'any', 'all', 'each', 'every',
    'raises', 'raised', 'secures', 'secured', 'lands', 'landed', 'closes', 'closed',
    'backs', 'backed', 'acquires', 'acquired', 'buys', 'bought', 'announces',
    'announced', 'launches', 'launched', 'wins', 'won', 'nabs', 'nabbed', 'grabs',
    'grabbed', 'scores', 'scored', 'adds', 'added', 'hires', 'hired', 'gets', 'got',
    'eyes', 'plans', 'tops', 'hits', 'reaches', 'expands', 'expanded',
    'unveils', 'unveiled', 'reveals', 'revealed', 'introduces',
    'introduced', 'shuts', 'cuts', 'slashes', 'offers', 'offered',
    'launch', 'meet', 'inside', 'first', 'second', 'third', 'new', 'top', 'best',
    'latest', 'exclusive', 'breaking', 'watch', 'series', 'round', 'funding',
    'valuation', 'raise', 'financing', 'investment', 'deal', 'money',
    'total', 'amount', 'cash', 'revenue', 'growth', 'company', 'startup', 'firm',
    'business', 'startups', 'companies', 'other', 'along', 'amid', 'amidst',
    'despite', 'following', 'fast', 'growing', 'faster', 'fastest',
    'biggest', 'largest', 'smallest', 'leading', 'major', 'minor', 'global', 'local',
    'newly', 'newest', 'emerging', 'nascent', 'high', 'higher', 'low', 'lower',
    'u.s.', 'us', 'usa', 'uk', 'eu', 'led', 'co-led', 'founded', 'founding',
    'january', 'february', 'march', 'april', 'june', 'july', 'august',
    'september', 'october', 'november', 'december',
    // Sentence-opener connectives often mistaken for brands in body text
    'collectively', 'related', 'overall', 'together', 'meanwhile',
    'specifically', 'currently', 'importantly', 'similarly', 'likewise',
    'accordingly', 'consequently', 'furthermore', 'moreover', 'nevertheless',
    'nonetheless', 'otherwise', 'instead', 'rather', 'indeed', 'namely',
    // Demonyms/geographic adjectives that open sentences ("Israeli startup X raised…")
    'israeli', 'indian', 'american', 'british', 'chinese', 'german', 'french',
    'brazilian', 'african', 'european', 'asian', 'spanish', 'canadian',
    'australian', 'mexican', 'japanese', 'korean', 'singaporean', 'indonesian',
    'nigerian', 'egyptian', 'swedish', 'norwegian', 'danish', 'finnish',
    'dutch', 'belgian', 'swiss', 'austrian', 'polish', 'italian', 'irish',
    'scottish', 'welsh', 'nordic', 'latam', 'apac', 'global',
    // The source's own brand must never become a "company"
    'crunchbase', 'crunchbase news', 'crunchbase data', 'techcrunch',
]);

const NUMBER_WORD = /^(?:eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|dozen|dozens|score|couple|few|several|many|much|some|any|all|each|every|various|multiple|numerous|countless)$/;

/**
 * Best-effort brand guess from a non-funding headline ("Robinhood to list a
 * fund…" → "Robinhood"). Used for general news modes; funding modes use the
 * stricter raise-verb extraction.
 */
export function guessCompanyFromHeadline(headline: string): string | null {
    let h = String(headline || '').trim();
    h = h.replace(/^(exclusive|breaking|watch|techcrunch)\s*[:|]?\s*/i, '');
    h = h.replace(/^(how to|what is|what are|why is|review|interview|the rise of|meet the|a look at|an inside look at|inside)\s+/i, '');
    const m = new RegExp(`^(${COMPANY_NAME})`).exec(h);
    if (!m) return null;
    const words = m[1].split(/\s+/).slice(0, 4);
    const brand: string[] = [];
    for (const w of words) {
        if (NON_BRAND_WORDS.has(w.toLowerCase())) break;
        brand.push(w);
    }
    if (!brand.length) return null;
    const company = brand.join(' ');
    if (company.length > 40) return null;
    return company;
}

function stripParens(s: string): string {
    return s.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

function companyFromSentence(sentence: string): string | null {
    // "Celcoin, a Brazilian provider …, closed on $120 million …" → Celcoin
    const beforeVerb = sentence.split(/\b(closed on|raised|secured|landed|picked up|grabbed|scored|banked|bagged|nabbed|notched|announced)\b/i)[0] ?? '';
    let first = beforeVerb.trim().replace(/^["“'‘]+/, '');
    if (!first) return null;

    // Strip leading possessives: "India's Yulu raises…" → "Yulu raises…"
    first = first.replace(/^[A-Z][\w&.'-]*'s\s+/, '');
    // Strip leading geographic descriptors: "San Francisco-based X raises…" → "X raises…"
    first = first.replace(/^(?:[A-Z][\w.'-]+(?:-|\s+|,\s+))*[A-Z][\w.'-]+-based\s+/i, '');
    // Strip leading "X, a …" intro clauses where X is a descriptor ("U.S.-based startup,")
    first = first.replace(/^(?:[A-Z][\w.'-]*-based|[A-Z][\w.'-]+\s+startup)[,\s]+/i, '');
    // Strip leading demonym/geo-adjective + descriptor chains so the brand name
    // survives: "Israeli cybersecurity startup Huskeys raised…" → "Huskeys raised…"
    first = first.replace(
        /^(?:(?:[A-Z][\w.'-]*|(?:israeli|indian|american|british|chinese|german|french|brazilian|european|asian|canadian|australian|mexican|japanese|korean|singaporean|indonesian|nigerian|egyptian|swedish|norwegian|danish|finnish|dutch|belgian|swiss|austrian|polish|italian|irish|scottish|welsh|global)\s*)\s+)?(?:cybersecurity|cyber|security|fintech|healthtech|edtech|climate|biotech|deeptech|medtech|legaltech|proptech|agtech|retail|logistics|crypto|blockchain|gaming|saas|ai|data|cloud|energy|robotics|semiconductor|quantum|space|insurtech|adtech|hr|sales|marketing|customer|supply|health|education|financial|construction|manufacturing|transport|travel|food|agriculture|real estate)\s+(?:(?:tech|startup|platform|company|firm|provider|analytics|infrastructure|marketplace|software)\s+)*(?:startup|company|firm|platform|provider|maker|developer|specialist)\s+/i,
        '',
    );

    // Drop leading generic words until we hit a plausible brand token
    const words = first.split(/\s+/);
    let idx = 0;
    while (idx < words.length) {
        const w = words[idx];
        const core = w.replace(/[^A-Za-z0-9&.'-]/g, '');
        if (
            NON_BRAND_WORDS.has(core.toLowerCase()) ||
            NUMBER_WORD.test(core.toLowerCase()) ||
            /^\d{4}$/.test(core) // years: "Founded in 2023, Agency raised…"
        ) {
            idx += 1;
            continue;
        }
        break;
    }
    first = words.slice(idx).join(' ');
    if (!first) return null;

    // Leading token must look like a brand (capitalized word or digit-led brand)
    if (!/^[A-Z0-9]/.test(first)) return null;

    // Take the leading proper-noun sequence before a comma or ", a|an|the"
    const m = new RegExp(`^(${COMPANY_NAME})(?:,|\\s+,\\s+|\\s+(?:a|an|the)\\b)`).exec(first);
    if (m) {
        const c = m[1].replace(/\s+/g, ' ').trim();
        if (isValidCompanyName(c)) return c;
    }
    // Fallback: first capitalized word (skip if generic)
    const w = /^([A-Z][\w&.'-]+)/.exec(first);
    return w && isValidCompanyName(w[1]) ? w[1] : null;
}

/**
 * Parse an article (headline + body) into funding mentions. The headline
 * mention is primary; body sentences yield additional companies.
 */
export function parseFundingArticle(headline: string, body: string): FundingMention[] {
    const mentions: FundingMention[] = [];
    const seen = new Set<string>();
    const bodyText = stripParens(String(body || ''));
    // Drop the publisher suffix from feed titles: "… $400M | TechCrunch"
    headline = String(headline || '')
        .replace(/\s*[|–—-]\s*(?:TechCrunch|Crunchbase News|Crunchbase)\s*$/i, '')
        .trim();

    const push = (m: {
        company: string;
        amountUsd: number | null;
        amountDisplay: string | null;
        stage: string | null;
        investors: string[];
        sentence: string;
        isPrimary: boolean;
        isInvestorFund?: boolean;
        leadInvestor?: string;
    }) => {
        const key = m.company.toLowerCase();
        if (seen.has(key)) {
            // Merge investors/amount into the existing mention
            const existing = mentions.find((x) => x.company.toLowerCase() === key);
            if (existing) {
                if (m.amountUsd != null && existing.amountUsd == null) {
                    existing.amountUsd = m.amountUsd;
                    existing.amountDisplay = m.amountDisplay;
                }
                if (m.stage && !existing.stage) existing.stage = m.stage;
                for (const inv of m.investors) {
                    if (!existing.investors.includes(inv)) existing.investors.push(inv);
                }
                if (m.isPrimary) existing.isPrimary = true;
            }
            return;
        }
        seen.add(key);
        mentions.push(m);
    };

    // 1) Primary from headline
    const head = companyFromHeadline(headline);
    if (head.company) {
        const amount = parseAmount(headline);
        const stage = parseStage(headline);
        const investors = extractInvestors(headline);
        if (head.investor) investors.unshift(head.investor);
        const isFund = isInvestorFundRaise(headline) && head.verb !== 'leads';
        push({
            company: head.company,
            amountUsd: amount?.usd ?? null,
            amountDisplay: amount?.display ?? null,
            stage,
            investors,
            sentence: headline,
            isPrimary: true,
            isInvestorFund: isFund || undefined,
            leadInvestor: head.investor,
        });
    }

    // 2) Body mentions — sentences that mention a raise + money
    for (const raw of bodyText.split(SENTENCE_SPLIT)) {
        const s = raw.trim();
        if (!s || s.length < 20 || s.length > 600) continue;
        if (!/\b(closed on|raised|secured|landed|picked up|grabbed|scored|banked|bagged|nabbed|notched|announced)\b/i.test(s)) continue;
        if (!/\$\s*[\d]/.test(s) && !/\b(million|billion)\b/i.test(s)) continue;
        const company = companyFromSentence(s);
        if (!company) continue;
        const amount = parseAmount(s);
        const stage = parseStage(s);
        const investors = extractInvestors(s);
        const isFund = isInvestorFundRaise(s);
        push({
            company,
            amountUsd: amount?.usd ?? null,
            amountDisplay: amount?.display ?? null,
            stage,
            investors,
            sentence: s.slice(0, 600),
            isPrimary: false,
            isInvestorFund: isFund || undefined,
        });
        if (mentions.length >= 25) break;
    }

    return mentions;
}

/** Compact article metadata pulled from HTML. */
export interface ArticleMeta {
    title: string;
    description: string;
    publishedAt: string | null;
    author: string | null;
    category: string | null;
    bodyText: string;
}

export function cleanText(s: string | null | undefined): string {
    return String(s ?? '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&[a-z]+;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
