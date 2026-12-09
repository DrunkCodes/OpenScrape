/**
 * Trade resolution for the pro directory.
 *
 * The directory addresses a trade by its published category name, so a typed
 * keyword ("plumber", "ac repair", "roofers") has to be matched to the trade
 * the site actually publishes. The catalogue of published trades is read once
 * per run from the directory's own index and cached, then keywords are matched
 * against it; a small alias list covers the everyday names people type.
 */

import type { AngiClient } from './angiClient.js';
import { slugify } from './slugs.js';

export interface TradeCategory {
    slug: string;
    label: string;
}

/** Everyday names people type → the trade the directory publishes. */
const CATEGORY_ALIASES: Record<string, string> = {
    // Roofing
    roof: 'roofing', roofer: 'roofing', roofers: 'roofing', 'roof-repair': 'roof-repair',
    'roof-replacement': 'roofing', 'roof-installation': 'roofing', shingles: 'roofing',
    // Plumbing
    plumber: 'plumbing', plumbers: 'plumbing', plumbing: 'plumbing',
    'plumbing-repair': 'plumbing', 'drain-cleaning': 'drain-cleaning', 'water-heater': 'water-heaters',
    'water-heater-installation': 'water-heater-installation', 'water-heater-repair': 'water-heater-repair',
    'leak-repair': 'plumbing', 'sewer': 'sewer-cleaning', 'septic': 'septic-tank',
    // HVAC
    ac: 'hvac', 'a-c': 'hvac', 'ac-repair': 'hvac', 'ac-installation': 'hvac', 'air-conditioning': 'hvac',
    'air-conditioner': 'hvac', 'air-conditioners': 'hvac', hvac: 'hvac', heating: 'hvac', cooling: 'hvac',
    furnace: 'hvac', 'furnace-repair': 'hvac', 'heating-and-cooling': 'hvac', 'duct-cleaning': 'duct-cleaning',
    // Electrical
    electrician: 'electrical', electricians: 'electrical', electrical: 'electrical', electric: 'electrical',
    'electrical-repair': 'electrical', 'outlet-installation': 'electrical', 'panel-upgrade': 'electrical',
    // General / remodeling
    contractor: 'contractor', contractors: 'contractor', 'general-contractor': 'general-contractors',
    'general-contractors': 'general-contractors', 'handyman-service': 'handyman-service', handyman: 'handyman-service',
    handymen: 'handyman-service', remodeling: 'remodeling', 'kitchen-remodeling': 'kitchen-remodeling',
    'bathroom-remodeling': 'bathroom-remodeling', 'basement-remodeling': 'basement-remodeling',
    'kitchen-and-bath-remodeling': 'kitchen-and-bath-remodeling', construction: 'home-builders',
    'home-builder': 'home-builders', 'home-builders': 'home-builders', builder: 'home-builders',
    // Painting
    painter: 'interior-painting', painters: 'interior-painting', painting: 'interior-painting',
    'interior-painting': 'interior-painting', 'exterior-painting': 'exterior-painting',
    'house-painting': 'interior-painting', 'deck-painting': 'deck-painting',
    // Cleaning
    'house-cleaning': 'house-cleaning', 'house-cleaner': 'house-cleaning', 'house-cleaners': 'house-cleaning',
    'maid-service': 'house-cleaning', cleaning: 'house-cleaning', 'carpet-cleaning': 'carpet-cleaning',
    'pressure-washing': 'pressure-washing', 'window-cleaning': 'window-cleaning',
    'gutter-cleaning': 'gutter-cleaning', 'duct-cleaning-service': 'duct-cleaning',
    // Outdoors / grounds
    landscaping: 'landscaping', landscaper: 'landscaping', 'lawn-care': 'lawn-and-yard-work',
    lawn: 'lawn-and-yard-work', 'lawn-mowing': 'lawn-and-yard-work', 'tree-service': 'tree-service',
    'tree-removal': 'tree-service', 'tree-trimming': 'tree-service', arborist: 'tree-service',
    fence: 'fencing', fencing: 'fencing', 'fence-installation': 'fencing', deck: 'decks-and-porches',
    'deck-builder': 'decks-and-porches', 'deck-building': 'decks-and-porches', patio: 'decks-and-porches',
    'pool-service': 'swimming-pools', 'pool-cleaning': 'swimming-pools', pool: 'swimming-pools',
    'pest-control': 'pest-control', pest: 'pest-control', exterminator: 'pest-control',
    irrigation: 'lawn-irrigation', sprinkler: 'lawn-irrigation',
    // Exterior trades
    siding: 'siding', windows: 'windows', 'window-replacement': 'windows', 'window-installation': 'windows',
    'gutter-repair': 'gutter-repair-replacement', gutters: 'gutter-guards',
    'garage-door': 'garage-door-repair', 'garage-doors': 'garage-doors', 'garage-door-repair': 'garage-door-repair',
    concrete: 'concrete-repair', 'concrete-repair': 'concrete-repair', 'driveway-paving': 'driveways',
    masonry: 'masonry', brick: 'masonry', stucco: 'stucco', driveway: 'driveways',
    // Interior trades
    flooring: 'flooring', 'floor-installation': 'flooring', 'hardwood-flooring': 'hardwood-flooring',
    'tile-installation': 'tile-installation', 'tile-flooring': 'tile-installation', drywall: 'drywall',
    'drywall-installation': 'drywall', 'drywall-repair': 'drywall-repair', wallpaper: 'wallpaper-installation',
    'interior-design': 'interior-design', 'closet-organization': 'closet-organization',
    'countertop-installation': 'countertop-installation', cabinet: 'cabinets', cabinets: 'cabinets',
    // Moving / hauling / misc
    movers: 'moving', moving: 'moving', 'movers-long-distance': 'moving', hauling: 'hauling',
    'junk-removal': 'junk-removal', 'waste-removal': 'waste-removal-services', locksmith: 'locksmiths',
    'appliance-repair': 'appliance-repair', 'garage-door-opener': 'garage-door-openers',
    'home-inspection': 'home-inspection', 'water-damage': 'water-damage-restoration',
    'mold-removal': 'mold-remediation', 'solar-panel': 'solar-panels', 'solar-installation': 'solar-panels',
};

