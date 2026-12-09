interface CacheEntry<T> {
  data: T;
  cachedAt: number;
  expiresAt: number;
}

export interface CacheResult<T> {
  data: T;
  isHit: boolean;
  cachedAt: number;
}

/**
 * In-memory TTL query cache with in-flight deduplication (single-flight lock).
 */
export class QueryCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  async getOrCompute<T>(
    key: string,
    ttlSeconds: number,
    compute: () => Promise<T>
  ): Promise<CacheResult<T>> {
    const now = Date.now();
    const existing = this.store.get(key) as CacheEntry<T> | undefined;
    if (existing && existing.expiresAt > now) {
      return { data: existing.data, isHit: true, cachedAt: existing.cachedAt };
    }

    const pending = this.inFlight.get(key) as Promise<T> | undefined;
    if (pending) {
      const data = await pending;
      return { data, isHit: true, cachedAt: Date.now() };
    }

    const promise = compute();
    this.inFlight.set(key, promise);

    try {
      const data = await promise;
      const cachedAt = Date.now();
      if (ttlSeconds > 0) {
        this.store.set(key, {
          data,
          cachedAt,
          expiresAt: cachedAt + ttlSeconds * 1000,
        });
      }
      return { data, isHit: false, cachedAt };
    } finally {
      this.inFlight.delete(key);
    }
  }

  clear(): void {
    this.store.clear();
  }
}
