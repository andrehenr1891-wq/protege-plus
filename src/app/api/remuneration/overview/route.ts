import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, hasPermission, toRlsContext } from '@/lib/auth';
import { recordFinancialAuditLog } from '@/lib/revenue/audit';

const updateModelSchema = z.object({
  action: z.literal('update_model'),
  modelCode: z.enum([
    'percent_received_remuneration',
    'fixed_per_operation',
    'percent_on_sale',
    'monthly_license',
    'hybrid',
    'custom_agreement',
  ]),
  isEnabled: z.boolean(),
  requiresReceiptBeforeAvailable: z.boolean().optional(),
  allowedCalculationBases: z.array(z.string()).optional(),
  legalComplianceNotes: z.string().max(1000).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  reason: z.string().min(3, 'Informe o motivo da alteração').max(400),
});

const updateSettingsSchema = z.object({
  action: z.literal('update_settings'),
  payoutCalendar: z.string().min(3).max(160).optional(),
  minPayoutReais: z.coerce.number().min(0).optional(),
  processingDays: z.coerce.number().int().min(0).max(60).optional(),
  allowedPaymentMethods: z.array(z.enum(['pix', 'ted', 'boleto', 'gateway_transfer'])).min(1).optional(),
  autoApprovalLimitReais: z.coerce.number().min(0).optional(),
  maxSinglePayoutReais: z.coerce.number().min(1).optional(),
  requireTitularityValidation: z.boolean().optional(),
  requireActiveContractForOps: z.boolean().optional(),
  blockOnRuleConflict: z.boolean().optional(),
  saasPublicationMode: z.enum(['in_preparation', 'admin_only', 'invited_clients', 'published']).optional(),
  paymentGatewayProvider: z.enum(['none', 'stripe', 'mercado_pago', 'asaas', 'bank_manual']).optional(),
  reason: z.string().min(3, 'Informe o motivo da alteração').max(400),
});

