/**
 * Actor-facing SERP client — delegates to native DiscoveryEngine (posts only).
 */
export { SerpClient, DiscoveryEngine } from '../discovery/engine.js';
export type { DiscoveryOptions, DiscoveryResult, DiscoverOptions } from '../discovery/engine.js';
export type { PostsSearchFilters } from '../discovery/postsSearch.js';