/**
 * Trades the directory publishes verbatim. Everyday names resolve straight
 * from here, so a run reaches its results without reading the trade index
 * first; anything else is matched against the published list.
 */
const KNOWN_TRADE_SLUGS = new Set([
    'appliance-repair', 'basement-remodeling', 'bathroom-remodeling', 'cabinet-makers', 'carpet-cleaning',
    'carpet-installation', 'ceiling-fan-installation', 'central-air-conditioning-installation', 'chimney-repair',
    'concrete-repair', 'countertop-installation', 'deck-building', 'door-installation', 'drain-cleaning',
    'driveway-installation', 'drywall-installation', 'drywall-repair', 'duct-cleaning', 'electrical',
    'electrical-repair', 'electricians', 'exterior-painting', 'fence-installation', 'fencing', 'flooring',
    'foundation-repair', 'garage-door-installation', 'garage-door-repair', 'garbage-disposal-installation',
    'general-contractors', 'gutter-cleaning', 'gutter-installation', 'handyman-service', 'hardwood-flooring',
    'heating-and-air-conditioning', 'home-builders', 'home-inspection', 'house-cleaning', 'hvac',
    'interior-painting', 'kitchen-remodeling', 'landscaping', 'lawn-and-yard-work', 'lawn-irrigation',
    'locksmiths', 'masonry', 'mold-remediation', 'moving', 'pest-control', 'plumbing', 'plumbing-repair',
    'pool-cleaning', 'pressure-washing', 'remodeling', 'roof-cleaning', 'roof-repair', 'roofing', 'septic-tank',
    'sewer-cleaning', 'siding-installation', 'solar-panel-installation', 'sprinkler-system-installation',
    'stucco-installation', 'swimming-pools', 'tile-installation', 'tree-service', 'vinyl-flooring',
    'water-damage-restoration', 'water-heater-installation', 'water-heater-repair', 'water-heaters',
    'window-installation', 'window-repair', 'window-tinting', 'window-treatment-installation', 'windows',
]);

/** Category paths that are navigation, not trades. */
const NON_TRADE_SLUGS = new Set(['', 'nearme', 'companylist', 'all', 'more', 'articles-and-advice']);

const ACRONYMS = new Set(['hvac', 'ac', 'seo', 'tv', 'ceiling']);

/** Readable label for a trade slug, e.g. "handyman-service" → "Handyman Service". */
export function labelFor(slug: string): string {
    return slug
        .split('-')
        .filter(Boolean)
        .map((word) => (ACRONYMS.has(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)))
        .join(' ');
}

export function normalizeKeyword(keyword: string): string {
    return String(keyword || '')
        .trim()
        .replace(/\s+/g, ' ');
}

function tokensOf(value: string): string[] {
    return slugify(value).split('-').filter((token) => token.length > 1);
}

