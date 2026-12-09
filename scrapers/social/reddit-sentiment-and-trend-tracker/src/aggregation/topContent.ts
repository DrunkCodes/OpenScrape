import type { MatchCandidate, SentimentLabel, TopContentRecord } from '../types.js';

interface RankedItem {
    candidate: MatchCandidate;
    sentimentScore: number;
    sentimentLabel: SentimentLabel;
    engagement: number;
}

function engagementScore(candidate: MatchCandidate): number {
    const score = candidate.score ?? 0;
    const comments = candidate.numComments ?? 0;
    return score + comments * 2;
}

export class TopContentTracker {
    private byScore = new Map<string, RankedItem[]>();
    private byEngagement = new Map<string, RankedItem[]>();
    private readonly topN: number;

    constructor(topN: number) {
        this.topN = topN;
    }

    add(
        candidate: MatchCandidate,
        sentimentScore: number,
        sentimentLabel: SentimentLabel,
    ): void {
        const item: RankedItem = {
            candidate,
            sentimentScore,
            sentimentLabel,
            engagement: engagementScore(candidate),
        };

        this.insert(this.byScore, candidate.term, item, (a, b) => (b.candidate.score ?? 0) - (a.candidate.score ?? 0));
        this.insert(this.byEngagement, candidate.term, item, (a, b) => b.engagement - a.engagement);
    }

    private insert(
        map: Map<string, RankedItem[]>,
        term: string,
        item: RankedItem,
        compare: (a: RankedItem, b: RankedItem) => number,
    ): void {
        const list = map.get(term) ?? [];
        list.push(item);
        list.sort(compare);
        map.set(term, list.slice(0, this.topN));
    }

    toRecords(): TopContentRecord[] {
        const scrapedAt = new Date().toISOString();
        const records: TopContentRecord[] = [];

        for (const [rankType, map] of [
            ['score', this.byScore] as const,
            ['engagement', this.byEngagement] as const,
        ]) {
            for (const [term, items] of map.entries()) {
                items.forEach((item, index) => {
                    records.push({
                        featureType: 'top_content',
                        rankType,
                        rank: index + 1,
                        streamType: item.candidate.streamType,
                        term,
                        id: item.candidate.id,
                        fullname: item.candidate.fullname,
                        title: item.candidate.title,
                        body: item.candidate.body,
                        url: item.candidate.url,
                        permalink: item.candidate.permalink,
                        subreddit: item.candidate.subreddit,
                        author: item.candidate.author,
                        score: item.candidate.score,
                        numComments: item.candidate.numComments,
                        sentimentScore: item.sentimentScore,
                        sentimentLabel: item.sentimentLabel,
                        createdAtISO: item.candidate.createdAtISO,
                        scrapedAt,
                    });
                });
            }
        }

        return records;
    }
}
