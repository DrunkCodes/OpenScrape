/**
 * Real-time job alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, or a custom
 * hiring bot). Best-effort — failures never stop the run or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title = (anyRec.title as string) || 'eFinancialCareers find';
    const company = (anyRec.company as string) || 'n/a';
    const location = (anyRec.location as string) || 'n/a';
    const salary = (anyRec.salary as string) || 'n/a';
    const jobType = (anyRec.job_type as string) || null;
    const url = (anyRec.job_url as string) || (anyRec.url as string) || '';

    const facts = [
        `*Type:* ${record.featureType}`,
        `*Company:* ${company}`,
        `*Location:* ${location}`,
        `*Salary:* ${salary}`,
        jobType ? `*Job type:* ${jobType}` : '',
    ].filter(Boolean);

    const lines = [
        `:briefcase: *${title}*`,
        facts.join('  •  '),
        url ? `<${url}|Open on eFinancialCareers>` : '',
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
