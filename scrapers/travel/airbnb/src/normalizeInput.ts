import type {
    ActorInput,
    CollectionSection,
    NormalizedInput,
    OutputCaps,
    RoomType,
    WebhookFormat,
} from './types.js';

const DEFAULT_MAX_ITEMS = 1_000;
const DEFAULT_MAX_LISTINGS = 500;
const DEFAULT_MAX_LISTINGS_PER_MARKET = 100;
const DEFAULT_MAX_HOSTS = 100;
const DEFAULT_MAX_LISTINGS_FROM_URLS = 200;
const DEFAULT_MAX_RETRIES = 3;
const CAP = 1_000_000;
const STAY_NIGHTS_DEFAULT = 2;
const STAY_LEAD_DAYS_DEFAULT = 45;

const ROOM_TYPES: RoomType[] = ['entire_home', 'private_room', 'shared_room'];

/** A problem with the user's input that should end the run cleanly, not crash it. */
export class InputValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InputValidationError';
    }
}

function asList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.map((entry) => String(entry).trim()).filter((entry) => entry.length > 0);
    }
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[,\n]/)
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0);
    }
    return [];
}

function asNumberOrNull(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
}

/** Whole number clamped to [min, CAP]. `0` is preserved for "unlimited" caps. */
function asCount(value: unknown, fallback: number, min = 1): number {
    const num = Math.floor(asNumberOrNull(value) ?? fallback);
    if (num <= 0) return min === 0 ? 0 : fallback;
    return Math.min(Math.max(min, num), CAP);
}

function isoDate(date: Date): string {
    return date.toISOString().slice(0, 10);
}

