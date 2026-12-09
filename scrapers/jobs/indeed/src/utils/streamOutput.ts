import type { JobRecord } from '../types.js';

/**
 * Prepare a single record for immediate dataset write.
 * Drops bulky transient fields so long runs stay within memory limits.
 */
export function prepareRecordForStream(record: JobRecord, includeRaw: boolean): JobRecord {
    if (includeRaw) return record;

    const { raw: _raw, ...rest } = record;
    return rest;
}