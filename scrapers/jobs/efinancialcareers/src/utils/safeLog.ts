/**
 * Single choke point for error presentation. Raw errors can contain URLs,
 * connection details, or proxy hosts — callers must only surface the
 * sanitized message.
 */
export function safeMessage(context: string): string {
    return `Temporary network issue while ${context}`;
}
