import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withPublicContext, withRlsContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, hasPermission, recordAuditLog, toRlsContext } from '@/lib/auth';

const createFaqSchema = z.object({
  category: z.string().min(2).max(60).default('geral'),
  question: z.string().min(5, 'Informe a pergunta'),
  answer: z.string().min(10, 'Informe a resposta'),
  sortOrder: z.coerce.number().int().min(0).default(10),
  isPublished: z.boolean().default(true),
});

const updateFaqSchema = z.object({
  id: z.string().uuid(),
  category: z.string().min(2).max(60).optional(),
  question: z.string().min(5).optional(),
  answer: z.string().min(10).optional(),
  sortOrder: z.coerce.number().int().min(0).optional(),
  isPublished: z.boolean().optional(),
});

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ ...databaseUnavailablePayload(), items: [] }, { status: 503 });
  }
  const { searchParams } = new URL(request.url);
  const includeAll = searchParams.get('all') === '1';
  const session = includeAll ? await getCurrentSession() : null;
  const canSeeDrafts = includeAll && hasPermission(session, 'content.manage');

  try {
    const items = await withPublicContext(async (client) => {
      const { rows } = await client.query(
        `SELECT id, category, question, answer, sort_order, is_published, updated_at
         FROM public.faq_items
         ${canSeeDrafts ? '' : 'WHERE is_published = TRUE'}
         ORDER BY sort_order ASC, created_at ASC`
      );
      return rows;
    });
    return NextResponse.json({ items });
  } catch (err) {
    console.error('[api/faq GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar FAQ.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'content.manage')) {
    return NextResponse.json({ error: 'Sem permissão para gerenciar FAQ.' }, { status: 403 });
  }

  try {
    const parsed = createFaqSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const created = await withRlsContext(toRlsContext(session), async (client) => {
      const ins = await client.query<{ id: string }>(
        `INSERT INTO public.faq_items (organization_id, category, question, answer, sort_order, is_published, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [session.organizationId, d.category, d.question, d.answer, d.sortOrder, d.isPublished, session.userId]
      );
      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        action: 'faq.created',
        entityType: 'faq_item',
        entityId: ins.rows[0].id,
        newState: { category: d.category, question: d.question },
        ipAddress: meta.ipAddress,
      });
      return ins.rows[0];
    });
    return NextResponse.json({ ok: true, id: created.id }, { status: 201 });
  } catch (err) {
    console.error('[api/faq POST]', err);
    return NextResponse.json({ error: 'Erro ao criar item de FAQ.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'content.manage')) {
    return NextResponse.json({ error: 'Sem permissão para editar FAQ.' }, { status: 403 });
  }

  try {
    const parsed = updateFaqSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    await withRlsContext(toRlsContext(session), async (client) => {
      await client.query(
        `UPDATE public.faq_items
         SET category = COALESCE($2, category),
             question = COALESCE($3, question),
             answer = COALESCE($4, answer),
             sort_order = COALESCE($5, sort_order),
             is_published = COALESCE($6, is_published)
         WHERE id = $1`,
        [d.id, d.category ?? null, d.question ?? null, d.answer ?? null, d.sortOrder ?? null, d.isPublished ?? null]
      );
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[api/faq PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar FAQ.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'content.manage')) {
    return NextResponse.json({ error: 'Sem permissão para excluir FAQ.' }, { status: 403 });
  }
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Informe o ID do FAQ.' }, { status: 400 });

  await withRlsContext(toRlsContext(session), async (client) => {
    await client.query(`DELETE FROM public.faq_items WHERE id = $1`, [id]);
  });
  return NextResponse.json({ ok: true });
}
