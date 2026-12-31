import { NextResponse } from 'next/server';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        status: 'awaiting_database',
        service: 'PROTEGE+ Marketplace API',
        database: 'not_configured',
        nextStep:
          'Conecte o banco Neon Postgres ou Supabase em Vercel Dashboard -> protege-plus -> Storage e execute Redeploy para aplicar automaticamente as 41 tabelas, RLS e seed.',
      },
      { status: 200 }
    );
  }

  try {
    const dbStatus = await withPublicContext(async (client) => {
      const { rows } = await client.query<{ now: string; categories: string }>(
        `SELECT NOW()::text AS now, (SELECT COUNT(*)::text FROM public.product_categories) AS categories`
      );
      return rows[0];
    });
    return NextResponse.json({
      status: 'ok',
      service: 'PROTEGE+ Marketplace API',
      database: 'connected',
      categoriesActive: Number(dbStatus.categories),
      timestamp: dbStatus.now,
    });
  } catch (err) {
    console.error('[api/health]', err);
    return NextResponse.json({ status: 'degraded', database: 'error' }, { status: 503 });
  }
}
