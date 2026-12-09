import type { GrailedClient } from './utils/grailedClient.js';
import type { NormalizedInput, RunContext } from './types.js';

/** Everything a feature needs to run. */
export interface FeatureContext {
    client: GrailedClient;
    input: NormalizedInput;
    ctx: RunContext;
    maxItems: number;
}
