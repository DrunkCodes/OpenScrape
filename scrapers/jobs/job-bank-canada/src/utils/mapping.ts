/**
 * Shared value-mapping helpers: text/number cleaning and normalization of
 * employment types, pay periods, and locations into stable record values.
 */

/** Collapse whitespace; null when empty. */
export function cleanText(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const t = value.replace(/\s+/g, ' ').trim();
    return t || null;
}

/** Finite number or null (accepts numeric strings). */
export function cleanNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const n = Number.parseFloat(String(value).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

/** Normalize a free-text employment type to a stable label. */
export function normalizeEmploymentType(value: unknown): string | null {
    const list = (Array.isArray(value) ? value : [value])
        .map((v) => String(v ?? '').trim())
        .filter(Boolean);
    if (!list.length) return null;
    const labels = list.map((v) => {
        const low = v.toLowerCase().replace(/[_-]+/g, ' ');
        if (/\bfull\b/.test(low)) return 'Full-time';
        if (/\bpart\b/.test(low)) return 'Part-time';
        if (/contract/.test(low)) return 'Contract';
        if (/temporary|temp\b/.test(low)) return 'Temporary';
        if (/intern/.test(low)) return 'Internship';
        if (/permanent/.test(low)) return 'Permanent';
        return v;
    });
    return [...new Set(labels)].join(', ');
}

/** Normalize a pay-period unit to a stable label. */
export function normalizeSalaryPeriod(value: unknown): string | null {
    const t = cleanText(value);
    if (!t) return null;
    const low = t.toLowerCase();
    if (low.includes('annum') || low.startsWith('year') || low === 'yr' || low === '/yr' || low === 'annual' || low.includes('p.a')) return 'YEAR';
    if (low.includes('hour') || low === 'hr' || low === '/hr' || low.includes('p.h')) return 'HOUR';
    if (low.startsWith('month') || low.includes('p.m') || low.includes('per month')) return 'MONTH';
    if (low.startsWith('week')) return 'WEEK';
    if (low.startsWith('day') || low.includes('per day')) return 'DAY';
    return t.toUpperCase();
}

/** Join address parts into a stable location label. */
export function joinLocation(parts: Array<unknown>): string | null {
    const cleaned = parts
        .map((p) => (typeof p === 'string' ? p.trim() : ''))
        .filter(Boolean);
    return cleaned.length ? cleaned.join(', ') : null;
}

/** ISO timestamp for a posting date; null when unparseable. */
export function toIsoDate(value: unknown): string | null {
    if (value === null || value === undefined || value === '') return null;
    const d = value instanceof Date ? value : new Date(String(value));
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
