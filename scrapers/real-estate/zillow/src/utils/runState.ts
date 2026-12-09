/**
 * Run state tracker for managing max items and deduplication.
 */

export class RunState {
  private pushed = 0;
  private readonly seen = new Set<string>();

  constructor(private readonly maxItems: number) {}

  /**
   * Check if we can continue scraping.
   */
  canContinue(): boolean {
    return this.pushed < this.maxItems;
  }

  /**
   * Claim a slot for a new item. Returns 'ok' if we can add,
   * 'stop' if we've hit the limit, or 'dupe' if already seen.
   */
  claimSlot(dedupeKey?: string): 'ok' | 'stop' | 'dupe' {
    if (this.pushed >= this.maxItems) return 'stop';

    if (dedupeKey) {
      if (this.seen.has(dedupeKey)) return 'dupe';
      this.seen.add(dedupeKey);
    }

    this.pushed += 1;
    return 'ok';
  }

  /**
   * Get the total number of items pushed.
   */
  getTotalPushed(): number {
    return this.pushed;
  }

  /**
   * Get the number of unique items seen.
   */
  getTotalSeen(): number {
    return this.seen.size;
  }
}