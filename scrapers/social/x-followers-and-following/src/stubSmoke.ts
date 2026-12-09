/**
 * Stub smoke test — exercises every relationship with X_DATA_API_STUB=1.
 * Exit 0 on success, 1 on failure.
 */

import type { ActorInput, DatasetRecord, RelationshipType } from './types.js';

process.env.X_DATA_API_STUB = '1';
process.env.X_DATA_API_KEY = process.env.X_DATA_API_KEY ?? 'stub';

const { createApiClient } = await import('./clients/apiClient.js');
const { runActor } = await import('./runner.js');

const input: ActorInput = {
    usernames: ['nasa'],
    userIds: ['2000000000000000009'],
    relationships: ['followers', 'following', 'verified_followers', 'subscriptions'],
    maxUsersPerAccount: 10,
    maxItems: 200,
};

const client = createApiClient({ maxRetries: 2, baseDelayMs: 100, maxDelayMs: 500 });

const records: DatasetRecord[] = [];

const summary = await runActor(
    input,
    client,
    async (record) => {
        records.push(record);
        return true;
    },
    {
        info: (msg) => console.log(`[info] ${msg}`),
        warning: (msg) => console.warn(`[warn] ${msg}`),
        error: (msg) => console.error(`[error] ${msg}`),
    },
);

const expected: RelationshipType[] = ['followers', 'following', 'verified_followers', 'subscriptions'];

let failed = false;

for (const rel of expected) {
    const count = summary.recordCounts[rel] ?? 0;
    if (count <= 0) {
        console.error(`FAIL: relationship "${rel}" produced 0 records`);
        failed = true;
    }
}

// Every user row must carry the discriminator + source tags.
const userRows = records.filter(
    (r) => typeof r === 'object' && r !== null && (r as { featureType?: string }).featureType !== 'unavailable',
);
for (const row of userRows) {
    const r = row as Record<string, unknown>;
    if (!r.relationshipType || !r.featureType) {
        console.error('FAIL: user row missing relationshipType/featureType', r);
        failed = true;
        break;
    }
    if (r.sourceUserId === undefined || r.sourceUsername === undefined) {
        console.error('FAIL: user row missing sourceUserId/sourceUsername', r);
        failed = true;
        break;
    }
}

if (summary.errors.length) {
    console.error('FAIL: run reported errors:', summary.errors);
    failed = true;
}

if (records.length === 0) {
    console.error('FAIL: no records pushed');
    failed = true;
}

if (failed) {
    console.error(`Stub smoke FAILED (${records.length} total records)`);
    process.exit(1);
}

console.log(
    `Stub smoke PASSED — ${records.length} records, ${summary.upstreamRequestCount} stub requests, ` +
        `counts=${JSON.stringify(summary.recordCounts)}`,
);
process.exit(0);
