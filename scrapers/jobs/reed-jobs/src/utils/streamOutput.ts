import type { JobRecord } from '../types.js';

export function prepareRecordForStream(record: JobRecord, includeRaw: boolean): JobRecord {
    if (includeRaw) return record;

    const { raw: _raw, ...rest } = record;
    return rest;
}