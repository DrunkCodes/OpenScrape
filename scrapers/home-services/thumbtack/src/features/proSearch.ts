/**
 * Pro Search — the primary discovery feature.
 *
 * Each task is a trade + city pair. The trade is matched against the city's own
 * category navigation so "handyman", "Handyman Services" and "handyman" all
 * resolve to the same market, and the first category look-up starts at the same
 * time as the navigation check so nothing waits on a round trip it does not
 * need. When a task's cap is not met, neighbouring categories widen the search.
 */
import type { NormalizedInput, NormalizedSearchTask, ProRecord, RunContext } from '../types.js';
import type { CategoryPage, CityIndex, ThumbtackClient } from '../utils/thumbtackClient.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { TASK_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import { mapProCard, parseLocation, slugify } from '../utils/mapping.js';
import { publishProBatch, type PipelineDeps } from '../utils/proPipeline.js';
import { safeFailureMessage } from '../utils/safeLog.js';

/** Resolve a user's trade keyword against the city's own category list. */
export function resolveCategorySlug(category: string, index: CityIndex | null): string | null {
    const direct = slugify(category);
    if (!direct) return null;
    if (!index) return direct;

    const exact = index.byLabel.get(category.trim().toLowerCase());
    if (exact) return exact;

    if (index.slugs.includes(direct)) return direct;

    for (const variant of [direct, `${direct}s`, direct.replace(/s$/, '')]) {
        if (index.slugs.includes(variant)) return variant;
    }

    // Loose match: a navigation label that contains what the user typed.
    const tokens = direct.split('-').filter((token) => token.length > 2);
    if (tokens.length) {
        for (const [label, slug] of index.byLabel) {
            if (label.includes(direct) || direct.includes(label)) return slug;
        }
        for (const [label, slug] of index.byLabel) {
            if (tokens.every((token) => label.includes(token))) return slug;
        }
    }

    return direct;
}

export async function runProSearch(
    input: NormalizedInput,
    client: ThumbtackClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const tasks = input.searchTasks;
    if (!tasks.length) {
        ctx.log.warning(LogMessages.searchSkipNoTasks);
        return;
    }

    ctx.log.info(`Pro Search: ${tasks.length} task(s)`);
    const deps: PipelineDeps = { client, ctx, state, input };

    await mapWithConcurrency(tasks, TASK_CONCURRENCY, (task) => runTask(task, deps));

    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

async function runTask(task: NormalizedSearchTask, deps: PipelineDeps): Promise<void> {
    const { client, ctx, state, input } = deps;
    const maxItems = input.maxItems;

    const parsed = parseLocation(task.location);
    if (!parsed) {
        ctx.log.warning(LogMessages.searchLocationMissing(task.location));
        return;
    }

    ctx.log.info(LogMessages.searchStart(task.category, parsed.label, task.maxResults));

    const guess = slugify(task.category);
    const preloaded = new Map<string, CategoryPage | null>();

    // The navigation check and the first category look-up run together.
    let lookupError: unknown = null;
    const [indexOutcome, guessPage] = await Promise.all([
        client.getCityIndex(parsed.stateSlug, parsed.citySlug).catch((error: unknown) => {
            lookupError = error;
            return null;
        }),
        guess
            ? client
                  .getCategoryPage(parsed.stateSlug, parsed.citySlug, guess)
                  .then((page) => {
                      preloaded.set(guess, page);
                      return page;
                  })
                  .catch(() => null)
            : Promise.resolve(null),
    ]);

    if (!indexOutcome && !guessPage) {
        // A failed lookup and a genuinely unknown place are different problems.
        if (lookupError) ctx.log.warning(`Location lookup problem: ${safeFailureMessage(lookupError)}`);
        else ctx.log.warning(LogMessages.searchLocationMissing(parsed.label));
        return;
    }

    const slug = resolveCategorySlug(task.category, indexOutcome) ?? guess;
    if (!slug) {
        ctx.log.warning(LogMessages.searchCategoryMissing(task.category));
        return;
    }

    let accepted = 0;
    let stop = false;
    const visited = new Set<string>();
    const seenKeys = new Set<string>();
    const neighbours: Array<{ label: string; slug: string }> = [];

    /** Collect one category page and stream every pro on it. */
    const collectCategory = async (categorySlug: string, label: string): Promise<void> => {
        if (stop || visited.has(categorySlug)) return;
        visited.add(categorySlug);

        let page: CategoryPage | null | undefined = preloaded.get(categorySlug);
        preloaded.delete(categorySlug);
        if (page === undefined) {
            try {
                page = await client.getCategoryPage(parsed.stateSlug, parsed.citySlug, categorySlug);
            } catch (error) {
                ctx.log.warning(LogMessages.searchNoResults(label, parsed.label));
                ctx.log.info(`Collection problem: ${safeFailureMessage(error)}`);
                return;
            }
        }

        if (page?.related.length && !neighbours.length) neighbours.push(...page.related);

        if (!page || !page.cards.length) {
            ctx.log.info(LogMessages.searchNoResults(label, parsed.label));
            return;
        }

        ctx.log.info(LogMessages.searchPageFound(page.cards.length));

        // Duplicates are skipped, not counted, so the cap still gets filled.
        const records: ProRecord[] = [];
        for (const card of page.cards) {
            if (accepted + records.length >= task.maxResults) break;
            const record = mapProCard(card.pro, card.structured, {
                featureType: 'pro_search',
                category: label,
                categorySlug,
                stateAbbr: parsed.stateAbbr,
                searchCategory: task.category,
                searchLocation: parsed.label,
                searchTaskIndex: task.taskIndex,
                searchTaskLabel: task.label,
                position: accepted + records.length + 1,
            });
            const key = record.proId ?? record.profileUrl;
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);
            records.push(record);
        }

        if (!records.length) return;

        const written = await publishProBatch(records, deps, maxItems);
        accepted += written;
        if (written < records.length) stop = true;
    };

    await collectCategory(slug, task.category);

    // Widen into neighbouring categories until the task cap is met.
    if (!stop && accepted < task.maxResults && input.maxRelatedCategoriesPerTask > 0) {
        for (const neighbour of neighbours.slice(0, input.maxRelatedCategoriesPerTask)) {
            if (stop || accepted >= task.maxResults) break;
            if (!(await state.canContinue(maxItems))) break;
            ctx.log.info(LogMessages.searchRelated(neighbour.label));
            await collectCategory(neighbour.slug, neighbour.label);
        }
    }

    ctx.log.info(`Task "${task.label}": ${accepted} pro(s) matched.`);
}
