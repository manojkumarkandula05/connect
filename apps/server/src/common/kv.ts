import type { Redis } from 'ioredis';

/**
 * Ephemeral state (rate-limit counters, presence). Redis in production so all
 * server instances share it; in-memory for single-instance dev and tests.
 */
export interface EphemeralStore {
  /** Increments a counter with a TTL window; returns the new count and seconds until reset. */
  incr(key: string, windowSec: number): Promise<{ count: number; ttl: number }>;
  setAdd(key: string, member: string): Promise<number>;
  setRemove(key: string, member: string): Promise<number>;
  setSize(key: string): Promise<number>;
  close(): Promise<void>;
}

export const EPHEMERAL = Symbol('EPHEMERAL');

export class MemoryStore implements EphemeralStore {
  private counters = new Map<string, { count: number; resetAt: number }>();
  private sets = new Map<string, Set<string>>();

  async incr(key: string, windowSec: number) {
    const now = Date.now();
    let c = this.counters.get(key);
    if (!c || c.resetAt <= now) {
      c = { count: 0, resetAt: now + windowSec * 1000 };
      this.counters.set(key, c);
    }
    c.count++;
    return { count: c.count, ttl: Math.ceil((c.resetAt - now) / 1000) };
  }
  async setAdd(key: string, m: string) {
    const s = this.sets.get(key) ?? new Set();
    s.add(m);
    this.sets.set(key, s);
    return s.size;
  }
  async setRemove(key: string, m: string) {
    const s = this.sets.get(key);
    s?.delete(m);
    return s?.size ?? 0;
  }
  async setSize(key: string) {
    return this.sets.get(key)?.size ?? 0;
  }
  async close() {}
}

export class RedisStore implements EphemeralStore {
  constructor(private redis: Redis) {}
  async incr(key: string, windowSec: number) {
    const k = `rl:${key}`;
    const [[, count], [, ttl]] = (await this.redis.multi().incr(k).ttl(k).exec()) as [[null, number], [null, number]];
    if (ttl < 0) await this.redis.expire(k, windowSec);
    return { count, ttl: ttl < 0 ? windowSec : ttl };
  }
  async setAdd(key: string, m: string) {
    await this.redis.sadd(key, m);
    return this.redis.scard(key);
  }
  async setRemove(key: string, m: string) {
    await this.redis.srem(key, m);
    return this.redis.scard(key);
  }
  async setSize(key: string) {
    return this.redis.scard(key);
  }
  async close() {
    await this.redis.quit();
  }
}
