import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, hasPermission, isPartnerRole, toRlsContext } from '@/lib/auth';
import {
  applyCalculationLifecycleAction,
  calculateRemunerationForOperation,
  computeRemunerationAmounts,
  resolveApplicableRule,
} from '@/lib/revenue/engine';
import { recordFinancialAuditLog } from '@/lib/revenue/audit';

const runEngineSchema = z.object({
  action: z.enum(['calculate', 'preview', 'resolve_conflict']).default('calculate'),
  operationKey: z.string().min(3).max(160).optional(),
  conflictCalculationId: z.string().uuid().optional(),
  explicitRuleId: z.string().uuid().optional().nullable(),
  contractId: z.string().uuid().optional().nullable(),
  partnerContractId: z.string().uuid().optional().nullable(),
  participantId: z.string().uuid().optional().nullable(),
  participantCategory: z.string().optional().nullable(),
  partnerId: z.string().uuid().optional().nullable(),
  brokerProfileId: z.string().uuid().optional().nullable(),
  sellerId: z.string().uuid().optional().nullable(),
  productId: z.string().uuid().optional().nullable(),
  productCategoryId: z.string().uuid().optional().nullable(),
  operationType: z.string().default('seguro_novo'),
  acquisitionChannel: z.string().default('organico'),
  saleTotalReais: z.coerce.number().min(0).default(0),
  premiumReais: z.coerce.number().min(0).default(0),
  consortiumCreditReais: z.coerce.number().min(0).default(0),
  distributorRemunerationReais: z.coerce.number().min(0).default(0),
  authorizedBaseOverrideReais: z.coerce.number().min(0).optional(),
  requireActiveContract: z.boolean().default(true),
  initialStatus: z.enum(['prevista', 'calculada']).default('calculada'),
  reason: z.string().max(400).optional(),
});