function isValidIsoDate(value: string): boolean {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

/** Default upcoming stay window, used when the user leaves the dates empty. */
function defaultStayWindow(): { checkIn: string; checkOut: string } {
    const checkIn = new Date();
    checkIn.setUTCDate(checkIn.getUTCDate() + STAY_LEAD_DAYS_DEFAULT);
    const checkOut = new Date(checkIn);
    checkOut.setUTCDate(checkOut.getUTCDate() + STAY_NIGHTS_DEFAULT);
    return { checkIn: isoDate(checkIn), checkOut: isoDate(checkOut) };
}

export interface NormalizeResult {
    input: NormalizedInput;
    notes: string[];
}

export function normalizeInput(rawInput: ActorInput): NormalizeResult {
    const notes: string[] = [];

    // ── Sections: each is an independent on/off block with its own options. ───
    let collectListings = rawInput.collectListings === true;
    let collectHosts = rawInput.collectHosts === true;
    let enrichListings = rawInput.enrichListings === true;

    // If the user switched nothing on, fall back to the default listing search.
    if (!collectListings && !collectHosts && !enrichListings) {
        collectListings = true;
        notes.push('No section was enabled — defaulting to "Listings for markets".');
    }

    const locations = asList(rawInput.locations);
    const hostLocations = asList(rawInput.hostLocations);
    const listingUrls = asList(rawInput.listingUrls);

    const roomTypes = asList(rawInput.roomTypes).filter((entry): entry is RoomType =>
        (ROOM_TYPES as string[]).includes(entry),
    ) as RoomType[];

    const defaults = defaultStayWindow();
    let checkIn = String(rawInput.checkIn ?? '').trim();
    let checkOut = String(rawInput.checkOut ?? '').trim();

    if (checkIn && !isValidIsoDate(checkIn)) {
        notes.push('checkIn was not a valid YYYY-MM-DD date — using the default window.');
        checkIn = '';
    }
    if (checkOut && !isValidIsoDate(checkOut)) {
        notes.push('checkOut was not a valid YYYY-MM-DD date — using the default window.');
        checkOut = '';
    }
    if (!checkIn) checkIn = defaults.checkIn;
    if (!checkOut) checkOut = defaults.checkOut;
    if (Date.parse(checkOut) <= Date.parse(checkIn)) {
        const shifted = new Date(checkIn);
        shifted.setUTCDate(shifted.getUTCDate() + STAY_NIGHTS_DEFAULT);
        checkOut = isoDate(shifted);
        notes.push('checkOut must be after checkIn — the stay window was adjusted.');
    }
    if (!rawInput.checkIn && !rawInput.checkOut) {
        notes.push(`No stay window provided — using ${checkIn} → ${checkOut}.`);
    }

    // Host attribution is required to build host rows and is honoured implicitly.
    const includeHostDetails = collectHosts ? true : rawInput.includeHostDetails === true;

    // Older inputs could ask to drop rows that miss a price / rating bar. Row
    // filtering was removed so every collected row exports — that keeps run time
    // predictable for priced-per-result plans. The fields are accepted but
    // ignored, with a note so the change is visible.
    const rawRecord = rawInput as Record<string, unknown>;
    const legacyFilterFields = ['minPrice', 'maxPrice', 'minRating', 'minListingsPerHost'];
    if (
        legacyFilterFields.some((key) => {
            const value = rawRecord[key];
            return value !== undefined && value !== null && value !== '';
        })
    ) {
        notes.push(
            'Price / rating filters were retired: every collected row now exports, so run length depends only on the amount you asked for.',
        );
    }

    const caps: OutputCaps = {
        maxItems: asCount(rawInput.maxItems, DEFAULT_MAX_ITEMS),
        maxListings: asCount(rawInput.maxListings, DEFAULT_MAX_LISTINGS),
        maxListingsPerMarket: asCount(rawInput.maxListingsPerMarket, DEFAULT_MAX_LISTINGS_PER_MARKET),
        maxHosts: asCount(rawInput.maxHosts, DEFAULT_MAX_HOSTS),
        maxListingsFromUrls: asCount(rawInput.maxListingsFromUrls, DEFAULT_MAX_LISTINGS_FROM_URLS),
    };

    const input: NormalizedInput = {
        collectListings,
        collectHosts,
        enrichListings,
        locations,
        hostLocations,
        listingUrls,
        checkIn,
        checkOut,
        adults: Math.min(Math.max(1, Math.floor(asNumberOrNull(rawInput.adults) ?? 2)), 16),
        roomTypes,
        includeHostDetails,
        caps,
        maxRetries: Math.min(Math.max(1, Math.floor(asNumberOrNull(rawInput.maxRetries) ?? DEFAULT_MAX_RETRIES)), 10),
        webhookUrl: String(rawInput.webhookUrl ?? '').trim(),
        webhookFormat: (String(rawInput.webhookFormat ?? 'json').trim().toLowerCase() === 'slack'
            ? 'slack'
            : 'json') as WebhookFormat,
        proxyConfiguration: rawInput.proxyConfiguration,
    };

    return { input, notes };
}

function isValidHttpUrl(value: string): boolean {
    try {
        const parsed = new URL(value);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function enabledSections(input: NormalizedInput): CollectionSection[] {
    const sections: CollectionSection[] = [];
    if (input.collectListings) sections.push('listings');
    if (input.collectHosts) sections.push('hosts');
    if (input.enrichListings) sections.push('urls');
    return sections;
}

export function validateInput(input: NormalizedInput): void {
    if (input.collectListings && !input.locations.length) {
        throw new InputValidationError(
            '"Listings for markets" is switched on but no markets were given. Add at least one market ' +
                '(for example "Austin, TX"), or switch that section off.',
        );
    }

    if (input.collectHosts && !input.hostLocations.length && !input.locations.length) {
        throw new InputValidationError(
            '"Host & portfolio view" is switched on but no markets were given. Add at least one market ' +
                '(for example "Austin, TX"), or switch that section off.',
        );
    }

    if (input.enrichListings) {
        if (!input.listingUrls.length) {
            throw new InputValidationError(
                '"Enrich listing URLs" is switched on but no listing links were given. Add at least one link ' +
                    '(for example https://www.airbnb.com/rooms/12345678), or switch that section off.',
            );
        }
        const usable = input.listingUrls.filter((url) => /\/rooms\/(\d+)/.test(url));
        if (!usable.length) {
            throw new InputValidationError(
                'None of the provided links look like a listing link. Use links containing /rooms/<id>.',
            );
        }
    }

    if (input.webhookUrl && !isValidHttpUrl(input.webhookUrl)) {
        throw new InputValidationError('Webhook URL must be a valid http or https URL.');
    }
}
