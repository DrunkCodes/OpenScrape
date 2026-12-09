/**
 * Category taxonomy — resolves the marketplace's catalog category tree once
 * per run and keeps a shared id → path lookup so every listing row can carry
 * a human-readable category path.
 */

import type { KijijiClient } from './kijijiClient.js';

export interface CategoryNode {
    id: string;
    path: string;
    isLeaf: boolean;
}

/** Module-level cache: one fetch per actor run, shared across features. */
let cachedTree: CategoryNode[] | null = null;
const idToPath = new Map<string, string>();

/**
 * Load (and cache) the category tree. Safe to call repeatedly; only the
 * first call reaches the catalog.
 */
export async function loadCategoryIndex(client: KijijiClient): Promise<CategoryNode[]> {
    if (cachedTree) return cachedTree;
    try {
        cachedTree = await client.getCategoryTree();
        for (const node of cachedTree) idToPath.set(node.id, node.path);
    } catch {
        // Taxonomy is enrichment context — a failed load never blocks a run.
        cachedTree = [];
    }
    return cachedTree;
}

/** Human-readable path for a numeric category id, e.g. 284 → "Clothing > Women's - Tops & Outerwear". */
export function categoryPathForId(id: number | string | null | undefined): string | null {
    if (id == null) return null;
    return idToPath.get(String(id)) ?? null;
}

/**
 * Resolve user-supplied category selections (names or numeric ids) to ids.
 * Returns the leaf-or-deepest matches; empty result → run unscoped.
 */
export async function resolveCategoryIds(client: KijijiClient, inputs: string[]): Promise<string[]> {
    if (!inputs.length) return [];
    await loadCategoryIndex(client);
    return client.resolveCategories(inputs);
}

/**
 * Resolve user-supplied locations (province/region/city names or numeric ids)
 * to catalog location ids. Empty result → search all of Canada.
 */
export async function resolveLocationIds(client: KijijiClient, inputs: string[]): Promise<string[]> {
    if (!inputs.length) return [];
    return client.resolveLocations(inputs);
}