const lifecycleSchema = z.object({
  calculationId: z.string().uuid(),
  action: z.enum([
    'approve',
    'invoice',
    'record_receipt',
    'mark_available',
    'mark_paid',
    'clawback',
    'cancel',
    'manual_adjustment',
  ]),
  amountReais: z.coerce.number().optional(),
  deltaParticipantReais: z.coerce.number().optional(),
  referenceCode: z.string().max(120).optional(),
  idempotencyKey: z.string().max(160).optional(),
  reason: z.string().min(3, 'Informe a justificativa financeira obrigatória').max(500),
});

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'remuneration.read')) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const statusFilter = searchParams.get('status');
  const scopedPartnerId = isPartnerRole(session.role) ? session.partnerId : searchParams.get('partnerId');
  const scopedSellerId = ['broker_susep', 'seller'].includes(session.role) ? session.sellerId : searchParams.get('sellerId');

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const calculations = await client.query(
        `SELECT rc.*,
                rr.name AS rule_name, rr.rule_scope, rr.current_version AS rule_current_version,
                pt.name AS partner_name,
                s.display_name AS seller_name,
                pr.name AS product_name,
                pc.contract_code AS adhesion_contract_code,
                rp.legal_name AS participant_name
         FROM public.remuneration_calculations rc
         LEFT JOIN public.remuneration_rules rr ON rr.id = rc.rule_id
         LEFT JOIN public.partners pt ON pt.id = rc.partner_id
         LEFT JOIN public.sellers s ON s.id = rc.seller_id
         LEFT JOIN public.products pr ON pr.id = rc.product_id
         LEFT JOIN public.partner_contracts pc ON pc.id = rc.partner_contract_id
         LEFT JOIN public.remuneration_participants rp ON rp.id = rc.participant_id
         WHERE rc.organization_id = $1
           AND ($2::text IS NULL OR rc.status = $2::text)
           AND ($3::uuid IS NULL OR rc.partner_id = $3::uuid)
           AND ($4::uuid IS NULL OR rc.seller_id = $4::uuid OR rc.broker_profile_id = $5::uuid)
         ORDER BY rc.created_at DESC LIMIT 120`,
        [session.organizationId, statusFilter || null, scopedPartnerId || null, scopedSellerId || null, session.userId]
      );

      const transactions = await client.query(
        `SELECT rt.*, rc.operation_key
         FROM public.remuneration_transactions rt
         JOIN public.remuneration_calculations rc ON rc.id = rt.calculation_id
         WHERE rt.organization_id = $1
           AND ($2::uuid IS NULL OR rt.partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR rt.seller_id = $3::uuid OR rt.profile_id = $4::uuid)
         ORDER BY rt.occurred_at DESC LIMIT 100`,
        [session.organizationId, scopedPartnerId || null, scopedSellerId || null, session.userId]
      );

      const adjustments = await client.query(
        `SELECT ra.*, rc.operation_key, p.full_name AS approved_by_name
         FROM public.remuneration_adjustments ra
         JOIN public.remuneration_calculations rc ON rc.id = ra.calculation_id
         LEFT JOIN public.profiles p ON p.id = ra.approved_by_profile_id
         WHERE ra.organization_id = $1
           AND ($2::uuid IS NULL OR ra.partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR ra.seller_id = $3::uuid)
         ORDER BY ra.created_at DESC LIMIT 60`,
        [session.organizationId, scopedPartnerId || null, scopedSellerId || null]
      );

      return {
        calculations: calculations.rows,
        transactions: transactions.rows,
        adjustments: adjustments.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/remuneration/engine GET]', err);
    return NextResponse.json({ error: 'Erro ao consultar lançamentos do Revenue Engine.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'remuneration.manage')) {
    return NextResponse.json({ error: 'Apenas administradores podem acionar cálculos ou resolver conflitos no Revenue Engine.' }, { status: 403 });
  }

  try {
    const parsed = runEngineSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Parâmetros inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const outcome = await withRlsContext(toRlsContext(session), async (client) => {
      if (d.action === 'preview') {
        const res = await resolveApplicableRule(client, {
          organizationId: session.organizationId,
          participantCategory: d.participantCategory,
          participantId: d.participantId,
          partnerId: d.partnerId,
          brokerProfileId: d.brokerProfileId,
          sellerId: d.sellerId,
          productId: d.productId,
          productCategoryId: d.productCategoryId,
          operationType: d.operationType,
          acquisitionChannel: d.acquisitionChannel,
        });
        if (res.status !== 'resolved') return { preview: true, resolution: res };
        const computed = computeRemunerationAmounts(res.rule, {
          saleTotalCents: Math.round(d.saleTotalReais * 100),
          premiumCents: Math.round(d.premiumReais * 100),
          consortiumCreditCents: Math.round(d.consortiumCreditReais * 100),
          distributorRemunerationCents: Math.round(d.distributorRemunerationReais * 100),
          authorizedBaseOverrideCents:
            d.authorizedBaseOverrideReais !== undefined ? Math.round(d.authorizedBaseOverrideReais * 100) : undefined,
        });
        return { preview: true, resolution: res, computed };
      }

      if (d.action === 'resolve_conflict') {
        if (!d.conflictCalculationId || !d.explicitRuleId) {
          return { ok: false, error: 'Informe conflictCalculationId e explicitRuleId.', httpStatus: 400 };
        }
        const blk = (
          await client.query(
            `SELECT * FROM public.remuneration_calculations WHERE id = $1 AND organization_id = $2 AND status = 'conflict_blocked' LIMIT 1`,
            [d.conflictCalculationId, session.organizationId]
          )
        ).rows[0];
        if (!blk) return { ok: false, error: 'Registro bloqueado por conflito não encontrado.', httpStatus: 404 };

        const rule = (
          await client.query(`SELECT * FROM public.remuneration_rules WHERE id = $1 AND organization_id = $2 LIMIT 1`, [
            d.explicitRuleId,
            session.organizationId,
          ])
        ).rows[0];
        if (!rule) return { ok: false, error: 'Regra selecionada não encontrada.', httpStatus: 404 };

        const ver = (
          await client.query<{ id: string }>(
            `SELECT id FROM public.remuneration_rule_versions WHERE rule_id = $1 ORDER BY version_number DESC LIMIT 1`,
            [rule.id]
          )
        ).rows[0];

        const computed = computeRemunerationAmounts(rule, {
          saleTotalCents: Number(blk.sale_total_cents),
          premiumCents: Number(blk.premium_cents),
          consortiumCreditCents: Number(blk.consortium_credit_cents),
          distributorRemunerationCents: Number(blk.distributor_remuneration_cents),
        });

        await client.query(
          `UPDATE public.remuneration_calculations
           SET rule_id = $2, rule_version_id = $3, model_code = $4, calculation_base = $5,
               authorized_base_cents = $6, platform_amount_cents = $7, participant_amount_cents = $8,
               formula_expression = $9, formula_inputs = $10::jsonb, status = 'calculada', conflict_details = NULL
           WHERE id = $1`,
          [
            blk.id,
            rule.id,
            ver?.id ?? null,
            rule.model_code,
            rule.calculation_base,
            computed.authorizedBaseCents,
            computed.platformAmountCents,
            computed.participantAmountCents,
            `[CONFLITO RESOLVIDO POR ADMIN] ${computed.formulaExpression}`,
            JSON.stringify(computed.formulaInputs),
          ]
        );

        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'revenue_engine.conflict_resolved',
          entityType: 'remuneration_calculation',
          entityId: blk.id,
          previousState: { status: 'conflict_blocked' },
          newState: {
            status: 'calculada',
            chosenRuleId: rule.id,
            platformAmountCents: computed.platformAmountCents,
            participantAmountCents: computed.participantAmountCents,
          },
          reason: d.reason || 'Resolução administrativa de conflito de regras',
          relatedOperationId: blk.operation_key,
          approvalProfileId: session.userId,
          ipAddress: meta.ipAddress,
        });

        return { ok: true, calculationId: blk.id, status: 'calculada', ...computed, httpStatus: 200 };
      }

      const opKey = d.operationKey || `OP-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      return calculateRemunerationForOperation(client, {
        organizationId: session.organizationId,
        operationKey: opKey,
        contractId: d.contractId,
        partnerContractId: d.partnerContractId,
        participantId: d.participantId,
        participantCategory: d.participantCategory,
        partnerId: d.partnerId,
        brokerProfileId: d.brokerProfileId,
        sellerId: d.sellerId,
        productId: d.productId,
        productCategoryId: d.productCategoryId,
        operationType: d.operationType,
        acquisitionChannel: d.acquisitionChannel,
        saleTotalCents: Math.round(d.saleTotalReais * 100),
        premiumCents: Math.round(d.premiumReais * 100),
        consortiumCreditCents: Math.round(d.consortiumCreditReais * 100),
        distributorRemunerationCents: Math.round(d.distributorRemunerationReais * 100),
        authorizedBaseOverrideCents:
          d.authorizedBaseOverrideReais !== undefined ? Math.round(d.authorizedBaseOverrideReais * 100) : undefined,
        requireActiveContract: d.requireActiveContract,
        explicitRuleId: d.explicitRuleId,
        initialStatus: d.initialStatus,
        actorProfileId: session.userId,
        actorRole: session.role,
        ipAddress: meta.ipAddress,
      });
    });

    if ('httpStatus' in outcome && outcome.httpStatus) {
      return NextResponse.json(outcome, { status: outcome.httpStatus });
    }
    if ('blocked' in outcome && outcome.blocked) {
      return NextResponse.json(outcome, { status: outcome.blockCode === 'RULE_CONFLICT' ? 409 : 422 });
    }
    return NextResponse.json(outcome, { status: 'preview' in outcome ? 200 : 201 });
  } catch (err) {
    console.error('[api/remuneration/engine POST]', err);
    return NextResponse.json({ error: 'Erro ao executar Revenue Engine.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!['super_admin', 'admin', 'finance'].includes(session.role)) {
    return NextResponse.json({ error: 'Apenas Administração ou Financeiro pode movimentar lançamentos do Revenue Engine.' }, { status: 403 });
  }

  try {
    const parsed = lifecycleSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const outcome = await withRlsContext(toRlsContext(session), async (client) => {
      return applyCalculationLifecycleAction(client, {
        organizationId: session.organizationId,
        calculationId: d.calculationId,
        action: d.action,
        amountCents: d.amountReais !== undefined ? Math.round(d.amountReais * 100) : undefined,
        deltaParticipantCents:
          d.deltaParticipantReais !== undefined ? Math.round(d.deltaParticipantReais * 100) : undefined,
        referenceCode: d.referenceCode,
        idempotencyKey: d.idempotencyKey,
        reason: d.reason,
        actorProfileId: session.userId,
        actorRole: session.role,
        ipAddress: meta.ipAddress,
      });
    });

    if (!outcome.ok) {
      return NextResponse.json({ error: outcome.error }, { status: 400 });
    }
    return NextResponse.json(outcome);
  } catch (err) {
    console.error('[api/remuneration/engine PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar lançamento financeiro.' }, { status: 500 });
  }
}
