import type { BucketInterval, MatchCandidate, SentimentLabel, TrendBucketRecord } from '../types.js';

interface BucketAccumulator {
    term: string;
    bucketStartISO: string;
    bucketEndISO: string;
    interval: BucketInterval;
    mentions: number;
    authors: Set<string>;
    sentimentSum: number;
    positive: number;
    neutral: number;
    negative: number;
    totalUpvotes: number;
}

export function getBucketBounds(createdUtc: number, interval: BucketInterval): { start: Date; end: Date } {
    const date = new Date(createdUtc * 1000);

    if (interval === 'hour') {
        const start = new Date(date);
        start.setUTCMinutes(0, 0, 0);
        const end = new Date(start);
        end.setUTCHours(end.getUTCHours() + 1);
        return { start, end };
    }

    if (interval === 'week') {
        const start = new Date(date);
        const day = start.getUTCDay();
        const diff = day === 0 ? -6 : 1 - day;
        start.setUTCDate(start.getUTCDate() + diff);
        start.setUTCHours(0, 0, 0, 0);
        const end = new Date(start);
        end.setUTCDate(end.getUTCDate() + 7);
        return { start, end };
    }

    const start = new Date(date);
    start.setUTCHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 1);
    return { start, end };
}

function bucketKey(term: string, bucketStartISO: string): string {
    return `${term}|${bucketStartISO}`;
}

export class TrendAggregator {
    private buckets = new Map<string, BucketAccumulator>();
    private readonly interval: BucketInterval;

    constructor(interval: BucketInterval) {
        this.interval = interval;
    }

    add(
        candidate: MatchCandidate,
        sentimentScore: number,
        sentimentLabel: SentimentLabel,
    ): void {
        if (!candidate.createdUtc) return;

        const { start, end } = getBucketBounds(candidate.createdUtc, this.interval);
        const bucketStartISO = start.toISOString();
        const key = bucketKey(candidate.term, bucketStartISO);

        let bucket = this.buckets.get(key);
        if (!bucket) {
            bucket = {
                term: candidate.term,
                bucketStartISO,
                bucketEndISO: end.toISOString(),
                interval: this.interval,
                mentions: 0,
                authors: new Set(),
                sentimentSum: 0,
                positive: 0,
                neutral: 0,
                negative: 0,
                totalUpvotes: 0,
            };
            this.buckets.set(key, bucket);
        }

        bucket.mentions += 1;
        if (candidate.author) bucket.authors.add(candidate.author);
        bucket.sentimentSum += sentimentScore;
        bucket.totalUpvotes += candidate.score ?? 0;

        if (sentimentLabel === 'positive') bucket.positive += 1;
        else if (sentimentLabel === 'negative') bucket.negative += 1;
        else bucket.neutral += 1;
    }

    toRecords(): TrendBucketRecord[] {
        const scrapedAt = new Date().toISOString();
        return [...this.buckets.values()]
            .map((bucket) => ({
                featureType: 'trend_bucket' as const,
                term: bucket.term,
                bucketStartISO: bucket.bucketStartISO,
                bucketEndISO: bucket.bucketEndISO,
                interval: bucket.interval,
                mentions: bucket.mentions,
                uniqueAuthors: bucket.authors.size,
                avgSentiment: bucket.mentions ? bucket.sentimentSum / bucket.mentions : 0,
                netSentiment: bucket.sentimentSum,
                positive: bucket.positive,
                neutral: bucket.neutral,
                negative: bucket.negative,
                totalUpvotes: bucket.totalUpvotes,
                scrapedAt,
            }))
            .sort((a, b) => a.bucketStartISO.localeCompare(b.bucketStartISO) || a.term.localeCompare(b.term));
    }

    getLatestBucketsByTerm(): Map<string, TrendBucketRecord> {
        const latest = new Map<string, TrendBucketRecord>();
        for (const record of this.toRecords()) {
            const existing = latest.get(record.term);
            if (!existing || record.bucketStartISO > existing.bucketStartISO) {
                latest.set(record.term, record);
            }
        }
        return latest;
    }
}
