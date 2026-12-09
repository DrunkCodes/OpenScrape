import { gotScraping } from 'got-scraping';
import type { DatasetRecord, PostRecord, WebhookFormat } from '../types.js';

function isPostRecord(record: DatasetRecord): record is PostRecord {
    return 'title' in record;
}

function compactPayload(record: DatasetRecord): Record<string, unknown> {
    if (isPostRecord(record)) {
        return {
            type: 'post',
            subreddit: record.subreddit,
            title: record.title,
            author: record.author,
            score: record.score,
            permalink: record.permalink,
            matchedKeywords: record.matchedKeywords,
            matchedSnippet: record.matchedSnippet,
            matchedIn: record.matchedIn,
            scrapedAt: record.scrapedAt,
        };
    }

    return {
        type: 'comment',
        subreddit: record.subreddit,
        body: record.body,
        author: record.author,
        score: record.score,
        permalink: record.permalink,
        matchedKeywords: record.matchedKeywords,
        matchedSnippet: record.matchedSnippet,
        matchedIn: record.matchedIn,
        scrapedAt: record.scrapedAt,
    };
}

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const keywords = record.matchedKeywords?.join(', ') ?? 'match';
    const subreddit = record.subreddit ?? 'reddit';
    const link = record.permalink ?? '';
    const preview = record.matchedSnippet ?? (isPostRecord(record) ? record.title : record.body) ?? '';

    const headline = isPostRecord(record)
        ? `*${record.title ?? 'Post match'}*`
        : `Comment by *${record.author ?? 'unknown'}*`;

    return {
        text: `Reddit keyword match: ${keywords} in r/${subreddit}`,
        blocks: [
            {
                type: 'section',
                text: {
                    type: 'mrkdwn',
                    text: `🔔 *Keyword match* in r/${subreddit}\nKeywords: *${keywords}*\n${headline}\n>${preview.slice(0, 280)}`,
                },
            },
            ...(link
                ? [
                      {
                          type: 'actions',
                          elements: [
                              {
                                  type: 'button',
                                  text: { type: 'plain_text', text: 'View on Reddit' },
                                  url: link,
                              },
                          ],
                      },
                  ]
                : []),
        ],
    };
}

export async function sendWebhookAlert(
    url: string,
    format: WebhookFormat,
    record: DatasetRecord,
    log?: (message: string) => void,
): Promise<void> {
    const payload = format === 'slack' ? slackPayload(record) : compactPayload(record);

    try {
        await gotScraping({
            url,
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            json: payload,
            timeout: { request: 15_000 },
            retry: { limit: 1 },
        });
    } catch (error) {
        log?.('Alert delivery failed — match was still saved to the dataset');
    }
}
