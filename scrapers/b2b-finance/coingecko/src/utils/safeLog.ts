/**
 * Single choke point for error sanitation. Never forward raw errors —
 * they can contain URLs, credentials, or connection details.
 */
export function safeMessage(context: string): string {
    return `Temporary network issue ${context}`;
}

export function safeError(context: string): Error {
    return new Error(safeMessage(context));
}