function singular(token: string): string {
    if (token.length > 3 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
    if (token.length > 3 && token.endsWith('es') && /(ch|sh|ss|x|z)es$/.test(token)) return token.slice(0, -2);
    if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
    return token;
}

/** Pick the best published trade for a typed keyword. */
function matchCatalogue(keyword: string, catalogue: TradeCategory[]): TradeCategory | null {
    const keywordSlug = slugify(keyword);
    if (!keywordSlug || NON_TRADE_SLUGS.has(keywordSlug)) return null;

    const bySlug = new Map(catalogue.map((entry) => [entry.slug, entry]));
    const byLabelSlug = new Map(catalogue.map((entry) => [slugify(entry.label), entry]));

    // 1) The typed name is already a published trade.
    const direct = bySlug.get(keywordSlug) ?? byLabelSlug.get(keywordSlug);
    if (direct) return direct;

    // 2) A known everyday name for a trade.
    const alias = CATEGORY_ALIASES[keywordSlug] ?? CATEGORY_ALIASES[singular(keywordSlug)];
    if (alias && bySlug.has(alias)) return bySlug.get(alias)!;

    // 3) Score published trades against the keyword's words.
    const wanted = tokensOf(keyword).map(singular);
    if (!wanted.length) return null;

    let best: { entry: TradeCategory; score: number } | null = null;
    for (const entry of catalogue) {
        if (NON_TRADE_SLUGS.has(entry.slug)) continue;
        const haystack = tokensOf(`${entry.slug} ${entry.label}`).map(singular);
        if (!haystack.length) continue;

        let score = 0;
        for (const token of wanted) {
            if (haystack.includes(token)) score += 10;
            else if (haystack.some((word) => word.startsWith(token))) score += 6;
            else if (haystack.some((word) => token.startsWith(word) && word.length > 3)) score += 4;
        }
        if (!score) continue;
        if (haystack.every((word) => wanted.includes(word))) score += 6;
        // Prefer the most general published trade when scores tie.
        score -= Math.min(entry.slug.split('-').length, 5);

        if (!best || score > best.score) best = { entry, score };
    }

    return best && best.score >= 8 ? best.entry : null;
}

export class TradeResolver {
    private catalogue: TradeCategory[] | null = null;
    private loading: Promise<TradeCategory[]> | null = null;

    constructor(
        private readonly client: AngiClient,
        private readonly log?: { info: (message: string) => void; warning: (message: string) => void },
    ) {}

    /** Read (once per run) the directory's published trade list. */
    async load(): Promise<TradeCategory[]> {
        if (this.catalogue) return this.catalogue;
        if (!this.loading) {
            this.loading = this.fetchCatalogue();
        }
        this.catalogue = await this.loading;
        return this.catalogue;
    }

    private async fetchCatalogue(): Promise<TradeCategory[]> {
        try {
            const entries = await this.client.fetchCatalogue();
            if (entries.length > 20) return entries;
        } catch {
            /* fall through to direct matching */
        }
        this.log?.warning('The published trade list is unavailable right now — matching keywords directly.');
        return [];
    }

    /**
     * Resolve a typed keyword to the trade the directory publishes.
     *
     * Everyday trade names resolve from the alias list without any extra work,
     * so a first run reaches its results immediately; anything else is matched
     * against the published trade list. Returns the slug to use plus a label.
     */
    async resolve(keyword: string): Promise<{ slug: string; label: string; matched: boolean }> {
        const normalized = normalizeKeyword(keyword);
        const slug = slugify(normalized);

        const aliased = CATEGORY_ALIASES[slug] ?? CATEGORY_ALIASES[singular(slug)];
        if (aliased) return { slug: aliased, label: labelFor(aliased), matched: true };

        // A trade the directory publishes under exactly this name needs no lookup.
        if (KNOWN_TRADE_SLUGS.has(slug)) return { slug, label: labelFor(slug), matched: true };

        const catalogue = await this.load();
        const match = catalogue.length ? matchCatalogue(normalized, catalogue) : null;
        if (match) return { slug: match.slug, label: match.label, matched: true };

        // Nothing close: try the typed name as a trade directly. A wrong guess
        // simply yields "no directory section", never a faked result.
        return { slug: slug || 'contractor', label: normalized || 'contractor', matched: false };
    }

    /** True when a slug is a trade the directory publishes. */
    async isKnownTrade(slug: string): Promise<boolean> {
        const catalogue = await this.load();
        if (!catalogue.length) return true;
        return catalogue.some((entry) => entry.slug === slug);
    }
}
