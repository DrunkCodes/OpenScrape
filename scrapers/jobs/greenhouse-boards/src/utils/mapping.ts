/** Board token helpers for Greenhouse career boards. */

export function normalizeBoardToken(raw: string): string {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) return '';
    try {
        if (trimmed.includes('://') || trimmed.includes('.')) {
            const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
            if (url.hostname.toLowerCase().includes('greenhouse.io')) {
                const parts = url.pathname.split('/').filter(Boolean);
                const boardsIdx = parts.findIndex((p) => p.toLowerCase() === 'boards');
                if (boardsIdx >= 0 && parts[boardsIdx + 1]) return parts[boardsIdx + 1].toLowerCase();
                if (parts.length) return parts[0].toLowerCase().replace(/[^a-z0-9_-]/g, '');
            }
        }
    } catch {
        /* fall through to plain-token handling */
    }
    return trimmed
        .replace(/^boards\.greenhouse\.io\//, '')
        .split('/')[0]
        .replace(/[^a-z0-9_-]/g, '');
}

export function uniqueBoardTokens(tokens: string[]): string[] {
    const unique = [...new Set(tokens.map(normalizeBoardToken).filter(Boolean))];
    return unique.length ? unique : ['airbnb'];
}
