import { Actor } from 'apify';
import { compareFullnames } from './fields.js';

const STORE_NAME = 'keyword-monitor-state';

export type StreamKind = 'posts' | 'comments';

function cursorKey(subreddit: string, stream: StreamKind): string {
    return `cursor:${subreddit.toLowerCase()}:${stream}`;
}

export function mergeCursors(manualSinceId: string, storedCursor: string): string {
    if (!manualSinceId) return storedCursor;
    if (!storedCursor) return manualSinceId;
    return compareFullnames(manualSinceId, storedCursor) > 0 ? manualSinceId : storedCursor;
}

export class CursorStore {
    private readonly cache = new Map<string, string>();
    private store: Awaited<ReturnType<typeof Actor.openKeyValueStore>> | null = null;

    async init(): Promise<void> {
        this.store = await Actor.openKeyValueStore(STORE_NAME);
    }

    async getCursor(subreddit: string, stream: StreamKind): Promise<string> {
        const key = cursorKey(subreddit, stream);
        if (this.cache.has(key)) return this.cache.get(key)!;

        const stored = (await this.store?.getValue(key)) as string | null;
        const cursor = stored ?? '';
        this.cache.set(key, cursor);
        return cursor;
    }

    async updateCursor(subreddit: string, stream: StreamKind, fullname: string): Promise<void> {
        if (!fullname) return;

        const key = cursorKey(subreddit, stream);
        const existing = await this.getCursor(subreddit, stream);
        if (existing && compareFullnames(fullname, existing) <= 0) return;

        this.cache.set(key, fullname);
        await this.store?.setValue(key, fullname);
    }
}

/** No-op store for one-off runs — skips persisted incremental state. */
export class NullCursorStore extends CursorStore {
    override async init(): Promise<void> {}

    override async getCursor(): Promise<string> {
        return '';
    }

    override async updateCursor(): Promise<void> {}
}
