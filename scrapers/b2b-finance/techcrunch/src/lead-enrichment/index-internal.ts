/**
 * index-internal.ts — break the cycle between index.ts (which needs these for
 * runtime work) and the public export surface.
 */
export { ResultCache } from './cache.js';
export { BudgetTracker } from './budget.js';
export { DEPTH_BUDGETS } from './budget.js';
