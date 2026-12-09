export function cleanText(value: string | null | undefined): string | null {
    if (value == null) return null;
    const trimmed = value.replace(/\s+/g, ' ').trim();
    return trimmed || null;
}

export function nowISO(): string {
    return new Date().toISOString();
}