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

/**
 * Normaliza a connection string para evitar o aviso de depreciação do pg-connection-string
 * ("sslmode=require is treated as verify-full") quando configuramos `ssl` explicitamente.
 */
function normalizeConnectionString(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.searchParams.has('sslmode') && url.searchParams.get('sslmode') !== 'disable') {
      url.searchParams.delete('sslmode');
      url.searchParams.delete('channel_binding');
    }
    return url.toString();
  } catch {
    return raw;
  }
}

export const DATABASE_NOT_CONFIGURED_MESSAGE =
  'Banco de dados PostgreSQL ainda não vinculado neste ambiente Vercel. Conecte Neon Postgres ou Supabase em Vercel Dashboard → Storage e faça Redeploy para ativar esta função.';

export function databaseUnavailablePayload() {
  return {
    error: DATABASE_NOT_CONFIGURED_MESSAGE,
    code: 'DATABASE_NOT_CONFIGURED' as const,
  };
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
    const rawConn = resolveConnectionString();
    if (!rawConn) {
      throw new Error(DATABASE_NOT_CONFIGURED_MESSAGE);
    }
    const useSsl = shouldUseSsl(rawConn);
    const connectionString = useSsl ? normalizeConnectionString(rawConn) : rawConn;
    _pool = new Pool({
      connectionString,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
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
 * consumido pelas políticas de PostgreSQL Row-Level Security (FORCE ROW LEVEL SECURITY)
 * com isolamento por organização, parceiro, vendedor e cliente.
 */
export async function withRlsContext<T>(
  ctx: RlsSessionContext,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Em bancos gerenciados (ex.: Neon neondb_owner com BYPASSRLS), rebaixamos a transação para
    // a role NOBYPASSRLS protege_app para que o PostgreSQL aplique FORCE ROW LEVEL SECURITY de fato.
    if (ctx.role !== 'system') {
      await client.query('SAVEPOINT protege_rls_role');
      try {
        await client.query('SET LOCAL ROLE protege_app');
        await client.query('RELEASE SAVEPOINT protege_rls_role');
      } catch {
        await client.query('ROLLBACK TO SAVEPOINT protege_rls_role');
      }
    }
    await client.query(
      `SELECT
        set_config('app.role', $1, true),
        set_config('app.user_id', $2, true),
        set_config('app.partner_id', $3, true),
        set_config('app.customer_id', $4, true),
        set_config('app.seller_id', $5, true),
        set_config('app.organization_id', $6, true)`,
      [
        ctx.role || 'anonymous',
        ctx.userId || '',
        ctx.partnerId || '',
        ctx.customerId || '',
        ctx.sellerId || '',
        ctx.organizationId || '',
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
