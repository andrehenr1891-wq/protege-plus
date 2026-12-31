import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext, withSystemContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  isPartnerRole,
  isStaffRole,
  recordAuditLog,
  toRlsContext,
  verifySusepBrokerQualification,
} from '@/lib/auth';
import { sendConsentAwareNotification } from '@/lib/integrations/connector';

const createProposalSchema = z.object({
  quoteRequestId: z.string().uuid(),
  productId: z.string().uuid(),
  partnerId: z.string().uuid().optional(),
  responsibleBrokerProfileId: z.string().uuid().optional().nullable(),
  proposalType: z.enum(['official_partner_proposal', 'consortium_estimate']).default('official_partner_proposal'),
  title: z.string().min(4).max(180),
  totalPriceReais: z.coerce.number().min(0),
  monthlyInstallmentReais: z.coerce.number().min(0),
  paymentOptions: z.array(z.string()).default(['10x sem juros no cartão', 'À vista no PIX']),
  coverages: z.array(z.string()).min(1, 'Informe ao menos uma cobertura ou benefício'),
  deductibleReais: z.coerce.number().min(0).optional().nullable(),
  deductibleNotes: z.string().max(400).optional().nullable(),
  indemnityLimits: z.record(z.string(), z.string()).default({}),
  assistances: z.array(z.string()).default([]),
  relevantExclusions: z.array(z.string()).min(1, 'Informe as exclusões relevantes (transparência CDC / Lei 15.040/2024)'),
  specialConditions: z.string().max(800).optional().nullable(),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de validade deve ser AAAA-MM-DD'),
  isDemo: z.boolean().default(false),
});

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ ...databaseUnavailablePayload(), proposals: [] }, { status: 503 });
  }
  const session = await getCurrentSession();
  const { searchParams } = new URL(request.url);
  const quoteRequestId = searchParams.get('quoteRequestId');
  const segment = searchParams.get('segment');
  const maxPriceCents = searchParams.get('maxPriceCents');
  const maxDeductibleCents = searchParams.get('maxDeductibleCents');
  const demoFilter = searchParams.get('demo');

  try {
    const proposals = await withRlsContext(toRlsContext(session), async (client) => {
      const conditions: string[] = [];
      const params: unknown[] = [];

      // Defesa em profundidade: escopo explícito por perfil além do PostgreSQL RLS
      if (!session) {
        conditions.push(`p.is_demo = TRUE AND p.status = 'sent'`);
      } else if (isPartnerRole(session.role)) {
        params.push(session.partnerId);
        conditions.push(`p.partner_id = $${params.length}`);
      } else if (session.role === 'customer') {
        params.push(session.customerId);
        conditions.push(`qr.customer_id = $${params.length}`);
      } else if (session.role === 'seller') {
        params.push(session.sellerId);
        conditions.push(`l.assigned_seller_id = $${params.length}`);
      }

      if (quoteRequestId) {
        params.push(quoteRequestId);
        conditions.push(`p.quote_request_id = $${params.length}`);
      }
      if (segment) {
        params.push(segment);
        conditions.push(`pc.segment = $${params.length}`);
      }
      if (maxPriceCents && Number(maxPriceCents) > 0) {
        params.push(Number(maxPriceCents));
        conditions.push(`p.total_price_cents <= $${params.length}`);
      }
      if (maxDeductibleCents && Number(maxDeductibleCents) > 0) {
        params.push(Number(maxDeductibleCents));
        conditions.push(`(p.deductible_cents IS NULL OR p.deductible_cents <= $${params.length})`);
      }
      if (demoFilter === 'real') {
        conditions.push(`p.is_demo = FALSE`);
      } else if (demoFilter === 'demo') {
        conditions.push(`p.is_demo = TRUE`);
      }

      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows } = await client.query(
        `SELECT
          p.id, p.proposal_code, p.proposal_type, p.title, p.total_price_cents, p.monthly_installment_cents,
          p.payment_options, p.coverages, p.deductible_cents, p.deductible_notes, p.indemnity_limits,
          p.assistances, p.relevant_exclusions, p.special_conditions, p.consortium_breakdown,
          p.valid_until, p.status, p.accepted_at, p.is_demo, p.created_at,
          p.origin_type, p.external_reference, p.waiting_periods, p.contracting_url,
          p.updated_from_provider_at, p.analysis_status, p.pending_documents_notes,
          p.quote_request_id, p.partner_id, p.product_id, p.responsible_broker_profile_id,
          qr.protocol_number, qr.form_data AS quote_form_data,
          pc.slug AS category_slug, pc.name AS category_name, pc.segment, pc.requires_susep_broker,
          pr.name AS product_name,
          pt.name AS partner_name, pt.regulatory_authority, pt.regulatory_code,
          ins.name AS insurer_name, ins.susep_registration_code,
          ca.name AS consortium_admin_name, ca.bcb_authorization_code,
          bp.full_name AS broker_name, bp.susep_code AS broker_susep_code
         FROM public.proposals p
         JOIN public.quote_requests qr ON qr.id = p.quote_request_id
         LEFT JOIN public.leads l ON l.id = qr.lead_id
         JOIN public.products pr ON pr.id = p.product_id
         JOIN public.product_categories pc ON pc.id = pr.category_id
         JOIN public.partners pt ON pt.id = p.partner_id
         LEFT JOIN public.insurers ins ON ins.id = p.insurer_id
         LEFT JOIN public.consortium_administrators ca ON ca.id = p.consortium_administrator_id
         LEFT JOIN public.profiles bp ON bp.id = p.responsible_broker_profile_id
         ${where}
         ORDER BY p.created_at DESC
         LIMIT 100`,
        params
      );
      return rows;
    });

    return NextResponse.json({
      proposals,
      comparatorPolicy:
        'A PROTEGE+ não classifica automaticamente a opção mais barata como a melhor. Compare sempre limites de indenização, franquia, assistências e exclusões relevantes.',
    });
  } catch (err) {
    console.error('[api/proposals GET]', err);
    return NextResponse.json({ error: 'Erro ao listar propostas.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  }
  if (!isStaffRole(session.role) && !isPartnerRole(session.role) && session.role !== 'seller') {
    return NextResponse.json({ error: 'Sem permissão para emitir propostas.' }, { status: 403 });
  }

  try {
    const parsed = createProposalSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados da proposta inválidos.', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const outcome = await withRlsContext(toRlsContext(session), async (client) => {
      const prodRes = await client.query<{
        id: string;
        partner_id: string;
        insurer_id: string | null;
        consortium_administrator_id: string | null;
        segment: string;
        requires_susep_broker: boolean;
        commercial_rules: Record<string, unknown> | null;
      }>(
        `SELECT pr.id, pr.partner_id, pr.insurer_id, pr.consortium_administrator_id,
                pc.segment, pc.requires_susep_broker, pc.commercial_rules
         FROM public.products pr
         JOIN public.product_categories pc ON pc.id = pr.category_id
         WHERE pr.id = $1 LIMIT 1`,
        [d.productId]
      );
      if (prodRes.rows.length === 0) {
        return { errorStatus: 404, error: 'Produto não encontrado ou fora do seu escopo de parceiro.' } as const;
      }
      const product = prodRes.rows[0];

      // Isolamento estrito de parceiro
      const effectivePartnerId = isPartnerRole(session.role)
        ? session.partnerId
        : d.partnerId || product.partner_id;
      if (isPartnerRole(session.role) && product.partner_id !== session.partnerId) {
        return { errorStatus: 403, error: 'Parceiro não autorizado a emitir proposta para produto de terceiro.' } as const;
      }

      // GATE REGULATÓRIO SUSEP 2026 OBRIGATÓRIO PARA SEGUROS
      let brokerId = d.responsibleBrokerProfileId ?? null;
      if (product.requires_susep_broker || product.segment === 'seguros') {
        if (!brokerId) brokerId = session.userId;
        const requiredSegment =
          typeof product.commercial_rules?.susep_segment === 'string'
            ? product.commercial_rules.susep_segment
            : null;
        const susepCheck = await verifySusepBrokerQualification(client, brokerId, requiredSegment);
        if (!susepCheck.allowed) {
          await recordAuditLog(client, {
            actorProfileId: session.userId,
            actorRole: session.role,
            organizationId: session.organizationId,
            partnerId: effectivePartnerId,
            action: 'compliance.susep_gate_blocked',
            entityType: 'proposal',
            entityId: d.quoteRequestId,
            newState: { reason: susepCheck.reason, attemptedBrokerId: brokerId, segment: requiredSegment },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          });
          return {
            errorStatus: 403,
            error: susepCheck.reason || 'Habilitação SUSEP obrigatória não verificada.',
            code: 'SUSEP_QUALIFICATION_REQUIRED',
          } as const;
        }
      }

      // Verificar cotação
      const qrRes = await client.query<{
        id: string;
        lead_id: string;
        customer_id: string | null;
        protocol_number: string;
        customer_profile_id: string | null;
      }>(
        `SELECT qr.id, qr.lead_id, qr.customer_id, qr.protocol_number, c.profile_id AS customer_profile_id
         FROM public.quote_requests qr
         LEFT JOIN public.customers c ON c.id = qr.customer_id
         WHERE qr.id = $1 LIMIT 1`,
        [d.quoteRequestId]
      );
      if (qrRes.rows.length === 0) {
        return { errorStatus: 404, error: 'Solicitação de cotação não encontrada ou fora do seu escopo.' } as const;
      }
      const qr = qrRes.rows[0];

      const proposalCode = `PROP-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
      const insRes = await client.query<{ id: string }>(
        `INSERT INTO public.proposals
         (organization_id, quote_request_id, partner_id, insurer_id, consortium_administrator_id, product_id, responsible_broker_profile_id, proposal_code, proposal_type, title, total_price_cents, monthly_installment_cents, payment_options, coverages, deductible_cents, deductible_notes, indemnity_limits, assistances, relevant_exclusions, special_conditions, valid_until, status, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'sent',$22)
         RETURNING id`,
        [
          session.organizationId,
          qr.id,
          effectivePartnerId,
          product.insurer_id,
          product.consortium_administrator_id,
          product.id,
          brokerId,
          proposalCode,
          d.proposalType,
          d.title,
          Math.round(d.totalPriceReais * 100),
          Math.round(d.monthlyInstallmentReais * 100),
          JSON.stringify(d.paymentOptions),
          JSON.stringify(d.coverages),
          d.deductibleReais != null ? Math.round(d.deductibleReais * 100) : null,
          d.deductibleNotes ?? null,
          JSON.stringify(d.indemnityLimits),
          JSON.stringify(d.assistances),
          JSON.stringify(d.relevantExclusions),
          d.specialConditions ?? null,
          d.validUntil,
          d.isDemo,
        ]
      );

      await client.query(`UPDATE public.quote_requests SET status = 'proposals_received' WHERE id = $1`, [qr.id]);
      await client.query(
        `UPDATE public.leads SET stage = 'proposta_recebida' WHERE id = $1 AND stage IN ('novo_lead','primeiro_contato','qualificacao','cotacao_solicitada')`,
        [qr.lead_id]
      );

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        partnerId: effectivePartnerId,
        action: 'proposal.created',
        entityType: 'proposal',
        entityId: insRes.rows[0].id,
        newState: { proposalCode, totalPriceReais: d.totalPriceReais, responsibleBrokerProfileId: brokerId },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return {
        id: insRes.rows[0].id,
        proposalCode,
        customerProfileId: qr.customer_profile_id,
        protocolNumber: qr.protocol_number,
      };
    });

    if ('error' in outcome) {
      metric('proposals.created', 1, { outcome: 'blocked' });
      return NextResponse.json(
        { error: outcome.error, code: 'code' in outcome ? outcome.code : undefined },
        { status: outcome.errorStatus }
      );
    }

    if (outcome.customerProfileId) {
      await withSystemContext(async (client) => {
        await sendConsentAwareNotification(client, {
          recipientProfileId: outcome.customerProfileId!,
          organizationId: session.organizationId,
          eventType: 'proposal_available',
          title: `Nova proposta disponível (${outcome.proposalCode})`,
          body: `A proposta "${d.title}" está disponível para comparação na solicitação ${outcome.protocolNumber}.`,
          linkUrl: '/comparador',
          requestedChannels: ['in_app', 'email', 'whatsapp'],
          dedupKeyBase: `proposal-created:${outcome.id}`,
          isDemo: d.isDemo,
        });
      });
    }

    metric('proposals.created', 1, { outcome: 'success' });
    return NextResponse.json({ ok: true, id: outcome.id, proposalCode: outcome.proposalCode }, { status: 201 });
  } catch (err) {
    metric('proposals.created', 1, { outcome: 'error' });
    console.error('[api/proposals POST]', err);
    return NextResponse.json({ error: 'Erro ao criar proposta.' }, { status: 500 });
  }
}

const updateProposalStatusSchema = z.object({
  proposalId: z.string().uuid(),
  analysisStatus: z.enum([
    'recebida',
    'enviada_fornecedor',
    'em_analise',
    'pendencia_documentos',
    'aprovada_fornecedor',
    'recusada_fornecedor',
    'emitida',
  ]),
  pendingDocumentsNotes: z.string().max(1000).optional().nullable(),
  contractingUrl: z.string().url().optional().nullable().or(z.literal('')),
});

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!isStaffRole(session.role) && !isPartnerRole(session.role)) {
    return NextResponse.json({ error: 'Sem permissão para atualizar análise de proposta.' }, { status: 403 });
  }

  try {
    const parsed = updateProposalStatusSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const updated = await withRlsContext(toRlsContext(session), async (client) => {
      const { rows } = await client.query<{
        id: string;
        partner_id: string;
        proposal_code: string;
        analysis_status: string;
        customer_profile_id: string | null;
        is_demo: boolean;
      }>(
        `SELECT p.id, p.partner_id, p.proposal_code, p.analysis_status, c.profile_id AS customer_profile_id, p.is_demo
         FROM public.proposals p
         JOIN public.quote_requests qr ON qr.id = p.quote_request_id
         LEFT JOIN public.customers c ON c.id = qr.customer_id
         WHERE p.id = $1 LIMIT 1`,
        [d.proposalId]
      );
      if (rows.length === 0) return null;
      const prop = rows[0];
      if (isPartnerRole(session.role) && prop.partner_id !== session.partnerId) return null;

      await client.query(
        `UPDATE public.proposals
         SET analysis_status = $2,
             pending_documents_notes = COALESCE($3, pending_documents_notes),
             contracting_url = COALESCE(NULLIF($4, ''), contracting_url),
             status = CASE WHEN $2 = 'recusada_fornecedor' THEN 'rejected' ELSE status END
         WHERE id = $1`,
        [prop.id, d.analysisStatus, d.pendingDocumentsNotes ?? null, d.contractingUrl ?? '']
      );

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        partnerId: prop.partner_id,
        action: 'proposal.analysis_updated',
        entityType: 'proposal',
        entityId: prop.id,
        previousState: { analysisStatus: prop.analysis_status },
        newState: { analysisStatus: d.analysisStatus, pendingDocumentsNotes: d.pendingDocumentsNotes ?? null },
        ipAddress: meta.ipAddress,
      });

      return {
        id: prop.id,
        analysisStatus: d.analysisStatus,
        proposalCode: prop.proposal_code,
        customerProfileId: prop.customer_profile_id,
        isDemo: prop.is_demo,
      };
    });

    if (!updated) {
      return NextResponse.json({ error: 'Proposta não encontrada ou fora do seu escopo.' }, { status: 404 });
    }

    if (
      updated.customerProfileId &&
      ['pendencia_documentos', 'aprovada_fornecedor', 'recusada_fornecedor', 'emitida'].includes(d.analysisStatus)
    ) {
      await withSystemContext(async (client) => {
        await sendConsentAwareNotification(client, {
          recipientProfileId: updated.customerProfileId!,
          organizationId: session.organizationId,
          eventType: 'proposal_status_changed',
          title: `Atualização da proposta ${updated.proposalCode}`,
          body:
            d.analysisStatus === 'pendencia_documentos'
              ? `Documentos pendentes solicitados pelo parceiro: ${d.pendingDocumentsNotes || 'envie os documentos pelo Meu Painel de Proteção.'}`
              : `Status da análise atualizado para: ${d.analysisStatus.replace(/_/g, ' ')}.`,
          linkUrl: '/cliente',
          requestedChannels: ['in_app', 'email'],
          dedupKeyBase: `prop-status:${updated.id}:${d.analysisStatus}`,
          isDemo: updated.isDemo,
        });
      });
    }

    return NextResponse.json({ ok: true, id: updated.id, analysisStatus: updated.analysisStatus });
  } catch (err) {
    console.error('[api/proposals PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar proposta.' }, { status: 500 });
  }
}
