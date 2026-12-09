/**
 * ZipRecruiter MCP only registers one server-side tool: `search_jobs`.
 * Other names (job_search, find_jobs, etc.) must be aliased client-side.
 *
 * Param probe findings (scripts/probe-mcp-comprehensive.mjs):
 *   job_role  → official, always targeted
 *   query     → server maps to job_role (undocumented alias)
 *   search    → IGNORED → generic location-only results
 *   keywords  → IGNORED → generic results
 *   q         → IGNORED → generic results
 *   job_title → IGNORED → generic results
 */

export const MCP_SEARCH_TOOL = 'search_jobs';

/** Client-side aliases — all route to search_jobs on the server. */
export const MCP_TOOL_ALIASES: Record<string, string> = {
    search_jobs: MCP_SEARCH_TOOL,
    job_search: MCP_SEARCH_TOOL,
    searchJobs: MCP_SEARCH_TOOL,
    jobSearch: MCP_SEARCH_TOOL,
    find_jobs: MCP_SEARCH_TOOL,
    findJobs: MCP_SEARCH_TOOL,
    get_jobs: MCP_SEARCH_TOOL,
    ziprecruiter_search: MCP_SEARCH_TOOL,
    jobs_search: MCP_SEARCH_TOOL,
    list_jobs: MCP_SEARCH_TOOL,
    browse_jobs: MCP_SEARCH_TOOL,
    search: MCP_SEARCH_TOOL,
};

export function resolveMcpToolName(name: string): string {
    const key = name.trim();
    return MCP_TOOL_ALIASES[key] ?? MCP_SEARCH_TOOL;
}

export interface RawMcpSearchArgs {
    job_role?: string;
    query?: string;
    search?: string;
    keywords?: string;
    q?: string;
    job_title?: string;
    skills?: string[];
    location?: string;
    radius_miles?: number;
    country_admin_code?: string;
    max_posted_minutes_ago?: number;
    salary_min?: number;
    salary_max?: number;
    location_types?: string[];
    employment_types?: string[];
    seniority_classes?: string[];
    offset?: number;
    [key: string]: unknown;
}

/**
 * Normalize caller args so the MCP always receives `job_role`.
 * Never forward `search`/`keywords`/`q`/`job_title` — the server ignores them.
 */
export function normalizeMcpSearchArgs(raw: RawMcpSearchArgs): Record<string, unknown> {
    const jobRole =
        raw.job_role?.trim() ||
        raw.query?.trim() ||
        undefined;

    const args: Record<string, unknown> = {};

    if (jobRole) args.job_role = jobRole;

    if (raw.location) args.location = raw.location;
    if (raw.radius_miles != null && raw.radius_miles > 0) args.radius_miles = raw.radius_miles;
    if (raw.country_admin_code) args.country_admin_code = raw.country_admin_code;
    if (raw.max_posted_minutes_ago != null) args.max_posted_minutes_ago = raw.max_posted_minutes_ago;
    if (raw.salary_min != null) args.salary_min = raw.salary_min;
    if (raw.salary_max != null) args.salary_max = raw.salary_max;
    if (raw.location_types?.length) args.location_types = raw.location_types;
    if (raw.employment_types?.length) args.employment_types = raw.employment_types;
    if (raw.seniority_classes?.length) args.seniority_classes = raw.seniority_classes;
    if (raw.skills?.length) args.skills = raw.skills;
    if (raw.offset != null) args.offset = raw.offset;

    return args;
}