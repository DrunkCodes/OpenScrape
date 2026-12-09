/**
 * Map Apify Console input to normalized internal input with defaults applied.
 */

import { DEFAULTS } from './config/constants.js';
import type { ActorInput, NormalizedInput, RelationshipType } from './types.js';
import { stripAt, uniqueStrings } from './utils/batching.js';

const VALID_RELATIONSHIPS: RelationshipType[] = [
    'followers',
    'following',
    'verified_followers',
    'subscriptions',
];

const DEFAULT_RELATIONSHIPS: RelationshipType[] = ['followers', 'following'];

function arr(value: string[] | undefined): string[] {
    return value ?? [];
}

function normalizeRelationships(value: RelationshipType[] | undefined): RelationshipType[] {
    if (!value || !value.length) return [...DEFAULT_RELATIONSHIPS];
    const seen = new Set<RelationshipType>();
    const out: RelationshipType[] = [];
    for (const r of value) {
        if (VALID_RELATIONSHIPS.includes(r) && !seen.has(r)) {
            seen.add(r);
            out.push(r);
        }
    }
    return out.length ? out : [...DEFAULT_RELATIONSHIPS];
}

export function normalizeInput(input: ActorInput): NormalizedInput {
    return {
        usernames: uniqueStrings(arr(input.usernames).map(stripAt)),
        userIds: uniqueStrings(arr(input.userIds)),
        relationships: normalizeRelationships(input.relationships),
        maxUsersPerAccount: input.maxUsersPerAccount ?? DEFAULTS.maxUsersPerAccount,
        minFollowers: input.minFollowers ?? DEFAULTS.minFollowers,
        maxItems: input.maxItems ?? DEFAULTS.maxItems,
        pageSize: input.pageSize ?? DEFAULTS.pageSize,
        maxRetries: input.maxRetries ?? DEFAULTS.maxRetries,
        retryBaseDelayMs: input.retryBaseDelayMs ?? DEFAULTS.retryBaseDelayMs,
        retryMaxDelayMs: input.retryMaxDelayMs ?? DEFAULTS.retryMaxDelayMs,
        includeRaw: input.includeRaw ?? false,
    };
}
