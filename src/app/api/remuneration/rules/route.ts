import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, hasPermission, isPartnerRole, toRlsContext } from '@/lib/auth';
import { recordFinancialAuditLog } from '@/lib/revenue/audit';

const createRuleSchema = z.object({
  name: z.string().min(3).max(180),
  description: z.string().max(1000).optional().nullable(),
  ruleScope: z.enum(['participant', 'partner', 'product', 'category']),
  participantCategory: z
    .enum([
      'seguradora',
      'administradora_consorcio',
      'corretora',
      'corretor',
      'fornecedor',
      'parceiro_comercial',
      'representante',
      'correspondente',
    ])
    .optional()
    .nullable(),
  participantId: z.string().uuid().optional().nullable(),
  partnerId: z.string().uuid().optional().nullable(),
  brokerProfileId: z.string().uuid().optional().nullable(),
  sellerId: z.string().uuid().optional().nullable(),
  productId: z.string().uuid().optional().nullable(),
  productCategoryId: z.string().uuid().optional().nullable(),
  operationType: z
    .enum(['all', 'seguro_novo', 'renovacao_seguro', 'consorcio', 'financiamento', 'credito', 'assistencia', 'licenca_tecnologica'])
    .default('all'),
  acquisitionChannel: z.string().min(1).max(80).default('all'),
  modelCode: z.enum([
    'percent_received_remuneration',
    'fixed_per_operation',
    'percent_on_sale',
    'monthly_license',
    'hybrid',
    'custom_agreement',
  ]),
  calculationBase: z
    .enum([
      'distributor_remuneration',
      'authorized_contract_base',
      'insurance_premium',
      'consortium_credit',
      'sale_total',
      'fixed_fee',
    ])
    .default('distributor_remuneration'),
  percentageRate: z.coerce.number().min(0).max(100).optional().nullable(),
  fixedAmountReais: z.coerce.number().min(0).optional().nullable(),
  hybridFixedReais: z.coerce.number().min(0).optional().nullable(),
  hybridPercentageRate: z.coerce.number().min(0).max(100).optional().nullable(),
  periodicity: z.enum(['per_operation', 'monthly', 'annual', 'installment']).default('per_operation'),
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  priorityOrder: z.coerce.number().int().min(1).max(9999).default(100),
  incidenceConditions: z.string().max(1000).optional().nullable(),
  cancellationConditions: z.string().max(1000).optional().nullable(),
  clawbackRules: z.string().max(1000).optional().nullable(),
  paymentTerms: z.string().max(500).optional().nullable(),
  status: z.enum(['draft', 'active', 'paused', 'archived']).default('active'),
  reason: z.string().min(3).max(400).default('Criação de regra comercial pelo administrador'),
});

