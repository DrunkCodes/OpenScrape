/**
 * Per-source incremental cursor. Tracks the newest tweet id seen per source key so
 * scheduled re-runs only emit tweets created after the previous run. Combines the
 * persisted cursor with an optional user-supplied sinceId floor.
 */

import { compareSnowflake, isNewerSnowflake } from './utils/snowflake.js';

export type CursorMap = Record<string, string>;

export interface CursorBackend {
    load: () => Promise<CursorMap | null>;
    save: (map: CursorMap) => Promise<void>;
}

export class CursorStore {
    private map: CursorMap = {};
    private readonly pending: CursorMap = {};

    constructor(
        private readonly backend: CursorBackend,
        private readonly sinceId: string,
    ) {}

    async init(): Promise<void> {
        this.map = (await this.backend.load()) ?? {};
    }

    /** Number of per-source cursor keys loaded from the key-value store. */
    get loadedSourceCount(): number {
        return Object.keys(this.map).length;
    }

    /** The effective floor for a source: whichever of the stored cursor / global sinceId is newer. */
    floor(key: string): string {
        const stored = this.map[key] ?? '';
        if (!this.sinceId) return stored;
        if (!stored) return this.sinceId;
        return compareSnowflake(stored, this.sinceId) > 0 ? stored : this.sinceId;
    }

    /** True when a previous run (or sinceId) established an incremental floor for this source. */
    hasFloor(key: string): boolean {
        return this.floor(key).length > 0;
    }

    /** True when the candidate id is newer than the source's floor. */
    isNew(key: string, tweetId: string): boolean {
        return isNewerSnowflake(tweetId, this.floor(key));
    }

    /** Records the newest id observed for a source (persisted on flush). */
    observe(key: string, tweetId: string): void {
        if (!tweetId) return;
        const current = this.pending[key] ?? this.map[key] ?? '';
        if (!current || isNewerSnowflake(tweetId, current)) this.pending[key] = tweetId;
    }

    async flush(): Promise<void> {
        if (!Object.keys(this.pending).length) return;
        this.map = { ...this.map, ...this.pending };
        await this.backend.save(this.map);
    }
}
