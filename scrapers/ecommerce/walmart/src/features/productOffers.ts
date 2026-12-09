import type { ActorInput, RunContext } from '../types.js';
import type { WalmartHttpClient } from '../utils/httpClient.js';

/** Stub - not used in current Phase 2 focus (Product Details rich parser). */
export async function runProductOffers(_input: ActorInput, _client: WalmartHttpClient, ctx: RunContext) {
  ctx.log.info('Product Offers feature stubbed for Phase 2');
}