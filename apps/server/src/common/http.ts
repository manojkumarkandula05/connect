import { BadRequestException, HttpException, HttpStatus, type PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';
import type { EphemeralStore } from './kv';

export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private schema: ZodType<T>) {}
  transform(value: unknown): T {
    const r = this.schema.safeParse(value);
    if (!r.success) {
      throw new BadRequestException({
        error: 'validation_failed',
        message: 'Some fields are invalid',
        issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return r.data;
  }
}

export class ApiError extends HttpException {
  constructor(status: number, error: string, message: string, extra: Record<string, unknown> = {}) {
    super({ error, message, ...extra }, status);
  }
}

export async function rateLimit(store: EphemeralStore, key: string, limit: number, windowSec: number, message = 'Too many attempts. Try again later.') {
  const { count, ttl } = await store.incr(key, windowSec);
  if (count > limit) {
    throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limited', message, { retryAfterSec: ttl });
  }
}
