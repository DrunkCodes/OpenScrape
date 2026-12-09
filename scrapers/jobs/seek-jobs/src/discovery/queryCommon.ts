export function norm(value: string | null | undefined): string {
    return (value ?? '').trim();
}