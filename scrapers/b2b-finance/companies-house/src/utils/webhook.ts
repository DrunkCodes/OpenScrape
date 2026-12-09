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

/** Headline for the row, depending on which feature produced it. */
function headline(map: Record<string, unknown>): string {
    const company = str(map.company_name) ?? 'Company';
    switch (map.featureType) {
        case 'officers': {
            const officer = str(map.officer_name) ?? 'Officer';
            const role = str(map.officer_role);
            return `${officer}${role ? ` — ${role}` : ''} · ${company}`;
        }
        case 'filing_history': {
            const type = str(map.filing_type);
            const date = str(map.filing_date);
            return `Filing${type ? ` ${type}` : ''}${date ? ` · ${date}` : ''} · ${company}`;
        }
        case 'charges': {
            const code = str(map.charge_code);
            return `Charge${code ? ` ${code}` : ''} · ${company}`;
        }
        case 'insolvency': {
            const type = str(map.case_type);
            return `Insolvency case${type ? ` · ${type}` : ''} · ${company}`;
        }
        case 'significant_control': {
            const owner = str(map.owner_name) ?? 'Owner';
            return `${owner} owns ${company}`;
        }
        default: {
            const number = str(map.company_number);
            return `${company}${number ? ` (${number})` : ''}`;
        }
    }
}

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const map = asMap(record);
    const url = str(map.officer_link) ?? str(map.charge_link) ?? str(map.filing_link) ?? str(map.url) ?? '';
    const number = str(map.company_number);
    const status = str(map.company_status);
    const type = str(map.company_type);
    const incorporated = str(map.incorporated_on);
    const address = str(map.registered_office_address);
    const email = str(map.email);
    const phone = str(map.phone);
    const nature = Array.isArray(map.natures_of_control) ? (map.natures_of_control as string[]).join('; ') : null;
    const entitled = Array.isArray(map.persons_entitled) ? (map.persons_entitled as string[]).join(', ') : null;

    const facts = [
        `*Type:* ${record.featureType}`,
        number ? `*Company number:* ${number}` : '',
        status ? `*Status:* ${status}` : '',
        type ? `*Type:* ${type}` : '',
        incorporated ? `*Incorporated:* ${incorporated}` : '',
        address ? `*Address:* ${address}` : '',
        nature ? `*Nature of control:* ${nature}` : '',
        entitled ? `*Persons entitled:* ${entitled}` : '',
        email ? `*Email:* ${email}` : '',
        phone ? `*Phone:* ${phone}` : '',
    ].filter(Boolean);

    const lines = [
        `:office: *${headline(map)}*`,
        facts.join('  •  '),
        url ? `<${url}|Open on the register>` : '',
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
