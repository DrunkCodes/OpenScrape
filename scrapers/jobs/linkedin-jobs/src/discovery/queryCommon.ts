export function norm(s?: string): string {
    return (s ?? '').replace(/\s+/g, ' ').trim();
}