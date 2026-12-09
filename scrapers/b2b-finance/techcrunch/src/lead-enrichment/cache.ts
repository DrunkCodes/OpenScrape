/**
 * cache.ts — in-memory LRU (default) plus optional disk cache under .cache/.
 *
 * Keyed by input fingerprint. TTL defaults to 7 days (matching the spec's
 * website/email TTL); SERP candidate lists intentionally are NOT cached at this
 * level to avoid stale candidates — only final results.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { EnrichmentResult } from './types.js';

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

interface CacheEntry {
  result: EnrichmentResult;
  expiresAt: number;
}

export interface CacheConfig {
  /** Directory for disk cache, or null for memory-only. */
  dir?: string | null;
  ttlMs?: number;
  maxEntries?: number;
}

export class ResultCache {
  private memory = new Map<string, CacheEntry>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly dir: string | null;

  constructor(cfg: CacheConfig = {}) {
    this.ttlMs = cfg.ttlMs ?? DEFAULT_TTL_MS;
    this.maxEntries = cfg.maxEntries ?? 500;
    this.dir = cfg.dir ?? null;
  }

  get(key: string): EnrichmentResult | null {
    const mem = this.memory.get(key);
    if (mem) {
      if (mem.expiresAt > Date.now()) return mem.result;
      this.memory.delete(key);
    }
    if (this.dir) {
      const file = join(this.dir, `${key}.json`);
      if (existsSync(file)) {
        try {
          const data = JSON.parse(readFileSync(file, 'utf8')) as CacheEntry;
          const entry = data as CacheEntry;
          if (entry?.expiresAt && entry.expiresAt > Date.now() && entry.result) {
            this.memory.set(key, entry);
            return entry.result;
          }
        } catch {
          /* corrupted entry — ignore */
        }
      }
    }
    return null;
  }

  set(key: string, result: EnrichmentResult): void {
    const entry: CacheEntry = { result, expiresAt: Date.now() + this.ttlMs };
    this.memory.set(key, entry);
    if (this.memory.size > this.maxEntries) {
      const oldest = this.memory.keys().next().value;
      if (oldest !== undefined) this.memory.delete(oldest);
    }
    if (this.dir) {
      try {
        if (!existsSync(this.dir)) mkdir(this.dir, { recursive: true });
        void writeFile(join(this.dir, `${key}.json`), JSON.stringify(entry), 'utf8');
      } catch {
        /* disk cache is best-effort */
      }
    }
  }

  clear(): void {
    this.memory.clear();
  }
}
