import type { DatasetRecord } from '../types.js';

export function prepareRecordForStream(record: DatasetRecord, includeRaw: boolean): DatasetRecord {
    if (includeRaw) return record;
    const { raw: _raw, ...rest } = record;
    return rest;
}