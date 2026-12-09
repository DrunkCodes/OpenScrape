/**
 * Trade + area helpers. Turns what a user types ("plumbers in bristol",
 * "kt1", "City Of Edinburgh") into the shapes this directory uses, so a search
 * task never lands on a missing page.
 */

const BASE = 'https://www.checkatrade.com';

/** Common job titles → the directory's own trade names. */
const TRADE_ALIASES: Record<string, string> = {
    plumber: 'Plumber',
    plumbers: 'Plumber',
    plumbing: 'Plumber',
    'plumbing-and-heating': 'Plumber',
    electrician: 'Electrician',
    electricians: 'Electrician',
    electrical: 'Electrician',
    electrics: 'Electrician',
    builder: 'Builder',
    builders: 'Builder',
    building: 'Builder',
    construction: 'Builder',
    roofer: 'Roofer',
    roofers: 'Roofer',
    roofing: 'Roofer',
    roof: 'Roofer',
    painter: 'Painter-Decorator',
    painters: 'Painter-Decorator',
    decorator: 'Painter-Decorator',
    decorators: 'Painter-Decorator',
    painting: 'Painter-Decorator',
    decorating: 'Painter-Decorator',
    gardener: 'Gardener',
    gardeners: 'Gardener',
    gardening: 'Gardener',
    landscaper: 'Landscaper',
    landscapers: 'Landscaper',
    landscaping: 'Landscaper',
    handyman: 'Handyman',
    handymen: 'Handyman',
    locksmith: 'Locksmith',
    locksmiths: 'Locksmith',
    plasterer: 'Plasterer',
    plasterers: 'Plasterer',
    plastering: 'Plasterer',
    tiler: 'Tiler-Tiling',
    tilers: 'Tiler-Tiling',
    tiling: 'Tiler-Tiling',
    carpenter: 'Carpenter',
    carpenters: 'Carpenter',
    joinery: 'Joiner',
    joiner: 'Joiner',
    joiners: 'Joiner',
    glazier: 'Glazier',
    glaziers: 'Glazier',
    glazing: 'Glazier',
    fencer: 'Fencing-Contractor',
    fencers: 'Fencing-Contractor',
    fencing: 'Fencing-Contractor',
    'removals-storage': 'Removals-Storage',
    removals: 'Removals-Storage',
    removal: 'Removals-Storage',
    movers: 'Removals-Storage',
    pest: 'Pest-Vermin-Control',
    'pest-control': 'Pest-Vermin-Control',
    cleaning: 'Cleaning-Services',
    cleaner: 'Cleaning-Services',
    cleaners: 'Cleaning-Services',
    'house-cleaning': 'Cleaning-Services',
    'window-fitter': 'Window-Fitters',
    'window-fitters': 'Window-Fitters',
    windows: 'Window-Fitters',
    'garage-conversion': 'Garage-Conversions',
    'garage-conversions': 'Garage-Conversions',
    bathroom: 'Bathroom-Fitter',
    bathrooms: 'Bathroom-Fitter',
    'bathroom-fitter': 'Bathroom-Fitter',
    'bathroom-fitters': 'Bathroom-Fitter',
    kitchen: 'Kitchen-Designers',
    kitchens: 'Kitchen-Designers',
    'kitchen-fitter': 'Bespoke-Kitchen-Fitters',
    'kitchen-fitters': 'Bespoke-Kitchen-Fitters',
    driveway: 'Driveway-Repair',
    driveways: 'Driveway-Repair',
    paving: 'Driveways-Patios-Paths',
    heating: 'Central-Heating',
    'central-heating': 'Central-Heating',
    boiler: 'Central-Heating',
    boilers: 'Central-Heating',
    'boiler-repair': 'Central-Heating',
    'gas-engineer': 'Central-Heating',
    'gas-engineers': 'Central-Heating',
    chimney: 'Chimney-Builders',
    'chimney-sweep': 'Chimney-Sweep',
    'chimney-sweeping': 'Chimney-Sweep',
    scaffold: 'Scaffolder',
    scaffolder: 'Scaffolder',
    scaffolding: 'Scaffolder',
    'loft-conversion': 'Loft-Conversions',
    'loft-conversions': 'Loft-Conversions',
    'extension-builder': 'Extension-Builders',
    'extension-builders': 'Extension-Builders',
    'house-extension': 'Extension-Builders',
    'damp-proofing': 'Damp-Proofer',
    'damp-proofer': 'Damp-Proofer',
    damp: 'Damp-Proofer',
    'tree-surgeon': 'Tree-Surgeon',
    'tree-surgeons': 'Tree-Surgeon',
    'tree-surgery': 'Tree-Surgeon',
    carpets: 'Carpets-Flooring',
    flooring: 'Flooring-Specialist',
    'floor-sanding': 'Floor-Sanding',
    security: 'Alarms-Security',
    'security-systems': 'Alarms-Security',
    alarm: 'Burglar-Alarm-Installation',
    alarms: 'Burglar-Alarm-Installation',
    'burglar-alarm': 'Burglar-Alarm-Installation',
    'burglar-alarms': 'Burglar-Alarm-Installation',
    'cctv-installation': 'Cctv-Installation',
    cctv: 'Cctv-Installation',
    'solar-panels': 'Solar-Panel-Installation',
    'solar-panel-installation': 'Solar-Panel-Installation',
    solar: 'Solar-Panel-Installation',
    'ev-charger': 'Electric-Vehicle-Charger-Installation',
    'ev-chargers': 'Electric-Vehicle-Charger-Installation',
    'ev-charging': 'Electric-Vehicle-Charger-Installation',
    'roof-cleaning': 'Roof-Cleaning',
    'gutter-cleaning': 'Gutter-Repair',
    gutter: 'Gutter-Repair',
    gutters: 'Gutter-Repair',
    'house-clearance': 'House-Clearance',
    'rubbish-removal': 'Rubbish-Waste-Clearance',
    'waste-removal': 'Rubbish-Waste-Clearance',
    rubbish: 'Rubbish-Waste-Clearance',
    'skip-hire': 'Skip-Hire',
    render: 'Rendering',
    rendering: 'Rendering',
    'external-rendering': 'Rendering',
    'plaster-boarding': 'Plasterer',
    'wet-room': 'Wet-Rooms',
    'wet-rooms': 'Wet-Rooms',
    'floor-tiling': 'Floor-Tiling',
    'wall-tiling': 'Wall-Tiling',
};

