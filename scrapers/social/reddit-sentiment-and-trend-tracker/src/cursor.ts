import { isNewerFullname } from './utils/fields.js';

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

    floor(key: string): string {
        const stored = this.map[key] ?? this.pending[key] ?? '';
        if (!this.sinceId) return stored;
        if (!stored) return this.sinceId;
        return isNewerFullname(stored, this.sinceId) ? stored : this.sinceId;
    }

    isNew(key: string, fullname: string): boolean {
        return isNewerFullname(fullname, this.floor(key));
    }

    observe(key: string, fullname: string): void {
        if (!fullname) return;
        const current = this.pending[key] ?? this.map[key] ?? '';
        if (!current || isNewerFullname(fullname, current)) {
            this.pending[key] = fullname;
        }
    }

    async flush(): Promise<void> {
        if (!Object.keys(this.pending).length) return;
        this.map = { ...this.map, ...this.pending };
        await this.backend.save(this.map);
    }
}

export function cursorSourceKey(term: string, subreddit: string, mode: string): string {
    return `${term}|${subreddit || 'all'}|${mode}`;
}
