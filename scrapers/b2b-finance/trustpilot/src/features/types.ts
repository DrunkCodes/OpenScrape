import type { DatasetRecord, NormalizedInput, RunLogger } from '../types.js';
import type { TrustpilotClient } from '../utils/trustpilotClient.js';

export interface FeatureContext {
    /** Stream one row to the dataset. Returns false when the run should stop. */
    pushData: (record: DatasetRecord) => Promise<boolean>;
    log: RunLogger;
    /** Global stop condition (spending limit). */
    state: { canContinue: () => boolean };
}

export interface FeatureDeps {
    input: NormalizedInput;
    client: TrustpilotClient;
    ctx: FeatureContext;
}