/** Compare loosely: ignore case, spaces, and punctuation. */
function aliasKey(input: string): string {
    return String(input || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/** "plumbers" → "Plumber"; unknown trades are title-cased and joined. */
export function normalizeTrade(input: string): string {
    const key = aliasKey(input);
    if (!key) return '';
    if (TRADE_ALIASES[key]) return TRADE_ALIASES[key];
    return key
        .split('-')
        .filter(Boolean)
        .map((w) => (w.length <= 2 && /^\d+$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
        .join('-');
}

const POSTCODE_AREA = /^[a-z]{1,2}\d{1,2}[a-z]?$/i;

/** "bristol" → "Bristol"; "kt1" → "KT1"; "City Of Edinburgh" → "City-Of-Edinburgh". */
export function normalizeArea(input: string): string {
    let raw = String(input || '').trim();
    if (!raw) return '';
    // Drop country/region suffixes users often paste: "Bristol, UK".
    raw = raw.split(',')[0].trim();
    raw = raw.replace(/\s+(uk|england|scotland|wales|northern ireland)$/i, '').trim();

    const compact = raw.replace(/\s+/g, '');
    if (POSTCODE_AREA.test(compact)) return compact.toUpperCase();

    return raw
        .split(/[\s\-_]+/)
        .filter(Boolean)
        .map((w) => {
            if (/^\d+$/.test(w)) return w;
            return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
        })
        .join('-');
}

/** Checkatrade search listing for a trade inside an area (page 1 = no query). */
export function searchUrl(tradeSlug: string, areaSlug: string, page = 1): string {
    const base = `${BASE}/Search/${tradeSlug}/in/${areaSlug}`;
    return page > 1 ? `${base}?page=${page}` : base;
}

/** Public profile address for a business. */
export function profileUrl(memberId: string): string {
    return `${BASE}/trades/${memberId}`;
}

/** Pull the profile key out of a profile address. */
export function extractMemberId(url: string): string | undefined {
    const m = String(url || '').match(/\/trades\/([^/?#]+)/i);
    return m?.[1];
}

/** Accepts a pasted profile address or a bare profile key. */
export function toProfileUrl(input: string): string | null {
    const raw = String(input || '').trim();
    if (!raw) return null;
    if (/^https?:\/\//i.test(raw)) {
        try {
            const parsed = new URL(raw);
            if (!/checkatrade\.com$/i.test(parsed.hostname.replace(/^www\./, ''))) return null;
            const id = extractMemberId(parsed.pathname);
            return id ? profileUrl(id) : null;
        } catch {
            return null;
        }
    }
    const id = extractMemberId(raw) ?? (aliasKey(raw) || undefined);
    return id ? profileUrl(id) : null;
}

export { BASE as CHECKATRADE_BASE };
