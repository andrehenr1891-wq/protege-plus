import { Pool, type PoolClient } from 'pg';
import { attachDatabasePool } from '@vercel/functions';

export interface RlsSessionContext {
  role: string;
  userId?: string | null;
  partnerId?: string | null;
  customerId?: string | null;
  sellerId?: string | null;
  organizationId?: string | null;
}

let _pool: Pool | null = null;

function resolveConnectionString(): string | undefined {
  return (
    process.env.DATABASE_URL_POOLED ??
    process.env.DATABASE_URL ??
    process.env.POSTGRES_URL ??
    process.env.POSTGRES_PRISMA_URL
  );
}

export function isDatabaseConfigured(): boolean {
  return Boolean(resolveConnectionString());
}

function shouldUseSsl(connectionString: string): boolean {
  if (/sslmode=disable/i.test(connectionString)) return false;
  if (/localhost|127\.0\.0\.1/i.test(connectionString)) return false;
  return true;
}

export function getPool(): Pool {
  if (!_pool) {
    const connectionString = resolveConnectionString();
    if (!connectionString) {
      throw new Error(
        'DATABASE_URL / POSTGRES_URL não configurada. Conecte Neon ou Supabase no projeto Vercel.'
      );
    }
    _pool = new Pool({
      connectionString,
      ssl: shouldUseSsl(connectionString) ? { rejectUnauthorized: false } : undefined,
      max: 15,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    attachDatabasePool(_pool);
  }
  return _pool;
}

/**
 * Executa consultas dentro de uma transação com contexto transacional (SET LOCAL)
 * consumido pelas políticas de PostgreSQL Row-Level Security (FORCE ROW LEVEL SECURITY).
 */
export async function withRlsContext<T>(
  ctx: RlsSessionContext,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT
        set_config('app.role', $1, true),
        set_config('app.user_id', $2, true),
        set_config('app.partner_id', $3, true),
        set_config('app.customer_id', $4, true),
        set_config('app.seller_id', $5, true)`,
      [
        ctx.role || 'anonymous',
        ctx.userId || '',
        ctx.partnerId || '',
        ctx.customerId || '',
        ctx.sellerId || '',
      ]
    );
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function withSystemContext<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  return withRlsContext({ role: 'system' }, fn);
}

export async function withPublicContext<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  return withRlsContext({ role: 'anonymous' }, fn);
}
