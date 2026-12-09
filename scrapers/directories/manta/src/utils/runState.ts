/** Run cap + dedupe tracker (ported from the shared actor skeleton). */
export class RunState {
    private pushed = 0;
    private readonly seen = new Set<string>();
    private readonly maxItems: number;
    /** User-facing notes surfaced in the run summary (never an internal detail). */
    private readonly notes: string[] = [];

    constructor(maxItems: number) {
        this.maxItems = maxItems;
    }

    canContinue(): boolean {
        return this.pushed < this.maxItems;
    }

    /** Rows still allowed by the run cap. */
    remaining(): number {
        return Math.max(0, this.maxItems - this.pushed);
    }

    addNote(message: string): void {
        if (message && !this.notes.includes(message)) this.notes.push(message);
    }

    getNotes(): string[] {
        return [...this.notes];
    }

    claimSlot(dedupeKey?: string): 'push' | 'dup' | 'stop' {
        if (this.pushed >= this.maxItems) return 'stop';
        if (dedupeKey) {
            if (this.seen.has(dedupeKey)) return 'dup';
            this.seen.add(dedupeKey);
        }
        this.pushed += 1;
        return 'push';
    }

    getTotalPushed(): number {
        return this.pushed;
    }
}
