/**
 * Dataset-schema conformance for outgoing rows.
 *
 * The platform validates every dataset write against the Actor's declared
 * dataset schema and rejects the whole write (HTTP 400, "Schema validation
 * failed") as soon as one field does not match — a null in an array-typed
 * field is enough to lose a row, and that error never names the field. Every
 * row is therefore conformed to the declared schema just before it is written,
 * and anything that still cannot be conformed is reported with its exact field
 * so it can be fixed instead of guessed at.
 */

import { existsSync, readFileSync } from 'node:fs';
import { log } from 'apify';

interface FieldSpec {
    type?: string | string[];
    enum?: unknown[];
    properties?: Record<string, FieldSpec>;
    items?: FieldSpec;
}

interface SchemaFields extends FieldSpec {
    required?: string[];
}

export interface ConformanceResult {
    /** The row as it should be written. */
    record: Record<string, unknown>;
    /** Fields that could not be conformed (reported, never blocking). */
    problems: string[];
}

let cachedFields: SchemaFields | null | undefined;
let warned = false;

/** The Actor's declared dataset schema, when the project ships one. */
function loadSchemaFields(): SchemaFields | null {
    if (cachedFields !== undefined) return cachedFields;
    cachedFields = null;
    try {
        // Resolved from the module, so it works from src/ (dev) and dist/ (run).
        const url = new URL('../../.actor/dataset_schema.json', import.meta.url);
        if (existsSync(url)) {
            const parsed = JSON.parse(readFileSync(url, 'utf-8')) as { fields?: SchemaFields };
            cachedFields = parsed.fields ?? null;
        }
    } catch {
        cachedFields = null;
    }
    return cachedFields;
}

function typeOf(value: unknown): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    if (Number.isInteger(value)) return 'integer';
    return typeof value;
}

function matchesType(value: unknown, types: string[]): boolean {
    const actual = typeOf(value);
    return types.some((t) => t === actual || (t === 'number' && actual === 'integer'));
}

/**
 * Bring a row in line with the declared schema.
 *
 * Empty collections replace nulls where the schema expects a list or an
 * object, and nulls are dropped where the schema expects a value it cannot be
 * defaulted to — no value is ever invented.
 */
export function conformRecordToSchema(record: Record<string, unknown>): ConformanceResult {
    const fields = loadSchemaFields();
    if (!fields?.properties) return { record, problems: [] };

    const problems: string[] = [];
    const out: Record<string, unknown> = { ...record };

    for (const [key, spec] of Object.entries(fields.properties)) {
        if (!(key in out)) continue;
        const types = spec.type === undefined ? [] : Array.isArray(spec.type) ? spec.type : [spec.type];
        const value = out[key];

        if (value === undefined) {
            delete out[key];
            continue;
        }

        if (value === null && types.length && !types.includes('null')) {
            if (types.includes('array')) {
                out[key] = [];
                continue;
            }
            if (types.includes('object')) {
                out[key] = {};
                continue;
            }
            if (types.includes('boolean')) {
                out[key] = false;
                continue;
            }
            // Nothing sensible to default to (string/number) — the field is
            // dropped rather than filled with a made-up value.
            delete out[key];
            problems.push(`"${key}" was null but must be ${types.join(' | ')}`);
            continue;
        }

        if (types.length && !matchesType(value, types)) {
            problems.push(`"${key}" must be ${types.join(' | ')} but is ${typeOf(value)}`);
        } else if (spec.enum && !spec.enum.includes(value)) {
            problems.push(`"${key}" must be one of ${spec.enum.map((v) => JSON.stringify(v)).join(', ')}`);
        } else if (Array.isArray(value) && spec.items?.type) {
            const itemTypes = Array.isArray(spec.items.type) ? spec.items.type : [spec.items.type];
            const bad = value.find((entry) => !matchesType(entry, itemTypes));
            if (bad !== undefined) {
                problems.push(`"${key}" items must be ${itemTypes.join(' | ')}`);
            }
        } else if (spec.properties && value !== null && typeof value === 'object' && !Array.isArray(value)) {
            const nested = value as Record<string, unknown>;
            for (const [sub, subSpec] of Object.entries(spec.properties)) {
                if (!(sub in nested) || subSpec.type === undefined) continue;
                const subTypes = Array.isArray(subSpec.type) ? subSpec.type : [subSpec.type];
                if (!matchesType(nested[sub], subTypes)) {
                    problems.push(`"${key}.${sub}" must be ${subTypes.join(' | ')} but is ${typeOf(nested[sub])}`);
                }
            }
        }
    }

    for (const key of fields.required ?? []) {
        if (out[key] === undefined) problems.push(`"${key}" is required on every row`);
    }

    if (problems.length) reportOnce(problems);
    return { record: out, problems };
}

/** Report an unadjustable mismatch once per run — never on every row. */
function reportOnce(problems: string[]): void {
    if (warned) return;
    warned = true;
    try {
        log.warning(`Row shape does not match the dataset schema: ${[...new Set(problems)].join('; ')}`);
    } catch {
        /* logging must never break a run */
    }
}

/** Reset the once-per-run warning (used by tests). */
export function resetSchemaWarning(): void {
    warned = false;
}
