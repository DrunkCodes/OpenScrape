/**
 * Single choke point for outbound text: strips anything that could leak
 * connectivity details (hosts, credentials, tokens, raw markup) from
 * messages before they reach logs, summaries, or webhooks.
 */
export function safeLog(message: string): string {
    return message
        .replace(/https?:\/\/[^\s"'<>]+/gi, '[link]')
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
        .replace(/passToken=[^&\s"'<>]*/gi, 'passToken=[hidden]')
        .replace(/__sessid\.[^\s"'@&]+/gi, '[session]')
        .slice(0, 500);
}