const patchSchema = z.discriminatedUnion('action', [updateModelSchema, updateSettingsSchema]);

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!['super_admin', 'admin', 'finance'].includes(session.role)) {
    return NextResponse.json(
      { error: 'Acesso estritamente restrito ao módulo privado de Remuneração e Monetização.' },
      { status: 403 }
    );
  }

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const models = await client.query(
        `SELECT * FROM public.remuneration_models WHERE organization_id = $1 ORDER BY model_letter ASC`,
        [session.organizationId]
      );
      const settings = await client.query(
        `SELECT * FROM public.monetization_settings WHERE organization_id = $1 LIMIT 1`,
        [session.organizationId]
      );
      const kpis = await client.query(
        `SELECT
           COUNT(*)::int AS total_calculations,
           COUNT(*) FILTER (WHERE status = 'conflict_blocked')::int AS conflict_blocked_count,
           COALESCE(SUM(platform_amount_cents) FILTER (WHERE status <> 'estornada' AND status <> 'conflict_blocked'), 0)::text AS total_platform_revenue_cents,
           COALESCE(SUM(participant_amount_cents) FILTER (WHERE status <> 'estornada' AND status <> 'conflict_blocked'), 0)::text AS total_due_participants_cents,
           COALESCE(SUM(platform_amount_cents) FILTER (WHERE status = 'prevista'), 0)::text AS prevista_cents,
           COALESCE(SUM(platform_amount_cents) FILTER (WHERE status = 'calculada'), 0)::text AS calculada_cents,
           COALESCE(SUM(platform_amount_cents) FILTER (WHERE status = 'aprovada'), 0)::text AS aprovada_cents,
           COALESCE(SUM(platform_amount_cents) FILTER (WHERE status = 'faturada'), 0)::text AS faturada_cents,
           COALESCE(SUM(received_amount_cents), 0)::text AS recebida_cents,
           COALESCE(SUM(platform_amount_cents) FILTER (WHERE status = 'disponivel'), 0)::text AS disponivel_cents,
           COALESCE(SUM(paid_amount_cents), 0)::text AS paga_cents,
           COALESCE(SUM(reversed_amount_cents), 0)::text AS estornada_cents
         FROM public.remuneration_calculations
         WHERE organization_id = $1`,
        [session.organizationId]
      );
      const contractsSummary = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'active' AND valid_until >= NOW())::int AS active_contracts,
           COUNT(*) FILTER (WHERE status IN ('pending_acceptance', 'reacceptance_required'))::int AS pending_contracts,
           COUNT(*) FILTER (WHERE status = 'expired' OR (status = 'active' AND valid_until < NOW()))::int AS expired_contracts,
           COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected_contracts
         FROM public.partner_contracts
         WHERE organization_id = $1`,
        [session.organizationId]
      );
      const payoutsSummary = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE status IN ('requested','approved','scheduled','processing'))::int AS open_payouts,
           COALESCE(SUM(requested_amount_cents) FILTER (WHERE status IN ('requested','approved','scheduled','processing')), 0)::text AS open_payouts_cents,
           COALESCE(SUM(requested_amount_cents) FILTER (WHERE status = 'paid'), 0)::text AS paid_payouts_cents,
           (SELECT COUNT(*)::int FROM public.payout_reconciliations WHERE organization_id = $1 AND status = 'divergent') AS divergent_reconciliations
         FROM public.payout_requests
         WHERE organization_id = $1`,
        [session.organizationId]
      );
      const profitabilityByModel = await client.query(
        `SELECT model_code, COUNT(*)::int AS ops_count,
                COALESCE(SUM(platform_amount_cents), 0)::text AS platform_cents,
                COALESCE(SUM(participant_amount_cents), 0)::text AS participant_cents,
                COALESCE(SUM(received_amount_cents), 0)::text AS received_cents,
                COALESCE(SUM(reversed_amount_cents), 0)::text AS reversed_cents
         FROM public.remuneration_calculations
         WHERE organization_id = $1 AND status <> 'conflict_blocked'
         GROUP BY model_code
         ORDER BY SUM(platform_amount_cents) DESC`,
        [session.organizationId]
      );
      const profitabilityByPartner = await client.query(
        `SELECT COALESCE(pt.name, 'Operação Direta / Sem Parceiro') AS partner_name,
                COUNT(rc.id)::int AS ops_count,
                COALESCE(SUM(rc.platform_amount_cents), 0)::text AS platform_cents,
                COALESCE(SUM(rc.received_amount_cents), 0)::text AS received_cents,
                COALESCE(SUM(rc.reversed_amount_cents), 0)::text AS reversed_cents
         FROM public.remuneration_calculations rc
         LEFT JOIN public.partners pt ON pt.id = rc.partner_id
         WHERE rc.organization_id = $1 AND rc.status <> 'conflict_blocked'
         GROUP BY pt.name
         ORDER BY SUM(rc.platform_amount_cents) DESC LIMIT 20`,
        [session.organizationId]
      );
      const profitabilityByChannel = await client.query(
        `SELECT acquisition_channel, COUNT(*)::int AS ops_count,
                COALESCE(SUM(platform_amount_cents), 0)::text AS platform_cents,
                COALESCE(SUM(received_amount_cents), 0)::text AS received_cents
         FROM public.remuneration_calculations
         WHERE organization_id = $1 AND status <> 'conflict_blocked'
         GROUP BY acquisition_channel
         ORDER BY SUM(platform_amount_cents) DESC`,
        [session.organizationId]
      );
      const profitabilityByProduct = await client.query(
        `SELECT COALESCE(pr.name, pc.name, 'Sem produto') AS product_name,
                COUNT(rc.id)::int AS ops_count,
                COALESCE(SUM(rc.platform_amount_cents), 0)::text AS platform_cents,
                COALESCE(SUM(rc.received_amount_cents), 0)::text AS received_cents
         FROM public.remuneration_calculations rc
         LEFT JOIN public.products pr ON pr.id = rc.product_id
         LEFT JOIN public.product_categories pc ON pc.id = rc.product_category_id
         WHERE rc.organization_id = $1 AND rc.status <> 'conflict_blocked'
         GROUP BY COALESCE(pr.name, pc.name, 'Sem produto')
         ORDER BY SUM(rc.platform_amount_cents) DESC LIMIT 20`,
        [session.organizationId]
      );
      const catalogRefs = await client.query(
        `SELECT id, name, partner_type FROM public.partners WHERE organization_id = $1 ORDER BY name`,
        [session.organizationId]
      );
      const productsRefs = await client.query(
        `SELECT pr.id, pr.name, pr.category_id, pc.name AS category_name, pc.segment
         FROM public.products pr
         JOIN public.product_categories pc ON pc.id = pr.category_id
         WHERE pr.organization_id = $1 ORDER BY pr.name`,
        [session.organizationId]
      );
      const categoriesRefs = await client.query(
        `SELECT id, slug, name, segment FROM public.product_categories WHERE is_active = TRUE ORDER BY sort_order`
      );
      const sellersRefs = await client.query(
        `SELECT s.id, s.profile_id, s.display_name, s.susep_code,
                CASE WHEN s.susep_verified THEN 'verified' ELSE 'not_applicable' END AS susep_status
         FROM public.sellers s WHERE s.organization_id = $1 ORDER BY s.display_name`,
        [session.organizationId]
      );

      return {
        models: models.rows,
        settings: settings.rows[0] ?? null,
        kpis: kpis.rows[0] ?? {},
        contractsSummary: contractsSummary.rows[0] ?? {},
        payoutsSummary: payoutsSummary.rows[0] ?? {},
        profitability: {
          byModel: profitabilityByModel.rows,
          byPartner: profitabilityByPartner.rows,
          byChannel: profitabilityByChannel.rows,
          byProduct: profitabilityByProduct.rows,
        },
        refs: {
          partners: catalogRefs.rows,
          products: productsRefs.rows,
          categories: categoriesRefs.rows,
          sellers: sellersRefs.rows,
        },
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/remuneration/overview GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar visão geral de remuneração.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'remuneration.manage')) {
    return NextResponse.json(
      { error: 'Apenas Superadministrador/Administrador autorizado pode alterar modelos ou configurações de monetização.' },
      { status: 403 }
    );
  }

  try {
    const parsed = patchSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    await withRlsContext(toRlsContext(session), async (client) => {
      if (d.action === 'update_model') {
        const prev = await client.query(
          `SELECT * FROM public.remuneration_models WHERE organization_id = $1 AND code = $2 LIMIT 1`,
          [session.organizationId, d.modelCode]
        );
        await client.query(
          `UPDATE public.remuneration_models
           SET is_enabled = $3,
               requires_receipt_before_available = COALESCE($4, requires_receipt_before_available),
               allowed_calculation_bases = COALESCE($5::text[], allowed_calculation_bases),
               legal_compliance_notes = COALESCE($6, legal_compliance_notes),
               config = COALESCE($7::jsonb, config)
           WHERE organization_id = $1 AND code = $2`,
          [
            session.organizationId,
            d.modelCode,
            d.isEnabled,
            d.requiresReceiptBeforeAvailable ?? null,
            d.allowedCalculationBases ?? null,
            d.legalComplianceNotes ?? null,
            d.config ? JSON.stringify(d.config) : null,
          ]
        );
        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'remuneration_model.updated',
          entityType: 'remuneration_model',
          entityId: d.modelCode,
          previousState: prev.rows[0] ?? null,
          newState: d,
          reason: d.reason,
          ipAddress: meta.ipAddress,
        });
      } else {
        const prev = await client.query(
          `SELECT * FROM public.monetization_settings WHERE organization_id = $1 LIMIT 1`,
          [session.organizationId]
        );
        await client.query(
          `UPDATE public.monetization_settings
           SET payout_calendar = COALESCE($2, payout_calendar),
               min_payout_cents = COALESCE($3, min_payout_cents),
               processing_days = COALESCE($4, processing_days),
               allowed_payment_methods = COALESCE($5::text[], allowed_payment_methods),
               auto_approval_limit_cents = COALESCE($6, auto_approval_limit_cents),
               max_single_payout_cents = COALESCE($7, max_single_payout_cents),
               require_titularity_validation = COALESCE($8, require_titularity_validation),
               require_active_contract_for_ops = COALESCE($9, require_active_contract_for_ops),
               block_on_rule_conflict = COALESCE($10, block_on_rule_conflict),
               saas_publication_mode = COALESCE($11, saas_publication_mode),
               payment_gateway_provider = COALESCE($12, payment_gateway_provider),
               updated_by_profile_id = $13
           WHERE organization_id = $1`,
          [
            session.organizationId,
            d.payoutCalendar ?? null,
            d.minPayoutReais !== undefined ? Math.round(d.minPayoutReais * 100) : null,
            d.processingDays ?? null,
            d.allowedPaymentMethods ?? null,
            d.autoApprovalLimitReais !== undefined ? Math.round(d.autoApprovalLimitReais * 100) : null,
            d.maxSinglePayoutReais !== undefined ? Math.round(d.maxSinglePayoutReais * 100) : null,
            d.requireTitularityValidation ?? null,
            d.requireActiveContractForOps ?? null,
            d.blockOnRuleConflict ?? null,
            d.saasPublicationMode ?? null,
            d.paymentGatewayProvider ?? null,
            session.userId,
          ]
        );
        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'monetization_settings.updated',
          entityType: 'monetization_settings',
          entityId: session.organizationId,
          previousState: prev.rows[0] ?? null,
          newState: d,
          reason: d.reason,
          ipAddress: meta.ipAddress,
        });
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[api/remuneration/overview PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar configuração financeira.' }, { status: 500 });
  }
}
