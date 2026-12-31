import { execSync } from 'node:child_process';
import { Pool } from 'pg';

async function bootstrapDatabaseIfNeeded() {
  const dbUrl =
    process.env.DATABASE_ADMIN_URL ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL;

  if (!dbUrl) {
    console.log('[vercel-build] Sem DATABASE_URL/POSTGRES_URL configurada ainda — pulando auto-migration.');
    return;
  }

  console.log('[vercel-build] Banco PostgreSQL detectado. Aplicando migrations idempotentes...');
  execSync('npx tsx db/migrate.ts', { stdio: 'inherit' });

  const isRemote = !/localhost|127\.0\.0\.1/i.test(dbUrl) && !/sslmode=disable/i.test(dbUrl);
  const pool = new Pool({
    connectionString: dbUrl,
    ssl: isRemote ? { rejectUnauthorized: false } : undefined,
  });

  try {
    const { rows } = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM public.product_categories`
    );
    if (Number(rows[0]?.count ?? 0) === 0) {
      console.log('[vercel-build] Base vazia detectada — executando seed inicial (catálogo, blog e ambiente demo isolado)...');
      execSync('npx tsx db/seed.ts', { stdio: 'inherit' });
    } else {
      console.log(`[vercel-build] Base já inicializada (${rows[0].count} categorias ativas).`);
    }
  } finally {
    await pool.end();
  }
}

async function main() {
  try {
    await bootstrapDatabaseIfNeeded();
  } catch (err) {
    console.error('[vercel-build] Aviso ao inicializar banco no build:', err instanceof Error ? err.message : err);
  }
  execSync('npx next build', { stdio: 'inherit' });
}

main();
