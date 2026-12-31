import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  isPartnerRole,
  isStaffRole,
  recordAuditLog,
  toRlsContext,
} from '@/lib/auth';

const VALID_STAGES = [
  'novo_lead',
  'primeiro_contato',
  'qualificacao',
  'cotacao_solicitada',
  'proposta_recebida',
  'proposta_apresentada',
  'negociacao',
  'aguardando_contratacao',
  'venda_efetivada',
  'perdido',
  'pos_venda',
] as const;

const createLeadSchema = z.object({
  categorySlug: z.string().min(2),
  fullName: z.string().min(3),
  email: z.string().email().transform((v) => v.toLowerCase().trim()),
  phone: z.string().min(8).optional().nullable(),
  cpfCnpj: z.string().optional().nullable(),
  customerId: z.string().uuid().optional().nullable(),
  partnerId: z.string().uuid().optional().nullable(),
  assignedSellerId: z.string().uuid().optional().nullable(),
  estimatedValueReais: z.coerce.number().min(0).default(0),
  priority: z.enum(['baixa', 'media', 'alta', 'urgente']).default('media'),
  sourceChannel: z.string().max(60).default('crm_manual'),
  notes: z.string().max(2000).optional().nullable(),
});

const updateLeadSchema = z.object({
  leadId: z.string().uuid(),
  stage: z.enum(VALID_STAGES).optional(),
  reactivate: z.boolean().optional(),
  completeActivityId: z.string().uuid().optional(),
  assignedSellerId: z.string().uuid().optional().nullable(),
  priority: z.enum(['baixa', 'media', 'alta', 'urgente']).optional(),
  lossReason: z.string().max(300).optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
  nextFollowUpAt: z.string().optional().nullable(),
  activity: z
    .object({
      activityType: z.enum(['note', 'call', 'whatsapp', 'email', 'meeting', 'task', 'reminder']),
      title: z.string().min(2).max(160),
      description: z.string().max(1000).optional(),
      dueAt: z.string().optional().nullable(),
    })
    .optional(),
});

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (session.role === 'customer') {
    return NextResponse.json({ error: 'Acesso restrito ao CRM comercial.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const stage = searchParams.get('stage');
  const sellerId = searchParams.get('sellerId');
  const partnerId = searchParams.get('partnerId');
  const demo = searchParams.get('demo');

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const conds: string[] = [];
      const params: unknown[] = [];
      if (isPartnerRole(session.role)) {
        params.push(session.partnerId);
        conds.push(`l.partner_id = $${params.length}`);
      } else if (session.role === 'seller') {
        params.push(session.sellerId);
        conds.push(`l.assigned_seller_id = $${params.length}`);
      }
      if (stage) {
        params.push(stage);
        conds.push(`l.stage = $${params.length}`);
      }
      if (sellerId) {
        params.push(sellerId);
        conds.push(`l.assigned_seller_id = $${params.length}`);
      }
      if (partnerId && !isPartnerRole(session.role)) {
        params.push(partnerId);
        conds.push(`l.partner_id = $${params.length}`);
      }
      if (demo === 'real') conds.push('l.is_demo = FALSE');
      else if (demo === 'demo') conds.push('l.is_demo = TRUE');

      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const leadsRes = await client.query(
        `SELECT
          l.id, l.full_name, l.email, l.phone, l.cpf_cnpj, l.stage, l.priority,
          l.estimated_value_cents, l.source_channel, l.loss_reason, l.next_follow_up_at,
          l.notes, l.is_demo, l.created_at, l.updated_at,
          l.product_category_id, l.product_id, l.partner_id, l.assigned_seller_id, l.campaign_id,
          pc.name AS category_name, pc.slug AS category_slug, pc.segment, pc.requires_susep_broker,
          pr.name AS product_name,
          pt.name AS partner_name,
          s.display_name AS seller_name, s.susep_verified AS seller_susep_verified,
          c.name AS campaign_name
         FROM public.leads l
         JOIN public.product_categories pc ON pc.id = l.product_category_id
         LEFT JOIN public.products pr ON pr.id = l.product_id
         LEFT JOIN public.partners pt ON pt.id = l.partner_id
         LEFT JOIN public.sellers s ON s.id = l.assigned_seller_id
         LEFT JOIN public.campaigns c ON c.id = l.campaign_id
         ${where}
         ORDER BY l.updated_at DESC
         LIMIT 200`,
        params
      );

      const leadIds = leadsRes.rows.map((r) => r.id);
      let activities: unknown[] = [];
      if (leadIds.length > 0) {
        const actRes = await client.query(
          `SELECT la.*, p.full_name AS author_name
           FROM public.lead_activities la
           LEFT JOIN public.profiles p ON p.id = la.author_profile_id
           WHERE la.lead_id = ANY($1::uuid[])
           ORDER BY la.created_at DESC
           LIMIT 200`,
          [leadIds]
        );
        activities = actRes.rows;
      }

      const sellersRes = await client.query(
        `SELECT id, profile_id, display_name, susep_code, susep_verified, lead_distribution_weight, active
         FROM public.sellers WHERE active = TRUE ORDER BY display_name ASC`
      );

      return { leads: leadsRes.rows, activities, sellers: sellersRes.rows };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/crm/leads GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar funil CRM.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!isStaffRole(session.role) && session.role !== 'seller' && !isPartnerRole(session.role)) {
    return NextResponse.json({ error: 'Sem permissão para atualizar leads.' }, { status: 403 });
  }

  try {
    const parsed = updateLeadSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados inválidos.' },
        { status: 400 }
      );
    }

    const d = parsed.data;
    if (d.stage === 'perdido' && (!d.lossReason || d.lossReason.trim().length < 3)) {
      return NextResponse.json(
        { error: 'Informe o motivo de perda ao mover um lead para a etapa Perdido.' },
        { status: 400 }
      );
    }

    const meta = extractRequestMeta(request);
    const updated = await withRlsContext(toRlsContext(session), async (client) => {
      const prevRes = await client.query<{ id: string; stage: string; assigned_seller_id: string | null; partner_id: string | null; is_demo: boolean }>(
        `SELECT id, stage, assigned_seller_id, partner_id, is_demo FROM public.leads WHERE id = $1 LIMIT 1`,
        [d.leadId]
      );
      if (prevRes.rows.length === 0) return null;
      const prev = prevRes.rows[0];
      if (isPartnerRole(session.role) && prev.partner_id !== session.partnerId) return null;
      if (session.role === 'seller' && prev.assigned_seller_id !== session.sellerId) return null;

      const sets: string[] = [];
      const params: unknown[] = [d.leadId];
      if (d.stage) {
        params.push(d.stage);
        sets.push(`stage = $${params.length}`);
      }
      if (d.assignedSellerId !== undefined && isStaffRole(session.role)) {
        params.push(d.assignedSellerId);
        sets.push(`assigned_seller_id = $${params.length}`);
      }
      if (d.priority) {
        params.push(d.priority);
        sets.push(`priority = $${params.length}`);
      }
      if (d.lossReason !== undefined) {
        params.push(d.lossReason);
        sets.push(`loss_reason = $${params.length}`);
      }
      if (d.notes !== undefined) {
        params.push(d.notes);
        sets.push(`notes = $${params.length}`);
      }
      if (d.nextFollowUpAt !== undefined) {
        params.push(d.nextFollowUpAt || null);
        sets.push(`next_follow_up_at = $${params.length}`);
      }

      if (sets.length > 0) {
        await client.query(`UPDATE public.leads SET ${sets.join(', ')} WHERE id = $1`, params);
      }

      if (d.stage && d.stage !== prev.stage) {
        await client.query(
          `INSERT INTO public.lead_activities (lead_id, author_profile_id, activity_type, title, description, is_demo)
           VALUES ($1,$2,'stage_change',$3,$4,$5)`,
          [
            d.leadId,
            session.userId,
            `Etapa alterada: ${prev.stage} → ${d.stage}`,
            d.lossReason ? `Motivo de perda: ${d.lossReason}` : null,
            prev.is_demo,
          ]
        );
      }

      if (d.assignedSellerId && d.assignedSellerId !== prev.assigned_seller_id && isStaffRole(session.role)) {
        await client.query(`UPDATE public.lead_assignments SET active = FALSE WHERE lead_id = $1`, [d.leadId]);
        await client.query(
          `INSERT INTO public.lead_assignments (lead_id, seller_id, assigned_by, distribution_rule, active)
           VALUES ($1,$2,$3,'manual_reassignment',TRUE)`,
          [d.leadId, d.assignedSellerId, session.userId]
        );
      }

      if (d.reactivate && prev.stage === 'perdido') {
        await client.query(
          `UPDATE public.leads SET stage = 'negociacao', loss_reason = NULL, updated_at = NOW() WHERE id = $1`,
          [d.leadId]
        );
        await client.query(
          `INSERT INTO public.lead_activities (lead_id, author_profile_id, activity_type, title, description, is_demo)
           VALUES ($1,$2,'stage_change','Oportunidade reativada (Perdido → Negociação)',$3,$4)`,
          [d.leadId, session.userId, d.notes ?? 'Reativação comercial registrada no CRM.', prev.is_demo]
        );
      }

      if (d.completeActivityId) {
        await client.query(
          `UPDATE public.lead_activities SET completed_at = NOW() WHERE id = $1 AND lead_id = $2`,
          [d.completeActivityId, d.leadId]
        );
      }

      if (d.activity) {
        await client.query(
          `INSERT INTO public.lead_activities (lead_id, author_profile_id, activity_type, title, description, due_at, is_demo)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            d.leadId,
            session.userId,
            d.activity.activityType,
            d.activity.title,
            d.activity.description ?? null,
            d.activity.dueAt ?? null,
            prev.is_demo,
          ]
        );
      }

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        partnerId: session.partnerId,
        action: d.reactivate ? 'crm.lead_reactivated' : 'crm.lead_updated',
        entityType: 'lead',
        entityId: d.leadId,
        previousState: { stage: prev.stage, assignedSellerId: prev.assigned_seller_id },
        newState: { stage: d.reactivate ? 'negociacao' : (d.stage ?? prev.stage), assignedSellerId: d.assignedSellerId ?? prev.assigned_seller_id },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return { id: d.leadId };
    });

    if (!updated) {
      return NextResponse.json({ error: 'Lead não encontrado ou fora do seu escopo RLS.' }, { status: 404 });
    }

    return NextResponse.json({ ok: true, id: updated.id });
  } catch (err) {
    console.error('[api/crm/leads PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar lead.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!isStaffRole(session.role) && session.role !== 'seller') {
    return NextResponse.json({ error: 'Sem permissão para criar oportunidades no CRM.' }, { status: 403 });
  }

  try {
    const parsed = createLeadSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados da oportunidade inválidos.' },
        { status: 400 }
      );
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const created = await withRlsContext(toRlsContext(session), async (client) => {
      const catRes = await client.query<{ id: string; slug: string }>(
        `SELECT id, slug FROM public.product_categories WHERE slug = $1 LIMIT 1`,
        [d.categorySlug]
      );
      if (catRes.rows.length === 0) return { error: 'Categoria não encontrada.', status: 404 } as const;

      const dedupKey = `${d.email}|${catRes.rows[0].slug}|${Date.now()}`;
      const ins = await client.query<{ id: string }>(
        `INSERT INTO public.leads
         (organization_id, customer_id, product_category_id, partner_id, assigned_seller_id, dedup_key, full_name, email, phone, cpf_cnpj, stage, priority, estimated_value_cents, source_channel, notes, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'novo_lead',$11,$12,$13,$14,FALSE)
         RETURNING id`,
        [
          session.organizationId,
          d.customerId ?? null,
          catRes.rows[0].id,
          d.partnerId ?? null,
          d.assignedSellerId ?? session.sellerId ?? null,
          dedupKey,
          d.fullName,
          d.email,
          d.phone ?? null,
          d.cpfCnpj ?? null,
          d.priority,
          Math.round(d.estimatedValueReais * 100),
          d.sourceChannel,
          d.notes ?? null,
        ]
      );
      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        action: 'crm.lead_created_manual',
        entityType: 'lead',
        entityId: ins.rows[0].id,
        newState: { fullName: d.fullName, category: d.categorySlug },
        ipAddress: meta.ipAddress,
      });
      return { ok: true, id: ins.rows[0].id };
    });

    if ('error' in created) {
      return NextResponse.json({ error: created.error }, { status: created.status });
    }
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    console.error('[api/crm/leads POST]', err);
    return NextResponse.json({ error: 'Erro ao criar oportunidade no CRM.' }, { status: 500 });
  }
}
