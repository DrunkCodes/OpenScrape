import { Actor } from 'apify';
import { runActor } from './runner.js';
import type { ActorInput, PlaceRecord, RunLogger } from './types.js';
import { AppleMapsClient } from './utils/appleMapsClient.js';
import { pushDataAndCharge } from './utils/ppeCharge.js';

await Actor.init();

const rawInput = (await Actor.getInput<ActorInput>()) ?? {};

const log: RunLogger = {
    info: (msg) => console.log(`[INFO] ${msg}`),
    warning: (msg) => console.warn(`[WARN] ${msg}`),
    error: (msg) => console.error(`[ERROR] ${msg}`),
    debug: (msg) => console.debug(`[DEBUG] ${msg}`),
};

const client = new AppleMapsClient();

try {
    const summary = await runActor(
        rawInput,
        client,
        async (record: PlaceRecord) => {
            return await pushDataAndCharge(record);
        },
        log,
    );

    await Actor.setValue('OUTPUT', summary);
    await Actor.exit();
} catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    log.error(`Actor failed: ${msg}`);
    await Actor.exit({ exitCode: 1, statusMessage: msg });
}
