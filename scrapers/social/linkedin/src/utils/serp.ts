/**
 * Actor-facing SERP client — delegates to native DiscoveryEngine.
 * People: Mode A (Brave → ddgs) auto-switches to Mode B (ddgs-only) on rate limits.
 * Companies: LinkedIn jobs API → ddgs supplement.
 */
export { SerpClient, DiscoveryEngine } from '../discovery/engine.js';
export type { DiscoveryOptions, DiscoveryResult, DiscoverOptions } from '../discovery/engine.js';
export type { PeopleSearchFilters } from '../discovery/peopleSearch.js';
export type { CompanySearchFilters } from '../discovery/companySearch.js';
export type { PostsSearchFilters } from '../discovery/postsSearch.js';