const patchRuleSchema = z.object({
  ruleId: z.string().uuid(),
  name: z.string().min(3).max(180).optional(),
  percentageRate: z.coerce.number().min(0).max(100).optional().nullable(),
  fixedAmountReais: z.coerce.number().min(0).optional().nullable(),
  hybridFixedReais: z.coerce.number().min(0).optional().nullable(),
  hybridPercentageRate: z.coerce.number().min(0).max(100).optional().nullable(),
  calculationBase: z
    .enum([
      'distributor_remuneration',
      'authorized_contract_base',
      'insurance_premium',
      'consortium_credit',
      'sale_total',
      'fixed_fee',
    ])
    .optional(),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  priorityOrder: z.coerce.number().int().min(1).max(9999).optional(),
  status: z.enum(['draft', 'active', 'paused', 'archived']).optional(),
  paymentTerms: z.string().max(500).optional().nullable(),
  clawbackRules: z.string().max(1000).optional().nullable(),
  cancellationConditions: z.string().max(1000).optional().nullable(),
  changeReason: z.string().min(5, 'Informe o motivo formal da alteração (exigência de auditoria e não-retroatividade)').max(500),
});

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'remuneration.read')) {
    return NextResponse.json({ error: 'Sem permissão para consultar regras de remuneração.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const scope = searchParams.get('scope');
  const partnerId = isPartnerRole(session.role) ? session.partnerId : searchParams.get('partnerId');
  const productId = searchParams.get('productId');
  const channel = searchParams.get('channel');
  const participantCategory = searchParams.get('participantCategory');

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const rules = await client.query(
        `SELECT r.*,
                pt.name AS partner_name,
                pr.name AS product_name,
                pc.name AS product_category_name,
                rp.legal_name AS participant_name,
                s.display_name AS seller_name
         FROM public.remuneration_rules r
         LEFT JOIN public.partners pt ON pt.id = r.partner_id
         LEFT JOIN public.products pr ON pr.id = r.product_id
         LEFT JOIN public.product_categories pc ON pc.id = r.product_category_id
         LEFT JOIN public.remuneration_participants rp ON rp.id = r.participant_id
         LEFT JOIN public.sellers s ON s.id = r.seller_id
         WHERE r.organization_id = $1
           AND ($2::text IS NULL OR r.rule_scope = $2::text)
           AND ($3::uuid IS NULL OR r.partner_id = $3::uuid)
           AND ($4::uuid IS NULL OR r.product_id = $4::uuid)
           AND ($5::text IS NULL OR r.acquisition_channel = $5::text)
           AND ($6::text IS NULL OR r.participant_category = $6::text)
         ORDER BY
           CASE r.rule_scope WHEN 'participant' THEN 1 WHEN 'partner' THEN 2 WHEN 'product' THEN 3 ELSE 4 END,
           r.priority_order ASC,
           r.created_at DESC`,
        [
          session.organizationId,
          scope || null,
          partnerId || null,
          productId || null,
          channel || null,
          participantCategory || null,
        ]
      );

      const versions = ['super_admin', 'admin', 'finance'].includes(session.role)
        ? await client.query(
            `SELECT v.*, p.full_name AS changed_by_name
             FROM public.remuneration_rule_versions v
             LEFT JOIN public.profiles p ON p.id = v.changed_by_profile_id
             WHERE v.organization_id = $1
             ORDER BY v.created_at DESC LIMIT 60`,
            [session.organizationId]
          )
        : { rows: [] };

      return { rules: rules.rows, versions: versions.rows };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/remuneration/rules GET]', err);
    return NextResponse.json({ error: 'Erro ao listar regras de remuneração.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'remuneration.manage')) {
    return NextResponse.json({ error: 'Apenas administradores podem criar regras comerciais.' }, { status: 403 });
  }

  try {
    const parsed = createRuleSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    // Validação anti-incompatibilidade do Modelo Híbrido (Seção 3 Modelo E)
    if (d.modelCode === 'hybrid' && !d.hybridFixedReais && !d.fixedAmountReais && !d.hybridPercentageRate && !d.percentageRate) {
      return NextResponse.json(
        { error: 'O Modelo Híbrido requer valor fixo e/ou percentual claramente configurados.' },
        { status: 400 }
      );
    }

    const fixedCents = d.fixedAmountReais !== undefined && d.fixedAmountReais !== null ? Math.round(d.fixedAmountReais * 100) : null;
    const hybridFixedCents =
      d.hybridFixedReais !== undefined && d.hybridFixedReais !== null ? Math.round(d.hybridFixedReais * 100) : null;

    const created = await withRlsContext(toRlsContext(session), async (client) => {
      const ins = await client.query<{ id: string }>(
        `INSERT INTO public.remuneration_rules
         (organization_id, name, description, rule_scope, participant_category, participant_id, partner_id,
          broker_profile_id, seller_id, product_id, product_category_id, operation_type, acquisition_channel,
          model_code, calculation_base, percentage_rate, fixed_amount_cents, hybrid_fixed_cents, hybrid_percentage_rate,
          periodicity, valid_from, valid_until, priority_order, incidence_conditions, cancellation_conditions,
          clawback_rules, payment_terms, status, current_version, created_by_profile_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,COALESCE($21::date, CURRENT_DATE),$22::date,$23,$24,$25,$26,$27,$28,1,$29)
         RETURNING id`,
        [
          session.organizationId,
          d.name,
          d.description ?? null,
          d.ruleScope,
          d.participantCategory ?? null,
          d.participantId ?? null,
          d.partnerId ?? null,
          d.brokerProfileId ?? null,
          d.sellerId ?? null,
          d.productId ?? null,
          d.productCategoryId ?? null,
          d.operationType,
          d.acquisitionChannel,
          d.modelCode,
          d.calculationBase,
          d.percentageRate ?? null,
          fixedCents,
          hybridFixedCents,
          d.hybridPercentageRate ?? null,
          d.periodicity,
          d.validFrom ?? null,
          d.validUntil ?? null,
          d.priorityOrder,
          d.incidenceConditions ?? null,
          d.cancellationConditions ?? null,
          d.clawbackRules ?? null,
          d.paymentTerms ?? null,
          d.status,
          session.userId,
        ]
      );
      const ruleId = ins.rows[0].id;
      const fullRule = (await client.query(`SELECT * FROM public.remuneration_rules WHERE id = $1`, [ruleId])).rows[0];

      const verIns = await client.query<{ id: string }>(
        `INSERT INTO public.remuneration_rule_versions
         (rule_id, organization_id, version_number, snapshot, change_reason, changed_by_profile_id)
         VALUES ($1,$2,1,$3::jsonb,$4,$5)
         RETURNING id`,
        [ruleId, session.organizationId, JSON.stringify(fullRule), d.reason, session.userId]
      );

      await recordFinancialAuditLog(client, {
        organizationId: session.organizationId,
        actorProfileId: session.userId,
        actorRole: session.role,
        action: 'remuneration_rule.created',
        entityType: 'remuneration_rule',
        entityId: ruleId,
        newState: fullRule,
        reason: d.reason,
        affectedParticipantId: d.participantId ?? null,
        ipAddress: meta.ipAddress,
      });

      return { id: ruleId, versionId: verIns.rows[0].id, versionNumber: 1 };
    });

    return NextResponse.json({ ok: true, ...created }, { status: 201 });
  } catch (err) {
    console.error('[api/remuneration/rules POST]', err);
    return NextResponse.json({ error: 'Erro ao criar regra de remuneração.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'remuneration.manage')) {
    return NextResponse.json({ error: 'Apenas administradores podem versionar regras comerciais.' }, { status: 403 });
  }

  try {
    const parsed = patchRuleSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const outcome = await withRlsContext(toRlsContext(session), async (client) => {
      const prevRes = await client.query(
        `SELECT * FROM public.remuneration_rules WHERE id = $1 AND organization_id = $2 LIMIT 1`,
        [d.ruleId, session.organizationId]
      );
      if (prevRes.rows.length === 0) return null;
      const prev = prevRes.rows[0];
      const nextVersion = Number(prev.current_version) + 1;

      // Verificar se existem contratos ativos vinculados a esta regra —
      // nunca altera silenciosamente condições já aceitas: cria nova versão e sinaliza necessidade de reaceite!
      const affectedContracts = await client.query<{ id: string }>(
        `SELECT id FROM public.partner_contracts
         WHERE linked_rule_id = $1 AND status = 'active'`,
        [d.ruleId]
      );

      await client.query(
        `UPDATE public.remuneration_rules
         SET name = COALESCE($2, name),
             percentage_rate = CASE WHEN $3::numeric IS NOT NULL THEN $3::numeric ELSE percentage_rate END,
             fixed_amount_cents = CASE WHEN $4::bigint IS NOT NULL THEN $4::bigint ELSE fixed_amount_cents END,
             hybrid_fixed_cents = CASE WHEN $5::bigint IS NOT NULL THEN $5::bigint ELSE hybrid_fixed_cents END,
             hybrid_percentage_rate = CASE WHEN $6::numeric IS NOT NULL THEN $6::numeric ELSE hybrid_percentage_rate END,
             calculation_base = COALESCE($7, calculation_base),
             valid_until = CASE WHEN $8::text IS NOT NULL THEN $8::date ELSE valid_until END,
             priority_order = COALESCE($9, priority_order),
             status = COALESCE($10, status),
             payment_terms = COALESCE($11, payment_terms),
             clawback_rules = COALESCE($12, clawback_rules),
             cancellation_conditions = COALESCE($13, cancellation_conditions),
             current_version = $14
         WHERE id = $1`,
        [
          d.ruleId,
          d.name ?? null,
          d.percentageRate ?? null,
          d.fixedAmountReais !== undefined && d.fixedAmountReais !== null ? Math.round(d.fixedAmountReais * 100) : null,
          d.hybridFixedReais !== undefined && d.hybridFixedReais !== null ? Math.round(d.hybridFixedReais * 100) : null,
          d.hybridPercentageRate ?? null,
          d.calculationBase ?? null,
          d.validUntil ?? null,
          d.priorityOrder ?? null,
          d.status ?? null,
          d.paymentTerms ?? null,
          d.clawbackRules ?? null,
          d.cancellationConditions ?? null,
          nextVersion,
        ]
      );

      const updated = (await client.query(`SELECT * FROM public.remuneration_rules WHERE id = $1`, [d.ruleId])).rows[0];

      const verIns = await client.query<{ id: string }>(
        `INSERT INTO public.remuneration_rule_versions
         (rule_id, organization_id, version_number, snapshot, change_reason, changed_by_profile_id)
         VALUES ($1,$2,$3,$4::jsonb,$5,$6)
         RETURNING id`,
        [d.ruleId, session.organizationId, nextVersion, JSON.stringify(updated), d.changeReason, session.userId]
      );

      await recordFinancialAuditLog(client, {
        organizationId: session.organizationId,
        actorProfileId: session.userId,
        actorRole: session.role,
        action: 'remuneration_rule.versioned',
        entityType: 'remuneration_rule',
        entityId: d.ruleId,
        previousState: prev,
        newState: updated,
        reason: d.changeReason,
        affectedParticipantId: updated.participant_id ?? null,
        ipAddress: meta.ipAddress,
      });

      return {
        id: d.ruleId,
        versionNumber: nextVersion,
        versionId: verIns.rows[0].id,
        affectedActiveContractsCount: affectedContracts.rows.length,
        note:
          affectedContracts.rows.length > 0
            ? 'Nova versão criada sem retroagir sobre operações concluídas. Contratos ativos vinculados preservam sua versão anterior até novo aceite formal.'
            : 'Nova versão registrada na trilha imutável.',
      };
    });

    if (!outcome) return NextResponse.json({ error: 'Regra não encontrada.' }, { status: 404 });
    return NextResponse.json({ ok: true, ...outcome });
  } catch (err) {
    console.error('[api/remuneration/rules PATCH]', err);
    return NextResponse.json({ error: 'Erro ao versionar regra de remuneração.' }, { status: 500 });
  }
}
