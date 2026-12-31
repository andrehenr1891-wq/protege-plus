import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

async function main() {
  loadEnvLocal();
  const adminUrl =
    process.env.DATABASE_ADMIN_URL ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL;
  if (!adminUrl) {
    throw new Error('DATABASE_ADMIN_URL ou DATABASE_URL/POSTGRES_URL não configurada.');
  }

  const isRemote = !/localhost|127\.0\.0\.1/i.test(adminUrl) && !/sslmode=disable/i.test(adminUrl);
  const pool = new Pool({
    connectionString: adminUrl,
    ssl: isRemote ? { rejectUnauthorized: false } : undefined,
  });
  const client = await pool.connect();

  try {
    const migrationsDir = path.resolve(process.cwd(), 'db/migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const fullPath = path.join(migrationsDir, file);
      const sql = fs.readFileSync(fullPath, 'utf8');
      console.log(`[migrate] Aplicando ${file}...`);
      await client.query(sql);
      console.log(`[migrate] OK: ${file}`);
    }

    const { rows } = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
    );
    console.log(`[migrate] Total de tabelas no schema public: ${rows[0].count}`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[migrate] Erro fatal:', err);
  process.exit(1);
});
