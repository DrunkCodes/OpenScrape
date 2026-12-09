import type { TrendBucketRecord, WebhookFormat } from '../types.js';

export interface SpikeAlert {
    term: string;
    bucket: TrendBucketRecord;
    reason: 'mentions' | 'sentiment';
    threshold: number;
}

export function detectSpikes(
    buckets: TrendBucketRecord[],
    threshold: number,
): SpikeAlert[] {
    if (threshold <= 0) return [];

    const latestByTerm = new Map<string, TrendBucketRecord>();
    for (const bucket of buckets) {
        const existing = latestByTerm.get(bucket.term);
        if (!existing || bucket.bucketStartISO > existing.bucketStartISO) {
            latestByTerm.set(bucket.term, bucket);
        }
    }

    const alerts: SpikeAlert[] = [];
    for (const bucket of latestByTerm.values()) {
        if (bucket.mentions >= threshold) {
            alerts.push({ term: bucket.term, bucket, reason: 'mentions', threshold });
        }
        if (Math.abs(bucket.netSentiment) >= threshold) {
            alerts.push({ term: bucket.term, bucket, reason: 'sentiment', threshold });
        }
    }

    return alerts;
}

export async function sendWebhook(
    url: string,
    format: WebhookFormat,
    alerts: SpikeAlert[],
): Promise<void> {
    if (!url || !alerts.length) return;

    const payload =
        format === 'slack'
            ? {
                  text: alerts
                      .map(
                          (a) =>
                              `*${a.term}* spike (${a.reason}): ${a.bucket.mentions} mentions, net sentiment ${a.bucket.netSentiment.toFixed(2)} in bucket ${a.bucket.bucketStartISO}`,
                      )
                      .join('\n'),
              }
            : {
                  event: 'reddit_sentiment_spike',
                  alerts: alerts.map((a) => ({
                      term: a.term,
                      reason: a.reason,
                      threshold: a.threshold,
                      bucket: a.bucket,
                  })),
              };

    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });

    if (!response.ok) {
        throw new Error('Webhook delivery failed');
    }
}
