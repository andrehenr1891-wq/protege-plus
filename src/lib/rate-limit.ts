import { isDatabaseConfigured, withSystemContext } from './db';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
}

const memoryBuckets = new Map<string, { hits: number; resetAt: number }>();

/**
 * Rate limiter com persistência distribuída em PostgreSQL (rate_limit_buckets)
 * compatível com Vercel Functions serverless, e fallback seguro em memória.
 */
export async function checkRateLimit(params: {
  key: string;
  limit: number;
  windowSeconds: number;
}): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = params.windowSeconds * 1000;

  if (!isDatabaseConfigured()) {
    const existing = memoryBuckets.get(params.key);
    if (!existing || existing.resetAt <= now) {
      const resetAt = now + windowMs;
      memoryBuckets.set(params.key, { hits: 1, resetAt });
      return { allowed: true, remaining: Math.max(0, params.limit - 1), resetAt: new Date(resetAt) };
    }
    existing.hits += 1;
    return {
      allowed: existing.hits <= params.limit,
      remaining: Math.max(0, params.limit - existing.hits),
      resetAt: new Date(existing.resetAt),
    };
  }

  try {
    return await withSystemContext(async (client) => {
      const { rows } = await client.query<{ hits: number; window_reset_at: Date }>(
        `INSERT INTO public.rate_limit_buckets (bucket_key, hits, window_reset_at)
         VALUES ($1, 1, NOW() + ($2 || ' seconds')::interval)
         ON CONFLICT (bucket_key) DO UPDATE SET
           hits = CASE
             WHEN public.rate_limit_buckets.window_reset_at <= NOW() THEN 1
             ELSE public.rate_limit_buckets.hits + 1
           END,
           window_reset_at = CASE
             WHEN public.rate_limit_buckets.window_reset_at <= NOW() THEN NOW() + ($2 || ' seconds')::interval
             ELSE public.rate_limit_buckets.window_reset_at
           END
         RETURNING hits, window_reset_at`,
        [params.key, params.windowSeconds]
      );
      const row = rows[0];
      return {
        allowed: row.hits <= params.limit,
        remaining: Math.max(0, params.limit - row.hits),
        resetAt: new Date(row.window_reset_at),
      };
    });
  } catch {
    // Nunca derrubar requisição legítima caso a tabela ainda esteja sendo migrada
    return { allowed: true, remaining: params.limit, resetAt: new Date(now + windowMs) };
  }
}
