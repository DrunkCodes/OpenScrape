import { gotScraping } from 'got-scraping';
import type { AgentContact, DatasetRecord, PropertyListing, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    // Agent profile rows carry no featureType; property rows always do.
    if (!('featureType' in record)) {
        const agent = record as AgentContact;
        const lines = [
            `:bust_in_silhouette: *${agent.agentName ?? 'Agent'}*`,
            agent.brokerageName ? `*Brokerage:* ${agent.brokerageName}` : '',
            agent.phone ? `*Phone:* ${agent.phone}` : '',
            agent.email ? `*Email:* ${agent.email}` : '',
            agent.website ? `*Website:* ${agent.website}` : '',
            agent.agentUrl ? `<${agent.agentUrl}|Profile>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const property = record as PropertyListing;
    const price = property.price ? `*Price:* $${Math.round(property.price).toLocaleString('en-US')}` : '';
    const beds =
        property.bedrooms != null || property.bathrooms != null
            ? `*${property.bedrooms ?? '—'} bd / ${property.bathrooms ?? '—'} ba*`
            : '';
    const agent = [property.agentName, property.agentPhone].filter(Boolean).join(' • ');
    const lines = [
        `:house: *${property.address ?? 'Property'}*`,
        price,
        beds,
        agent ? `*Agent:* ${agent}` : '',
        property.propertyUrl ? `<${property.propertyUrl}|View listing>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/** Best-effort webhook delivery — failures never stop the run or dataset writes. */
export async function sendWebhook(
    record: DatasetRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const json = format === 'slack' ? slackPayload(record) : record;
        await gotScraping({
            url,
            method: 'POST',
            json,
            responseType: 'text',
            timeout: { request: 15_000 },
            retry: { limit: 1 },
            throwHttpErrors: false,
        });
    } catch {
        log?.('Webhook delivery failed');
    }
}
