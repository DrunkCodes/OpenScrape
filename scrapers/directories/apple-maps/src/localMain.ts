import { readFile } from 'node:fs/promises';
import { runActor } from './runner.js';
import type { ActorInput, PlaceRecord, RunLogger } from './types.js';
import { AppleMapsClient } from './utils/appleMapsClient.js';

let rawInput: ActorInput = {};

try {
    const content = await readFile('local.input.json', 'utf-8');
    rawInput = JSON.parse(content);
} catch {
    console.log('[localMain] No local.input.json found, running with default demo parameters.');
    rawInput = {
        enableSearch: true,
        searchTasks: [{ query: 'coffee shops', location: 'Austin, TX', placesPerQuery: 5 }],
        placesPerQuery: 5,
        fetchPlaceDetails: true,
        maxItems: 10,
    };
}

const collected: PlaceRecord[] = [];

const log: RunLogger = {
    info: (msg) => console.log(`[INFO] ${msg}`),
    warning: (msg) => console.warn(`[WARN] ${msg}`),
    error: (msg) => console.error(`[ERROR] ${msg}`),
    debug: (msg) => console.debug(`[DEBUG] ${msg}`),
};

const client = new AppleMapsClient();

console.log('[localMain] Starting local collection run…');
const t0 = Date.now();

const summary = await runActor(
    rawInput,
    client,
    async (record: PlaceRecord) => {
        collected.push(record);
        console.log(`[PUSH] ${record.name} (${record.category}) - ${record.phone || 'No phone'} - ${record.website || 'No website'}`);
    },
    log,
);

console.log(`\n[localMain] Run complete in ${Date.now() - t0}ms. Total places collected: ${collected.length}`);
console.log('[localMain] Summary:');
console.log(JSON.stringify(summary, null, 2));
