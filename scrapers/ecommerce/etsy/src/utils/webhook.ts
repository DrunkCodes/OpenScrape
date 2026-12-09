import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';
export function webhookPayload(record: DatasetRecord, format: WebhookFormat): unknown {
    if (format === 'json') return record;
    const title = record.recordType === 'listing' ? record.title ?? 'Etsy listing' : record.display_name ?? record.seller_shop_name;
    const price = record.recordType === 'listing' && record.current_price !== null ? `${record.currency ?? ''} ${record.current_price}` : '';
    return { text: `${title}${price ? ` — ${price}` : ''}\n${record.url}` };
}
export class WebhookQueue {
    private readonly pending = new Set<Promise<void>>();
    constructor(private readonly url: string | undefined, private readonly format: WebhookFormat, private readonly warn: (msg: string) => void) {}
    send(record: DatasetRecord): void {
        if (!this.url) return;
        if (this.pending.size >= 32) { this.warn(LogMessages.webhookFailed); return; }
        const task = this.deliver(record).finally(() => this.pending.delete(task));
        this.pending.add(task);
    }
    private async deliver(record: DatasetRecord): Promise<void> {
        try {
            const response = await fetch(this.url!, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(webhookPayload(record, this.format)), redirect: 'error', signal: AbortSignal.timeout(5_000) });
            await response.body?.cancel();
            if (!response.ok) this.warn(LogMessages.webhookFailed);
        } catch { this.warn(LogMessages.webhookFailed); }
    }
    async drain(): Promise<void> { await Promise.all(this.pending); }
}
