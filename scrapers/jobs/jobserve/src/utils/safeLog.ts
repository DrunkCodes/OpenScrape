/**
 * Single choke point for error presentation. Raw errors can contain
 * sensitive connection details — callers must only surface the
 * sanitized message.
 */
export function safeMessage(context: string): string {
    return `Temporary network issue while ${context}`;
}
