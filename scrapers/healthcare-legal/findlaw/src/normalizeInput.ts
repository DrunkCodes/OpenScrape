import type {
    ActorInput,
    CombinationLimitRow,
    NormalizedInput,
    SearchTask,
    SearchTaskInput,
    WebhookFormat,
} from './types.js';
import { DEFAULT_RESULTS_PER_TASK, MAX_RESULTS_PER_TASK, resolveCombinationLimit } from './utils/combinationLimits.js';

const MAX_ITEMS_CAP = 10_000_000;

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function arr(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value
        .filter((item) => item !== null && item !== undefined)
        .map((item) => String(item).trim())
        .filter(Boolean);
}

function str(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

/**
 * Turn the task rows into runnable tasks: a state is required (it is what
 * identifies the market), the cap falls back to the global default, and
 * duplicates are collapsed. Rows without a state are dropped rather than
 * guessed at.
 */
function normalizeTasks(rows: unknown, defaultMaxResults: number): SearchTask[] {
    if (!Array.isArray(rows)) return [];
    const out: SearchTask[] = [];
    const seen = new Set<string>();

    for (const raw of rows) {
        if (!raw || typeof raw !== 'object') continue;
        const row = raw as SearchTaskInput;
        const state = str(row.state);
        if (!state) continue;
        const practiceArea = str(row.practiceArea) || undefined;
        const city = str(row.city) || undefined;
        const key = [practiceArea ?? '', state, city ?? ''].join('|').toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
            practiceArea,
            state,
            city,
            maxResults: Math.min(
                positiveInt(row.maxResults, defaultMaxResults),
                MAX_RESULTS_PER_TASK,
            ),
        });
    }
    return out;
}

/**
 * Tasks from the older shape: practice areas × states × cities, with a global
 * default and an optional override table. Kept so previously saved inputs run
 * exactly as they did.
 */
function tasksFromLists(
    practiceAreas: string[],
    states: string[],
    cities: string[],
    defaultMaxResults: number,
    overrides: CombinationLimitRow[] | undefined,
): SearchTask[] {
    const tasks: SearchTask[] = [];
    for (const state of states) {
        if (practiceAreas.length) {
            for (const practiceArea of practiceAreas) {
                if (cities.length) {
                    for (const city of cities) {
                        tasks.push({
                            practiceArea,
                            state,
                            city,
                            maxResults: resolveCombinationLimit(
                                { practiceArea, state, city },
                                defaultMaxResults,
                                overrides,
                            ),
                        });
                    }
                } else {
                    tasks.push({
                        practiceArea,
                        state,
                        maxResults: resolveCombinationLimit(
                            { practiceArea, state },
                            defaultMaxResults,
                            overrides,
                        ),
                    });
                }
            }
        } else {
            tasks.push({
                state,
                maxResults: resolveCombinationLimit({ state }, defaultMaxResults, overrides),
            });
        }
    }
    return tasks;
}

interface SectionOptions {
    tasks?: unknown;
    practiceAreas?: unknown;
    states?: unknown;
    cities?: unknown;
    defaultMaxResults?: unknown;
    overrides?: unknown;
}

function resolveSection(options: SectionOptions): SearchTask[] {
    const defaultMaxResults = Math.min(
        positiveInt(
            typeof options.defaultMaxResults === 'number' ? options.defaultMaxResults : undefined,
            DEFAULT_RESULTS_PER_TASK,
        ),
        MAX_RESULTS_PER_TASK,
    );

    const tasks = normalizeTasks(options.tasks, defaultMaxResults);
    if (tasks.length) return tasks;

    return tasksFromLists(
        arr(options.practiceAreas),
        arr(options.states),
        arr(options.cities),
        defaultMaxResults,
        Array.isArray(options.overrides) ? (options.overrides as CombinationLimitRow[]) : undefined,
    );
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const webhookUrl = (rawInput.webhookUrl ?? '').trim();

    const lawyerDefault =
        rawInput.searchMaxResultsPerTask ?? rawInput.searchMaxResultsPerCombination;
    const firmDefault =
        rawInput.firmSearchMaxResultsPerTask ?? rawInput.firmSearchMaxResultsPerCombination;

    return {
        enableSearchLawyers: rawInput.enableSearchLawyers === true,
        searchTasks: resolveSection({
            tasks: rawInput.searchTasks,
            practiceAreas: rawInput.searchPracticeAreas,
            states: rawInput.searchStates,
            cities: rawInput.searchCities,
            defaultMaxResults: lawyerDefault,
            overrides: rawInput.searchCombinationLimits,
        }),
        searchDepth: Math.min(positiveInt(rawInput.searchDepth, 20), 100),

        enableSearchFirms: rawInput.enableSearchFirms === true,
        firmSearchTasks: resolveSection({
            tasks: rawInput.firmSearchTasks,
            practiceAreas: rawInput.firmSearchPracticeAreas,
            states: rawInput.firmSearchStates,
            cities: rawInput.firmSearchCities,
            defaultMaxResults: firmDefault,
            overrides: rawInput.firmSearchCombinationLimits,
        }),
        firmSearchDepth: Math.min(positiveInt(rawInput.firmSearchDepth, 10), 100),

        enableLawyerProfiles: rawInput.enableLawyerProfiles === true,
        lawyerUrls: arr(rawInput.lawyerUrls),

        enableFirmProfiles: rawInput.enableFirmProfiles === true,
        firmUrls: arr(rawInput.firmUrls),

        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: arr(rawInput.scrapeUrls),

        enableLeadDetails: rawInput.enableLeadDetails !== false,

        maxItems: Math.min(positiveInt(rawInput.maxItems, 10_000), MAX_ITEMS_CAP),
        webhookUrl,
        webhookFormat: (rawInput.webhookFormat === 'slack' ? 'slack' : 'json') as WebhookFormat,
    };
}

export { isValidWebhookUrl };
