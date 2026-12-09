/** Strip proxy credentials and other secrets from error messages. */

export function safeErrorMessage(err: unknown): string {
    let msg = err instanceof Error ? err.message : String(err);
    msg = msg.replace(/\/\/([^:@/]+):([^@/]+)@/g, '//***:***@');
    msg = msg.replace(/proxyUrl[=:]\s*\S+/gi, 'proxyUrl=***');
    return msg.slice(0, 400);
}
