/**
 * Spaces — metadata and optional HLS stream URL.
 */

import { API_PATHS } from '../config/constants.js';
import type { ApiClient } from '../clients/apiClient.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { uniqueStrings } from '../utils/batching.js';
import { pushUnavailable, unavailableReasonFromError } from './shared.js';
import { ApiClientError } from '../utils/retry.js';

function str(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const s = String(value).trim();
    return s || null;
}

function num(value: unknown): number | null {
    if (value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function spaceSourceUrl(spaceId: string): string {
    return `https://x.com/i/spaces/${spaceId}`;
}

function normalizeSpaceRecord(
    raw: Record<string, unknown>,
    spaceId: string,
    streamUrl: string | null,
    input: NormalizedInput,
    payload: unknown,
): Record<string, unknown> {
    const hostRaw = raw.host ?? raw.creator;
    const host =
        hostRaw && typeof hostRaw === 'object'
            ? {
                  id: str((hostRaw as Record<string, unknown>).id),
                  username: str((hostRaw as Record<string, unknown>).username),
                  displayName: str((hostRaw as Record<string, unknown>).name),
              }
            : null;

    const speakersRaw = raw.speakers ?? raw.participants;
    const speakers = Array.isArray(speakersRaw)
        ? speakersRaw
              .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
              .map((s) => ({
                  id: str(s.id),
                  username: str(s.username),
                  displayName: str(s.name),
              }))
        : [];

    const record: Record<string, unknown> = {
        featureType: 'space',
        scrapedAt: new Date().toISOString(),
        sourceUrl: spaceSourceUrl(spaceId),
        inputRef: spaceId,
        id: str(raw.id) ?? spaceId,
        title: str(raw.title) ?? str(raw.name),
        state: str(raw.state) ?? str(raw.status),
        createdAt: str(raw.createdAt) ?? str(raw.created_at),
        startedAt: str(raw.startedAt) ?? str(raw.started_at),
        endedAt: str(raw.endedAt) ?? str(raw.ended_at),
        participantCount: num(raw.participantCount) ?? num(raw.total_live_listeners),
        topics: Array.isArray(raw.topics) ? raw.topics.map(String) : [],
        mediaKey: str(raw.mediaKey) ?? str(raw.media_key),
        host,
        speakers,
        streamUrl,
    };
    if (input.includeRaw) record.raw = payload;
    return record;
}

export async function runSpaces(
    input: NormalizedInput,
    client: ApiClient,
    ctx: RunContext,
): Promise<number> {
    const spaceIds = uniqueStrings(input.spaceIds);
    if (!spaceIds.length) return 0;

    let pushed = 0;

    for (const spaceId of spaceIds) {
        if (pushed >= input.maxItems) break;
        try {
            const payload = await client.get(API_PATHS.spaceById, { spaceId });
            const data =
                payload && typeof payload === 'object' && 'data' in payload
                    ? (payload as { data: unknown }).data
                    : payload;
            const row = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};

            let streamUrl: string | null = null;
            const mediaKey = str(row.mediaKey) ?? str(row.media_key);
            if (input.includeStreamUrl && mediaKey) {
                try {
                    const streamPayload = await client.get(API_PATHS.spaceStreamUrl, { mediaKey });
                    const streamData =
                        streamPayload && typeof streamPayload === 'object' && 'data' in streamPayload
                            ? (streamPayload as { data: unknown }).data
                            : streamPayload;
                    if (streamData && typeof streamData === 'object') {
                        streamUrl =
                            str((streamData as Record<string, unknown>).streamUrl) ??
                            str((streamData as Record<string, unknown>).url) ??
                            str((streamData as Record<string, unknown>).hlsUrl);
                    } else if (typeof streamData === 'string') {
                        streamUrl = streamData;
                    }
                } catch {
                    // stream URL is optional enrichment
                }
            }

            await ctx.pushData(normalizeSpaceRecord(row, spaceId, streamUrl, input, payload));
            pushed++;
        } catch (error) {
            if (error instanceof ApiClientError && error.code === 'auth') throw error;
            await pushUnavailable(
                ctx,
                spaceId,
                unavailableReasonFromError(error),
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    ctx.log.info(`Spaces pushed ${pushed} record(s) for ${spaceIds.length} space(s).`);
    return pushed;
}
