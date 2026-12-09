/**
 * Real-time company alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, a CRM, or a
 * Google Sheet). Best-effort — failures never stop the run or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function asMap(record: DatasetRecord): Record<string, unknown> {
    return record as unknown as Record<string, unknown>;
}

function str(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function list(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && Boolean(item)) : [];
}

/** Headline for the row, depending on which feature produced it. */
function headline(map: Record<string, unknown>): string {
    const company = str(map.company_name) ?? 'Company';
    const number = str(map.company_number);
    const suffix = number ? ` (${number})` : '';

    switch (map.featureType) {
        case 'officers': {
            const officer = str(map.officer_name) ?? 'Officer';
            const role = str(map.officer_role);
            return `${officer}${role ? ` — ${role}` : ''} · ${company}${suffix}`;
        }
        case 'filings': {
            const date = str(map.filing_date);
            const title = str(map.filing_title);
            return `Filing${date ? ` ${date}` : ''}${title ? ` · ${title}` : ''} · ${company}${suffix}`;
        }
        case 'ownership': {
            const owner = str(map.owner_name) ?? 'Owner';
            return `${owner} → ${company}${suffix}`;
        }
        default:
            return `${company}${suffix}`;
    }
}

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const map = asMap(record);
    const url = str(map.statement_url) ?? str(map.filing_url) ?? str(map.officer_url) ?? str(map.url) ?? '';
    const jurisdiction = str(map.jurisdiction_name) ?? str(map.jurisdiction_code);
    const status = str(map.company_status);
    const type = str(map.company_type);
    const address = str(map.registered_address);
    const website = str(map.website);
    const email = str(map.email);
    const phone = str(map.phone);
    const mechanisms = list(map.control_mechanisms).join('; ');
    const appointed = str(map.appointed_on);
    const resigned = str(map.resigned_on);

    const facts = [
        `*Feature:* ${record.featureType}`,
        jurisdiction ? `*Jurisdiction:* ${jurisdiction}` : '',
        status ? `*Status:* ${status}` : '',
        type ? `*Company type:* ${type}` : '',
        address ? `*Address:* ${address}` : '',
        appointed ? `*Appointed:* ${appointed}` : '',
        resigned ? `*Resigned:* ${resigned}` : '',
        mechanisms ? `*Control:* ${mechanisms}` : '',
        website ? `*Website:* ${website}` : '',
        email ? `*Email:* ${email}` : '',
        phone ? `*Phone:* ${phone}` : '',
    ].filter(Boolean);

    const lines = [
        `:office: *${headline(map)}*`,
        facts.join('  •  '),
        url ? `<${url}|Open public record>` : '',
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
