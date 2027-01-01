import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, hasPermission, isPartnerRole, toRlsContext } from '@/lib/auth';
import { recordFinancialAuditLog } from '@/lib/revenue/audit';

const registerParticipantSchema = z.object({
  participantCategory: z.enum([
    'seguradora',
    'administradora_consorcio',
    'corretora',
    'corretor',
    'fornecedor',
    'parceiro_comercial',
    'representante',
    'correspondente',
  ]),
  partnerId: z.string().uuid().optional().nullable(),
  sellerId: z.string().uuid().optional().nullable(),
  profileId: z.string().uuid().optional().nullable(),
  legalName: z.string().min(3).max(180),
  tradeName: z.string().max(180).optional().nullable(),
  cpfCnpj: z.string().min(11).max(24),
  responsibleName: z.string().min(3).max(140),
  email: z.string().email(),
  phone: z.string().max(40).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  productsOffered: z.array(z.string()).default([]),
  professionalRegistry: z.string().max(80).optional().nullable(),
  registryType: z.string().max(40).optional().nullable(),
  documentsSubmitted: z.array(z.object({ type: z.string(), name: z.string(), verified: z.boolean().optional() })).default([]),
});

const reviewParticipantSchema = z.object({
  participantId: z.string().uuid(),
  decision: z.enum(['approve', 'reject', 'suspend']),
  reviewNotes: z.string().min(3, 'Informe o parecer da análise administrativa').max(1000),
});

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'remuneration.read')) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  try {
    const scopedPartnerId = isPartnerRole(session.role) ? session.partnerId : null;
    const scopedSellerId = ['broker_susep', 'seller'].includes(session.role) ? session.sellerId : null;

    const rows = await withRlsContext(toRlsContext(session), async (client) => {
      const res = await client.query(
        `SELECT rp.*,
                pt.name AS partner_name,
                s.display_name AS seller_name,
                (
                  SELECT pc.status FROM public.partner_contracts pc
                  WHERE pc.participant_id = rp.id
                  ORDER BY pc.created_at DESC LIMIT 1
                ) AS latest_contract_status,
                (
                  SELECT pc.contract_code FROM public.partner_contracts pc
                  WHERE pc.participant_id = rp.id
                  ORDER BY pc.created_at DESC LIMIT 1
                ) AS latest_contract_code
         FROM public.remuneration_participants rp
         LEFT JOIN public.partners pt ON pt.id = rp.partner_id
         LEFT JOIN public.sellers s ON s.id = rp.seller_id
         WHERE rp.organization_id = $1
           AND ($2::uuid IS NULL OR rp.partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR rp.seller_id = $3::uuid OR rp.profile_id = $4::uuid)
         ORDER BY rp.created_at DESC`,
        [session.organizationId, scopedPartnerId, scopedSellerId, session.userId]
      );
      return res.rows;
    });

    return NextResponse.json({ participants: rows });
  } catch (err) {
    console.error('[api/remuneration/participants GET]', err);
    return NextResponse.json({ error: 'Erro ao listar participantes comerciais.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'remuneration.read')) {
    return NextResponse.json({ error: 'Sem permissão para cadastrar participante comercial.' }, { status: 403 });
  }

  try {
    const parsed = registerParticipantSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    // Participante não-admin sempre se vincula ao próprio escopo
    const effectivePartnerId = isPartnerRole(session.role) ? session.partnerId : d.partnerId ?? null;
    const effectiveSellerId = ['broker_susep', 'seller'].includes(session.role) ? session.sellerId : d.sellerId ?? null;
    const effectiveProfileId = ['super_admin', 'admin'].includes(session.role)
      ? d.profileId ?? null
      : session.userId;

    const created = await withRlsContext(toRlsContext(session), async (client) => {
      // Etapa 1: sempre nasce em pending_review até análise administrativa (Etapa 2)
      const ins = await client.query<{ id: string }>(
        `INSERT INTO public.remuneration_participants
         (organization_id, participant_category, partner_id, seller_id, profile_id,
          legal_name, trade_name, cpf_cnpj, responsible_name, email, phone, address,
          products_offered, professional_registry, registry_type, documents_submitted, onboarding_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::text[],$14,$15,$16::jsonb,'pending_review')
         RETURNING id`,
        [
          session.organizationId,
          d.participantCategory,
          effectivePartnerId,
          effectiveSellerId,
          effectiveProfileId,
          d.legalName,
          d.tradeName ?? d.legalName,
          d.cpfCnpj,
          d.responsibleName,
          d.email.toLowerCase(),
          d.phone ?? null,
          d.address ?? null,
          d.productsOffered,
          d.professionalRegistry ?? null,
          d.registryType ?? null,
          JSON.stringify(d.documentsSubmitted),
        ]
      );

      await recordFinancialAuditLog(client, {
        organizationId: session.organizationId,
        actorProfileId: session.userId,
        actorRole: session.role,
        action: 'participant.registered',
        entityType: 'remuneration_participant',
        entityId: ins.rows[0].id,
        newState: { legalName: d.legalName, category: d.participantCategory, onboardingStatus: 'pending_review' },
        reason: 'Etapa 1 — Cadastro comercial submetido para análise administrativa',
        affectedParticipantId: ins.rows[0].id,
        ipAddress: meta.ipAddress,
      });

      return { id: ins.rows[0].id, onboardingStatus: 'pending_review' };
    });

    return NextResponse.json({ ok: true, ...created }, { status: 201 });
  } catch (err) {
    console.error('[api/remuneration/participants POST]', err);
    return NextResponse.json({ error: 'Erro ao cadastrar participante comercial.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'remuneration.manage')) {
    return NextResponse.json({ error: 'Apenas administradores podem aprovar ou recusar cadastros comerciais.' }, { status: 403 });
  }

  try {
    const parsed = reviewParticipantSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const nextStatus =
      d.decision === 'approve'
        ? 'approved_awaiting_contract'
        : d.decision === 'reject'
          ? 'rejected'
          : 'suspended';

    const outcome = await withRlsContext(toRlsContext(session), async (client) => {
      const prev = await client.query(
        `SELECT * FROM public.remuneration_participants WHERE id = $1 AND organization_id = $2 LIMIT 1`,
        [d.participantId, session.organizationId]
      );
      if (prev.rows.length === 0) return null;

      await client.query(
        `UPDATE public.remuneration_participants
         SET onboarding_status = $2,
             review_notes = $3,
             reviewed_by_profile_id = $4,
             reviewed_at = NOW()
         WHERE id = $1`,
        [d.participantId, nextStatus, d.reviewNotes, session.userId]
      );

      await recordFinancialAuditLog(client, {
        organizationId: session.organizationId,
        actorProfileId: session.userId,
        actorRole: session.role,
        action: `participant.${d.decision}`,
        entityType: 'remuneration_participant',
        entityId: d.participantId,
        previousState: { onboardingStatus: prev.rows[0].onboarding_status },
        newState: { onboardingStatus: nextStatus, reviewNotes: d.reviewNotes },
        reason: d.reviewNotes,
        affectedParticipantId: d.participantId,
        approvalProfileId: session.userId,
        ipAddress: meta.ipAddress,
      });

      return { id: d.participantId, onboardingStatus: nextStatus };
    });

    if (!outcome) return NextResponse.json({ error: 'Participante não encontrado.' }, { status: 404 });
    return NextResponse.json({ ok: true, ...outcome });
  } catch (err) {
    console.error('[api/remuneration/participants PATCH]', err);
    return NextResponse.json({ error: 'Erro ao analisar participante comercial.' }, { status: 500 });
  }
}
