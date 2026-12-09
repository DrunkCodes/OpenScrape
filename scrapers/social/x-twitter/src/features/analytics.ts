/**
 * User Analytics — authenticated account metrics time series.
 */

import { API_PATHS } from '../config/constants.js';
import type { AuthClient } from '../clients/authClient.js';
import type { NormalizedInput, RunContext } from '../types.js';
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

function defaultAnalyticsRange(): { fromTime: string; toTime: string } {
    const toTime = new Date();
    const fromTime = new Date(toTime);
    fromTime.setDate(fromTime.getDate() - 30);
    return { fromTime: fromTime.toISOString(), toTime: toTime.toISOString() };
}

function metricMap(metricValues: unknown): Record<string, number | null> {
    const out: Record<string, number | null> = {};
    if (!Array.isArray(metricValues)) return out;
    for (const cell of metricValues) {
        if (!cell || typeof cell !== 'object') continue;
        const m = cell as Record<string, unknown>;
        const type = str(m.metric_type) ?? str(m.metricType);
        if (!type) continue;
        out[type] = num(m.metric_value) ?? num(m.metricValue);
    }
    return out;
}

export async function runAnalytics(
    input: NormalizedInput,
    authClient: AuthClient,
    ctx: RunContext,
): Promise<number> {
    const defaults = defaultAnalyticsRange();
    const fromTime = input.analyticsFromTime || defaults.fromTime;
    const toTime = input.analyticsToTime || defaults.toTime;
    let pushed = 0;

    try {
        const payload = await authClient.get(API_PATHS.userAnalytics, {
            fromTime,
            toTime,
            granularity: input.analyticsGranularity,
            showVerifiedFollowers: input.analyticsShowVerifiedFollowers ? 'true' : 'false',
        });

        const data =
            payload && typeof payload === 'object' && 'data' in payload
                ? (payload as { data: unknown }).data
                : payload;
        if (!data || typeof data !== 'object') {
            await pushUnavailable(ctx, 'analytics', 'invalid', 'Analytics response was empty.');
            return 0;
        }

        const d = data as Record<string, unknown>;
        const series = d.organic_metrics_time_series ?? d.organicMetricsTimeSeries;
        const verifiedFollowers = num(d.verified_follower_count) ?? num(d.verifiedFollowerCount);
        const rows = Array.isArray(series) ? series : [];

        if (!rows.length) {
            const record: Record<string, unknown> = {
                featureType: 'user_analytics',
                scrapedAt: new Date().toISOString(),
                sourceUrl: null,
                inputRef: 'analytics',
                period: null,
                fromTime,
                toTime,
                granularity: input.analyticsGranularity,
                verifiedFollowers,
                impressions: null,
                engagements: null,
                engagementRate: null,
                followerDelta: null,
            };
            if (input.includeRaw) record.raw = payload;
            await ctx.pushData(record);
            pushed++;
        } else {
            for (const row of rows) {
                if (pushed >= input.maxItems) break;
                if (!row || typeof row !== 'object') continue;
                const r = row as Record<string, unknown>;
                const ts = r.timestamp;
                const period =
                    ts && typeof ts === 'object'
                        ? str((ts as Record<string, unknown>).iso8601_time) ??
                          str((ts as Record<string, unknown>).iso8601Time)
                        : str(ts);
                const metrics = metricMap(r.metric_values ?? r.metricValues);
                const impressions = metrics.Impressions ?? null;
                const engagements = metrics.Engagements ?? null;
                const engagementRate =
                    impressions && engagements && impressions > 0
                        ? engagements / impressions
                        : null;

                const record: Record<string, unknown> = {
                    featureType: 'user_analytics',
                    scrapedAt: new Date().toISOString(),
                    sourceUrl: null,
                    inputRef: 'analytics',
                    period,
                    fromTime,
                    toTime,
                    granularity: input.analyticsGranularity,
                    verifiedFollowers: input.analyticsShowVerifiedFollowers ? verifiedFollowers : null,
                    impressions,
                    engagements,
                    engagementRate,
                    followerDelta: metrics.Follows ?? metrics.Followers ?? null,
                    metrics,
                };
                if (input.includeRaw) record.raw = row;
                await ctx.pushData(record);
                pushed++;
            }
        }
    } catch (error) {
        if (error instanceof ApiClientError && (error.code === 'auth_expired' || error.code === 'proxy')) {
            throw error;
        }
        await pushUnavailable(
            ctx,
            'analytics',
            unavailableReasonFromError(error),
            error instanceof Error ? error.message : String(error),
        );
    }

    ctx.log.info(`Analytics pushed ${pushed} record(s).`);
    return pushed;
}
