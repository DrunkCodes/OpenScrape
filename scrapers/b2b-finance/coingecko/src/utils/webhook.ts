/**
 * Real-time market alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, or a custom
 * trading bot). Best-effort — failures never stop the run or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title = (anyRec.name as string) || (anyRec.exchange_name as string) || 'CoinGecko find';
    const symbol = (anyRec.symbol as string) || '';
    const price = anyRec.current_price != null ? `${anyRec.vs_currency ?? 'USD'} ${anyRec.current_price}`.trim().toUpperCase() : 'n/a';
    const change = anyRec.price_change_percentage_24h != null
        ? `${Number(anyRec.price_change_percentage_24h).toFixed(2)}% (24h)` : null;
    const rank = anyRec.market_cap_rank != null ? `#${anyRec.market_cap_rank}` : null;
    const trust = anyRec.trust_score != null ? `trust ${anyRec.trust_score}` : null;
    const url = (anyRec.url as string) || '';

    const facts = [
        `*Type:* ${record.featureType}`,
        symbol ? `*Symbol:* ${String(symbol).toUpperCase()}` : '',
        `*Price:* ${price}`,
        change ? `*Change:* ${change}` : '',
        rank ? `*Rank:* ${rank}` : '',
        trust,
    ].filter(Boolean);

    const lines = [
        `:chart_with_upwards_trend: *${title}*`,
        facts.join('  •  '),
        url ? `<${url}|Open on CoinGecko>` : '',
    ].filter(Boolean);

    return { text: lines.join('\n') };
}

/** Best-effort webhook push — failures never stop the run or dataset writes. */
export async function sendWebhook(
    record: DatasetRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const payload = format === 'slack' ? slackPayload(record) : record;
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15_000),
        });
        // Drain the body so the connection can be reused
        await response.arrayBuffer().catch(() => undefined);
    } catch {
        log?.(LogMessages.webhookFailed);
    }
}
