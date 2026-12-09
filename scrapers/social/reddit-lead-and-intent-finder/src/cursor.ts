import { isNewerFullname } from './utils/fields.js';

export type CursorMap = Record<string, string>;

export interface CursorBackend {
    load: () => Promise<CursorMap | null>;
    save: (map: CursorMap) => Promise<void>;
}

/**
 * Tracks the newest Reddit fullname seen per source key so scheduled re-runs
 * only emit leads created after the previous run. Combines a persisted cursor
 * with an optional user-supplied sinceId floor.
 */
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

    /** The effective floor for a source: whichever of the stored cursor / global sinceId is newer. */
    floor(key: string): string {
        const stored = this.map[key] ?? '';
        if (!this.sinceId) return stored;
        if (!stored) return this.sinceId;
        return isNewerFullname(stored, this.sinceId) ? stored : this.sinceId;
    }

    /** True when the candidate fullname is newer than the source's floor. */
    isNew(key: string, fullname: string): boolean {
        return isNewerFullname(fullname, this.floor(key));
    }

    /** Records the newest fullname observed for a source (persisted on flush). */
    observe(key: string, fullname: string): void {
        if (!fullname) return;
        const current = this.pending[key] ?? this.map[key] ?? '';
        if (!current || isNewerFullname(fullname, current)) this.pending[key] = fullname;
    }

    async flush(): Promise<void> {
        if (!Object.keys(this.pending).length) return;
        this.map = { ...this.map, ...this.pending };
        await this.backend.save(this.map);
    }
}
