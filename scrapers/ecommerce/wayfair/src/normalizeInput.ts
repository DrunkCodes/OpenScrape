import type { ActorInput } from './types.js';

export function normalizeInput(input: ActorInput): ActorInput {
  const country = (input.country || 'US') as any;

  const searchKeywords = input.searchKeywords?.length
    ? input.searchKeywords
    : (input as any).searchKeyword
      ? [(input as any).searchKeyword]
      : [];

  return {
    ...input,
    country,
    searchKeywords,
    productSkus: input.productSkus || [],
    productUrls: input.productUrls || [],
  };
}
