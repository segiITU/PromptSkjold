import type { DetectionOptions } from '../shared/message-types';

/**
 * Results of recent checks, so the same text (a file attached again, a pasted text that is then sent unchanged)
 * is not read a second time. Memory only: it lives in the offscreen document, is never written to storage and is
 * gone when the document closes after a quiet spell. The key is a SHA-256 of the text plus the detection settings,
 * so changing a setting or the model reads the text again.
 */

/** Texts shorter than this are cheap to check again and are not kept. */
export const MIN_CACHED_CHARS = 2_000;
const MAX_ENTRIES = 24;
/** Bound on the text the cached results stand for (characters); the results themselves are far smaller. */
const MAX_TOTAL_CHARS = 4_000_000;

interface Entry<T> {
  value: T;
  chars: number;
}

export class DetectionCache<T> {
  private entries = new Map<string, Entry<T>>();
  private totalChars = 0;

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    // Most recently used last.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, chars: number): void {
    const existing = this.entries.get(key);
    if (existing) {
      this.totalChars -= existing.chars;
      this.entries.delete(key);
    }
    this.entries.set(key, { value, chars });
    this.totalChars += chars;
    for (const [oldKey, old] of this.entries) {
      if (this.entries.size <= MAX_ENTRIES && this.totalChars <= MAX_TOTAL_CHARS) break;
      this.entries.delete(oldKey);
      this.totalChars -= old.chars;
    }
  }

  clear(): void {
    this.entries.clear();
    this.totalChars = 0;
  }

  get size(): number {
    return this.entries.size;
  }
}

/** The cache key, or null when the text is too short to be worth keeping or no digest is available. */
export async function detectionCacheKey(
  text: string,
  config: DetectionOptions | undefined,
  budgetMs?: number,
): Promise<string | null> {
  if (text.length < MIN_CACHED_CHARS) return null;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex}|${budgetMs ?? 'default'}|${JSON.stringify(config ?? {})}`;
}
