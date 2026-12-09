export function cleanText(value: string | null | undefined): string | null {
    if (value == null) return null;
    const trimmed = value.replace(/\s+/g, ' ').trim();
    return trimmed || null;
}

export function nowISO(): string {
    return new Date().toISOString();
}

export function toInt(value: string | null | undefined): number | null {
    if (!value) return null;
    const match = /\d+/.exec(value.replace(/,/g, ''));
    return match ? Number.parseInt(match[0], 10) : null;
}