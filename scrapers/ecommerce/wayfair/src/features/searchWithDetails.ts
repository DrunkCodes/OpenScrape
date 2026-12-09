import type { ActorInput, RunContext, SearchRecord } from '../types.js';
import type { WayfairHttpClient } from '../utils/httpClient.js';
import { runDetailsBatch } from '../scraper/detailsBatch.js';

/** Fetch PDP details sequentially (fresh browser per product) and push merged rows. */
export async function runSearchWithDetails(
  input: ActorInput,
  client: WayfairHttpClient,
  ctx: RunContext,
  searchRecords: SearchRecord[],
) {
  const country = (input.country || 'US') as any;
  await runDetailsBatch(client, searchRecords, ctx, country);
}
