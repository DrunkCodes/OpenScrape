export function getNth<T = unknown>(arr: unknown, ...indexes: number[]): T | undefined {
    let current: unknown = arr;
    for (const idx of indexes) {
        if (!Array.isArray(current) || idx >= current.length || current[idx] == null) {
            return undefined;
        }
        current = current[idx];
    }
    return current as T;
}

export function toStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.map((item) => String(item)).filter((item) => item.trim() !== '');
}

export function stripJsonPrefix(body: string): string {
    return body.replace(/^\)\]\}'\n?/, '').trim();
}