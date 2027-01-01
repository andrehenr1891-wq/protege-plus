import type { PoolClient } from 'pg';
import { recordFinancialAuditLog } from './audit';
import { assertActiveCommercialContract, CALCULATION_BASE_LABELS } from './contracts';

export interface RemunerationRuleRow {
  id: string;
  organization_id: string;
  name: string;
  rule_scope: 'participant' | 'partner' | 'product' | 'category';
  participant_category: string | null;
  participant_id: string | null;
  partner_id: string | null;
  broker_profile_id: string | null;
  seller_id: string | null;
  product_id: string | null;
  product_category_id: string | null;
  operation_type: string;
  acquisition_channel: string;
  model_code:
    | 'percent_received_remuneration'
    | 'fixed_per_operation'
    | 'percent_on_sale'
    | 'monthly_license'
    | 'hybrid'
    | 'custom_agreement';
  calculation_base:
    | 'distributor_remuneration'
    | 'authorized_contract_base'
    | 'insurance_premium'
    | 'consortium_credit'
    | 'sale_total'
    | 'fixed_fee';
  percentage_rate: string | null;
  fixed_amount_cents: string | null;
  hybrid_fixed_cents: string | null;
  hybrid_percentage_rate: string | null;
  periodicity: string;
  valid_from: string;
  valid_until: string | null;
  priority_order: number;
  current_version: number;
  status: string;
}

export interface RuleResolutionInput {
  organizationId: string;
  participantCategory?: string | null;
  participantId?: string | null;
  partnerId?: string | null;
  brokerProfileId?: string | null;
  sellerId?: string | null;
  productId?: string | null;
  productCategoryId?: string | null;
  operationType?: string;
  acquisitionChannel?: string;
  asOfDate?: Date;
}

export type RuleResolutionResult =
  | {
      status: 'resolved';
      rule: RemunerationRuleRow;
      ruleVersionId: string | null;
      matchedScope: 'participant' | 'partner' | 'product' | 'category';
    }
  | {
      status: 'conflict';
      matchedScope: 'participant' | 'partner' | 'product' | 'category';
      conflictingRules: Array<{ id: string; name: string; priority_order: number; model_code: string }>;
      message: string;
    }
  | {
      status: 'not_found';
      message: string;
    };

const SCOPE_ORDER: Array<'participant' | 'partner' | 'product' | 'category'> = [
  'participant',
  'partner',
  'product',
  'category',
];

/**
 * Resolve a regra de remuneração aplicável respeitando rigorosamente a hierarquia (Seção 4):
 * 1. Acordo específico do participante (participant)
 * 2. Acordo específico do parceiro (partner)
 * 3. Acordo específico do produto (product)
 * 4. Regra geral da categoria (category)
 *
 * Se houver 2+ regras empatadas no mesmo nível de especificidade e mesma prioridade,
 * bloqueia o cálculo automático e solicita intervenção administrativa.
 */
export async function resolveApplicableRule(
  client: PoolClient,
  input: RuleResolutionInput
): Promise<RuleResolutionResult> {
  const refDate = (input.asOfDate ?? new Date()).toISOString().slice(0, 10);
  const opType = input.operationType || 'all';
  const channel = input.acquisitionChannel || 'all';

  const { rows } = await client.query<RemunerationRuleRow>(
    `SELECT *
     FROM public.remuneration_rules
     WHERE organization_id = $1
       AND status = 'active'
       AND valid_from <= $2::date
       AND (valid_until IS NULL OR valid_until >= $2::date)
       AND (operation_type = 'all' OR operation_type = $3)
       AND (acquisition_channel = 'all' OR acquisition_channel = $4)
     ORDER BY priority_order ASC, created_at DESC`,
    [input.organizationId, refDate, opType, channel]
  );

  for (const scope of SCOPE_ORDER) {
    const candidates = rows.filter((r) => {
      if (r.rule_scope !== scope) return false;

      // Restrições adicionais opcionais se presentes na regra
      if (r.product_id && input.productId && r.product_id !== input.productId) return false;
      if (r.product_category_id && input.productCategoryId && r.product_category_id !== input.productCategoryId) return false;

      if (scope === 'participant') {
        const matchParticipant = Boolean(input.participantId && r.participant_id === input.participantId);
        const matchBroker = Boolean(input.brokerProfileId && r.broker_profile_id === input.brokerProfileId);
        const matchSeller = Boolean(input.sellerId && r.seller_id === input.sellerId);
        return matchParticipant || matchBroker || matchSeller;
      }
      if (scope === 'partner') {
        return Boolean(input.partnerId && r.partner_id === input.partnerId);
      }
      if (scope === 'product') {
        const matchProd = Boolean(input.productId && r.product_id === input.productId);
        const matchCat = Boolean(input.productCategoryId && !r.product_id && r.product_category_id === input.productCategoryId);
        return matchProd || matchCat;
      }
      // scope === 'category'
      if (r.participant_category && input.participantCategory && r.participant_category !== input.participantCategory) {
        return false;
      }
      if (r.product_category_id && input.productCategoryId && r.product_category_id !== input.productCategoryId) {
        return false;
      }
      return true;
    });

    if (candidates.length === 0) continue;

    // Prioriza canal/operação mais específicos antes de verificar conflito
    const specificityScore = (r: RemunerationRuleRow) =>
      (r.acquisition_channel !== 'all' ? 2 : 0) + (r.operation_type !== 'all' ? 1 : 0);

    candidates.sort((a, b) => {
      const scoreDiff = specificityScore(b) - specificityScore(a);
      if (scoreDiff !== 0) return scoreDiff;
      return a.priority_order - b.priority_order;
    });

    const top = candidates[0];
    const topScore = specificityScore(top);
    const tied = candidates.filter(
      (c) => specificityScore(c) === topScore && c.priority_order === top.priority_order
    );

    if (tied.length > 1) {
      return {
        status: 'conflict',
        matchedScope: scope,
        conflictingRules: tied.map((c) => ({
          id: c.id,
          name: c.name,
          priority_order: c.priority_order,
          model_code: c.model_code,
        })),
        message: `Conflito detectado: ${tied.length} regras ativas no nível "${scope}" com mesma prioridade (${top.priority_order}). Cálculo automático bloqueado para intervenção administrativa.`,
      };
    }

    const verRes = await client.query<{ id: string }>(
      `SELECT id FROM public.remuneration_rule_versions
       WHERE rule_id = $1 ORDER BY version_number DESC LIMIT 1`,
      [top.id]
    );

    return {
      status: 'resolved',
      rule: top,
      ruleVersionId: verRes.rows[0]?.id ?? null,
      matchedScope: scope,
    };
  }

  return {
    status: 'not_found',
    message: 'Nenhuma regra de remuneração ativa encontrada para os parâmetros informados.',
  };
}

export interface FinancialAmountsInput {
  saleTotalCents?: number;
  premiumCents?: number;
  consortiumCreditCents?: number;
  distributorRemunerationCents?: number;
  authorizedBaseOverrideCents?: number;
}

export interface ComputedRemuneration {
  authorizedBaseCents: number;
  platformAmountCents: number;
  participantAmountCents: number;
  formulaExpression: string;
  formulaInputs: Record<string, unknown>;
}

/**
 * Executa o cálculo determinístico em centavos inteiros (sem erro de ponto flutuante)
 * para todos os 6 modelos (A, B, C, D, E e F), respeitando rigorosamente a base de cálculo autorizada.
 */
export function computeRemunerationAmounts(
  rule: Pick<
    RemunerationRuleRow,
    | 'model_code'
    | 'calculation_base'
    | 'percentage_rate'
    | 'fixed_amount_cents'
    | 'hybrid_fixed_cents'
    | 'hybrid_percentage_rate'
  >,
  input: FinancialAmountsInput
): ComputedRemuneration {
  const saleTotal = Math.max(0, Math.round(input.saleTotalCents ?? 0));
  const premium = Math.max(0, Math.round(input.premiumCents ?? 0));
  const consortiumCredit = Math.max(0, Math.round(input.consortiumCreditCents ?? 0));
  const distributorRem = Math.max(0, Math.round(input.distributorRemunerationCents ?? 0));

  // Seleção explícita da base autorizada — nunca usa carta de crédito ou total da apólice automaticamente
  let authorizedBaseCents = 0;
  switch (rule.calculation_base) {
    case 'distributor_remuneration':
      authorizedBaseCents = distributorRem;
      break;
    case 'authorized_contract_base':
      authorizedBaseCents = Math.max(
        0,
        Math.round(input.authorizedBaseOverrideCents ?? (distributorRem > 0 ? distributorRem : premium))
      );
      break;
    case 'insurance_premium':
      authorizedBaseCents = premium;
      break;
    case 'consortium_credit':
      authorizedBaseCents = consortiumCredit;
      break;
    case 'sale_total':
      authorizedBaseCents = saleTotal;
      break;
    case 'fixed_fee':
      authorizedBaseCents = 0;
      break;
  }

  const pct = rule.percentage_rate !== null && rule.percentage_rate !== undefined ? Number(rule.percentage_rate) : 0;
  const fixed = rule.fixed_amount_cents !== null && rule.fixed_amount_cents !== undefined ? Number(rule.fixed_amount_cents) : 0;
  const hFixed = rule.hybrid_fixed_cents !== null && rule.hybrid_fixed_cents !== undefined ? Number(rule.hybrid_fixed_cents) : fixed;
  const hPct = rule.hybrid_percentage_rate !== null && rule.hybrid_percentage_rate !== undefined ? Number(rule.hybrid_percentage_rate) : pct;

  let platformAmountCents = 0;
  let participantAmountCents = 0;
  let formulaExpression = '';

  switch (rule.model_code) {
    case 'percent_received_remuneration': {
      // Modelo A
      platformAmountCents = Math.round((authorizedBaseCents * pct) / 100);
      participantAmountCents = Math.max(0, authorizedBaseCents - platformAmountCents);
      formulaExpression = `Modelo A: plataforma = round(${authorizedBaseCents} * ${pct}% ) = ${platformAmountCents}c; participante = ${authorizedBaseCents} - ${platformAmountCents} = ${participantAmountCents}c`;
      break;
    }
    case 'fixed_per_operation': {
      // Modelo B
      platformAmountCents = Math.round(fixed);
      participantAmountCents = distributorRem > 0 ? Math.max(0, distributorRem - platformAmountCents) : 0;
      formulaExpression = `Modelo B: tarifa fixa operacional = ${platformAmountCents}c; saldo participante = max(0, ${distributorRem} - ${platformAmountCents}) = ${participantAmountCents}c`;
      break;
    }
    case 'percent_on_sale': {
      // Modelo C
      platformAmountCents = Math.round((authorizedBaseCents * pct) / 100);
      participantAmountCents = distributorRem > 0 ? Math.max(0, distributorRem - platformAmountCents) : 0;
      formulaExpression = `Modelo C (${rule.calculation_base}): plataforma = round(${authorizedBaseCents} * ${pct}%) = ${platformAmountCents}c`;
      break;
    }
    case 'monthly_license': {
      // Modelo D
      platformAmountCents = Math.round(fixed);
      participantAmountCents = 0;
      formulaExpression = `Modelo D: licença recorrente tecnológica = ${platformAmountCents}c`;
      break;
    }
    case 'hybrid': {
      // Modelo E
      const variablePart = Math.round((authorizedBaseCents * hPct) / 100);
      platformAmountCents = Math.round(hFixed) + variablePart;
      participantAmountCents = distributorRem > 0 ? Math.max(0, distributorRem - platformAmountCents) : 0;
      formulaExpression = `Modelo E (Híbrido): fixo(${Math.round(hFixed)}c) + round(${authorizedBaseCents} * ${hPct}% = ${variablePart}c) = ${platformAmountCents}c; participante = ${participantAmountCents}c`;
      break;
    }
    case 'custom_agreement':
    default: {
      const baseFixed = Math.round(hFixed || fixed || 0);
      const basePct = hPct || pct || 0;
      const variablePart = basePct > 0 ? Math.round((authorizedBaseCents * basePct) / 100) : 0;
      platformAmountCents = baseFixed + variablePart;
      participantAmountCents = distributorRem > 0 ? Math.max(0, distributorRem - platformAmountCents) : 0;
      formulaExpression = `Modelo F (Personalizado): fixo(${baseFixed}c) + round(${authorizedBaseCents} * ${basePct}% = ${variablePart}c) = ${platformAmountCents}c`;
      break;
    }
  }

  return {
    authorizedBaseCents,
    platformAmountCents,
    participantAmountCents,
    formulaExpression,
    formulaInputs: {
      modelCode: rule.model_code,
      calculationBase: rule.calculation_base,
      calculationBaseLabel: CALCULATION_BASE_LABELS[rule.calculation_base] || rule.calculation_base,
      saleTotalCents: saleTotal,
      premiumCents: premium,
      consortiumCreditCents: consortiumCredit,
      distributorRemunerationCents: distributorRem,
      authorizedBaseCents,
      percentageRate: pct,
      fixedAmountCents: fixed,
      hybridFixedCents: hFixed,
      hybridPercentageRate: hPct,
    },
  };
}

export interface CalculateOperationParams extends RuleResolutionInput, FinancialAmountsInput {
  operationKey: string;
  contractId?: string | null;
  proposalId?: string | null;
  quoteRequestId?: string | null;
  partnerContractId?: string | null;
  requireActiveContract?: boolean;
  explicitRuleId?: string | null; // Para resolução administrativa explícita de conflito
  initialStatus?: 'prevista' | 'calculada';
  actorProfileId?: string | null;
  actorRole: string;
  ipAddress?: string | null;
  isDemo?: boolean;
}

export interface CalculateOperationOutcome {
  ok: boolean;
  idempotentReplay?: boolean;
  blocked?: boolean;
  blockCode?: string;
  message?: string;
  calculationId?: string;
  status?: string;
  platformAmountCents?: number;
  participantAmountCents?: number;
  ruleId?: string | null;
  ruleVersionId?: string | null;
  formulaExpression?: string;
  conflictingRules?: Array<{ id: string; name: string; priority_order: number; model_code: string }>;
}

/**
 * REVENUE ENGINE — Serviço central idempotente de cálculo e registro de remuneração (Seção 6).
 */
export async function calculateRemunerationForOperation(
  client: PoolClient,
  params: CalculateOperationParams
): Promise<CalculateOperationOutcome> {
  // 1. Idempotência por operation_key (nunca duplica lançamento)
  const existing = await client.query<{
    id: string;
    status: string;
    platform_amount_cents: string;
    participant_amount_cents: string;
    rule_id: string | null;
    rule_version_id: string | null;
    formula_expression: string;
  }>(
    `SELECT id, status, platform_amount_cents, participant_amount_cents, rule_id, rule_version_id, formula_expression
     FROM public.remuneration_calculations
     WHERE operation_key = $1 LIMIT 1`,
    [params.operationKey]
  );

  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    return {
      ok: true,
      idempotentReplay: true,
      calculationId: row.id,
      status: row.status,
      platformAmountCents: Number(row.platform_amount_cents),
      participantAmountCents: Number(row.participant_amount_cents),
      ruleId: row.rule_id,
      ruleVersionId: row.rule_version_id,
      formulaExpression: row.formula_expression,
      message: 'Operação já calculada anteriormente (idempotência preservada sem duplicidade).',
    };
  }

  // 2. Verificação de contrato comercial ativo e aceito (Seção 5 Etapa 6)
  let contractGate = await assertActiveCommercialContract(client, {
    organizationId: params.organizationId,
    participantId: params.participantId,
    partnerId: params.partnerId,
    sellerId: params.sellerId,
    partnerContractId: params.partnerContractId,
  });

  if (params.requireActiveContract && !contractGate.allowed) {
    await recordFinancialAuditLog(client, {
      organizationId: params.organizationId,
      actorProfileId: params.actorProfileId,
      actorRole: params.actorRole,
      action: 'revenue_engine.blocked_contract_inactive',
      entityType: 'partner_contract',
      entityId: contractGate.partnerContractId ?? params.operationKey,
      newState: { operationKey: params.operationKey, code: contractGate.code },
      reason: contractGate.reason,
      relatedContractId: contractGate.partnerContractId ?? null,
      affectedParticipantId: params.participantId ?? null,
      relatedOperationId: params.operationKey,
      ipAddress: params.ipAddress,
    });
    return {
      ok: false,
      blocked: true,
      blockCode: contractGate.code,
      message: contractGate.reason,
    };
  }

  if (!contractGate.allowed) {
    contractGate = { allowed: false };
  }

  // 3. Resolução da regra aplicável (ou regra explícita escolhida em resolução de conflito)
  let resolvedRule: RemunerationRuleRow | null = null;
  let ruleVersionId: string | null = null;
  let matchedScope = 'explicit';

  if (params.explicitRuleId) {
    const rRes = await client.query<RemunerationRuleRow>(
      `SELECT * FROM public.remuneration_rules WHERE id = $1 AND organization_id = $2 LIMIT 1`,
      [params.explicitRuleId, params.organizationId]
    );
    if (rRes.rows.length === 0) {
      return { ok: false, blocked: true, blockCode: 'RULE_NOT_FOUND', message: 'Regra explícita não encontrada.' };
    }
    resolvedRule = rRes.rows[0];
    const ver = await client.query<{ id: string }>(
      `SELECT id FROM public.remuneration_rule_versions WHERE rule_id = $1 ORDER BY version_number DESC LIMIT 1`,
      [resolvedRule.id]
    );
    ruleVersionId = ver.rows[0]?.id ?? null;
  } else {
    const resolution = await resolveApplicableRule(client, params);

    if (resolution.status === 'conflict') {
      // Registra bloqueio por conflito para intervenção administrativa
      const blk = await client.query<{ id: string }>(
        `INSERT INTO public.remuneration_calculations
         (organization_id, operation_key, contract_id, proposal_id, quote_request_id,
          participant_id, partner_id, seller_id, broker_profile_id, product_id, product_category_id,
          operation_type, acquisition_channel, partner_contract_id, contract_version_id, contract_acceptance_id,
          model_code, calculation_base, sale_total_cents, premium_cents, consortium_credit_cents,
          distributor_remuneration_cents, authorized_base_cents, platform_amount_cents, participant_amount_cents,
          formula_expression, formula_inputs, status, conflict_details, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'custom_agreement','authorized_contract_base',$17,$18,$19,$20,0,0,0,'BLOQUEADO POR CONFLITO DE REGRAS',$21::jsonb,'conflict_blocked',$22::jsonb,$23)
         RETURNING id`,
        [
          params.organizationId,
          params.operationKey,
          params.contractId ?? null,
          params.proposalId ?? null,
          params.quoteRequestId ?? null,
          params.participantId ?? null,
          params.partnerId ?? null,
          params.sellerId ?? null,
          params.brokerProfileId ?? null,
          params.productId ?? null,
          params.productCategoryId ?? null,
          params.operationType || 'seguro_novo',
          params.acquisitionChannel || 'organico',
          contractGate.partnerContractId ?? null,
          contractGate.contractVersionId ?? null,
          contractGate.contractAcceptanceId ?? null,
          params.saleTotalCents ?? 0,
          params.premiumCents ?? 0,
          params.consortiumCreditCents ?? 0,
          params.distributorRemunerationCents ?? 0,
          JSON.stringify({ matchedScope: resolution.matchedScope }),
          JSON.stringify({ message: resolution.message, conflictingRules: resolution.conflictingRules }),
          params.isDemo ?? false,
        ]
      );

      await recordFinancialAuditLog(client, {
        organizationId: params.organizationId,
        actorProfileId: params.actorProfileId,
        actorRole: params.actorRole,
        action: 'revenue_engine.conflict_blocked',
        entityType: 'remuneration_calculation',
        entityId: blk.rows[0].id,
        newState: { operationKey: params.operationKey, conflictingRules: resolution.conflictingRules },
        reason: resolution.message,
        relatedContractId: contractGate.partnerContractId ?? null,
        affectedParticipantId: params.participantId ?? null,
        relatedOperationId: params.operationKey,
        ipAddress: params.ipAddress,
      });

      return {
        ok: false,
        blocked: true,
        blockCode: 'RULE_CONFLICT',
        calculationId: blk.rows[0].id,
        status: 'conflict_blocked',
        conflictingRules: resolution.conflictingRules,
        message: resolution.message,
      };
    }

    if (resolution.status === 'not_found') {
      return {
        ok: false,
        blocked: true,
        blockCode: 'NO_APPLICABLE_RULE',
        message: resolution.message,
      };
    }

    resolvedRule = resolution.rule;
    ruleVersionId = resolution.ruleVersionId;
    matchedScope = resolution.matchedScope;
  }

  // 4. Cálculo determinístico + persistência imutável da fórmula e versão
  const computed = computeRemunerationAmounts(resolvedRule, params);
  const initialStatus = params.initialStatus ?? 'calculada';

  const calcIns = await client.query<{ id: string }>(
    `INSERT INTO public.remuneration_calculations
     (organization_id, operation_key, contract_id, proposal_id, quote_request_id,
      participant_id, partner_id, seller_id, broker_profile_id, product_id, product_category_id,
      operation_type, acquisition_channel, rule_id, rule_version_id,
      partner_contract_id, contract_version_id, contract_acceptance_id,
      model_code, calculation_base, sale_total_cents, premium_cents, consortium_credit_cents,
      distributor_remuneration_cents, authorized_base_cents, platform_amount_cents, participant_amount_cents,
      formula_expression, formula_inputs, status, is_demo)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29::jsonb,$30,$31)
     RETURNING id`,
    [
      params.organizationId,
      params.operationKey,
      params.contractId ?? null,
      params.proposalId ?? null,
      params.quoteRequestId ?? null,
      params.participantId ?? null,
      params.partnerId ?? null,
      params.sellerId ?? null,
      params.brokerProfileId ?? null,
      params.productId ?? null,
      params.productCategoryId ?? null,
      params.operationType || 'seguro_novo',
      params.acquisitionChannel || 'organico',
      resolvedRule.id,
      ruleVersionId,
      contractGate.partnerContractId ?? null,
      contractGate.contractVersionId ?? null,
      contractGate.contractAcceptanceId ?? null,
      resolvedRule.model_code,
      resolvedRule.calculation_base,
      Math.max(0, Math.round(params.saleTotalCents ?? 0)),
      Math.max(0, Math.round(params.premiumCents ?? 0)),
      Math.max(0, Math.round(params.consortiumCreditCents ?? 0)),
      Math.max(0, Math.round(params.distributorRemunerationCents ?? 0)),
      computed.authorizedBaseCents,
      computed.platformAmountCents,
      computed.participantAmountCents,
      computed.formulaExpression,
      JSON.stringify({ ...computed.formulaInputs, matchedScope, ruleVersion: resolvedRule.current_version }),
      initialStatus,
      params.isDemo ?? false,
    ]
  );

  const calculationId = calcIns.rows[0].id;

  await client.query(
    `INSERT INTO public.remuneration_transactions
     (organization_id, calculation_id, partner_id, seller_id, profile_id, idempotency_key,
      transaction_type, amount_cents, direction, reference_code, notes, actor_profile_id)
     VALUES ($1,$2,$3,$4,$5,$6,'accrual',$7,'credit',$8,$9,$10)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [
      params.organizationId,
      calculationId,
      params.partnerId ?? null,
      params.sellerId ?? null,
      params.brokerProfileId ?? null,
      `calc:${params.operationKey}:accrual`,
      computed.platformAmountCents,
      params.operationKey,
      `Apuração automática via regra "${resolvedRule.name}" (v${resolvedRule.current_version}, nível ${matchedScope})`,
      params.actorProfileId ?? null,
    ]
  );

  await recordFinancialAuditLog(client, {
    organizationId: params.organizationId,
    actorProfileId: params.actorProfileId,
    actorRole: params.actorRole,
    action: 'revenue_engine.calculated',
    entityType: 'remuneration_calculation',
    entityId: calculationId,
    newState: {
      operationKey: params.operationKey,
      ruleId: resolvedRule.id,
      ruleName: resolvedRule.name,
      ruleVersion: resolvedRule.current_version,
      matchedScope,
      modelCode: resolvedRule.model_code,
      calculationBase: resolvedRule.calculation_base,
      platformAmountCents: computed.platformAmountCents,
      participantAmountCents: computed.participantAmountCents,
      status: initialStatus,
    },
    reason: computed.formulaExpression,
    relatedContractId: contractGate.partnerContractId ?? null,
    affectedParticipantId: params.participantId ?? null,
    relatedOperationId: params.operationKey,
    ipAddress: params.ipAddress,
  });

  return {
    ok: true,
    calculationId,
    status: initialStatus,
    platformAmountCents: computed.platformAmountCents,
    participantAmountCents: computed.participantAmountCents,
    ruleId: resolvedRule.id,
    ruleVersionId,
    formulaExpression: computed.formulaExpression,
  };
}

export type CalculationAction =
  | 'approve'
  | 'invoice'
  | 'record_receipt'
  | 'mark_available'
  | 'mark_paid'
  | 'clawback'
  | 'cancel'
  | 'manual_adjustment';

/**
 * Executa transições auditadas dos 8 estados do Revenue Engine, tratando
 * pagamentos parciais, cancelamentos, estornos e ajustes manuais com idempotência.
 */
export async function applyCalculationLifecycleAction(
  client: PoolClient,
  params: {
    organizationId: string;
    calculationId: string;
    action: CalculationAction;
    amountCents?: number;
    deltaParticipantCents?: number;
    referenceCode?: string;
    reason: string;
    idempotencyKey?: string;
    actorProfileId: string;
    actorRole: string;
    ipAddress?: string | null;
  }
): Promise<{ ok: boolean; error?: string; status?: string; receivedAmountCents?: number; reversedAmountCents?: number }> {
  const { rows } = await client.query<{
    id: string;
    operation_key: string;
    partner_id: string | null;
    seller_id: string | null;
    broker_profile_id: string | null;
    participant_id: string | null;
    partner_contract_id: string | null;
    platform_amount_cents: string;
    participant_amount_cents: string;
    received_amount_cents: string;
    paid_amount_cents: string;
    reversed_amount_cents: string;
    status: string;
  }>(
    `SELECT * FROM public.remuneration_calculations WHERE id = $1 AND organization_id = $2 LIMIT 1`,
    [params.calculationId, params.organizationId]
  );

  if (rows.length === 0) return { ok: false, error: 'Lançamento de remuneração não encontrado.' };
  const calc = rows[0];
  const prevState = {
    status: calc.status,
    platformAmountCents: Number(calc.platform_amount_cents),
    participantAmountCents: Number(calc.participant_amount_cents),
    receivedAmountCents: Number(calc.received_amount_cents),
    reversedAmountCents: Number(calc.reversed_amount_cents),
  };

  const txKey = params.idempotencyKey || `${calc.id}:${params.action}:${Date.now()}`;
  let nextStatus = calc.status;
  let newReceived = Number(calc.received_amount_cents);
  let newPaid = Number(calc.paid_amount_cents);
  let newReversed = Number(calc.reversed_amount_cents);
  let newPlatform = Number(calc.platform_amount_cents);
  let newParticipant = Number(calc.participant_amount_cents);

  switch (params.action) {
    case 'approve':
      if (!['prevista', 'calculada'].includes(calc.status)) {
        return { ok: false, error: `Não é possível aprovar lançamento no status "${calc.status}".` };
      }
      nextStatus = 'aprovada';
      await client.query(`UPDATE public.remuneration_calculations SET status = 'aprovada' WHERE id = $1`, [calc.id]);
      await client.query(
        `INSERT INTO public.remuneration_transactions
         (organization_id, calculation_id, partner_id, seller_id, profile_id, idempotency_key, transaction_type, amount_cents, direction, reference_code, notes, actor_profile_id)
         VALUES ($1,$2,$3,$4,$5,$6,'approval',$7,'credit',$8,$9,$10) ON CONFLICT (idempotency_key) DO NOTHING`,
        [params.organizationId, calc.id, calc.partner_id, calc.seller_id, calc.broker_profile_id, txKey, newPlatform, params.referenceCode ?? null, params.reason, params.actorProfileId]
      );
      break;

    case 'invoice':
      if (!['aprovada', 'calculada'].includes(calc.status)) {
        return { ok: false, error: `Lançamento precisa estar aprovado antes de faturar (atual: "${calc.status}").` };
      }
      nextStatus = 'faturada';
      await client.query(`UPDATE public.remuneration_calculations SET status = 'faturada', invoiced_at = NOW() WHERE id = $1`, [calc.id]);
      await client.query(
        `INSERT INTO public.remuneration_transactions
         (organization_id, calculation_id, partner_id, seller_id, profile_id, idempotency_key, transaction_type, amount_cents, direction, reference_code, notes, actor_profile_id)
         VALUES ($1,$2,$3,$4,$5,$6,'invoice',$7,'credit',$8,$9,$10) ON CONFLICT (idempotency_key) DO NOTHING`,
        [params.organizationId, calc.id, calc.partner_id, calc.seller_id, calc.broker_profile_id, txKey, newPlatform, params.referenceCode ?? null, params.reason, params.actorProfileId]
      );
      break;

    case 'record_receipt': {
      // Suporta recebimento parcial ou integral — nunca libera antes do recebimento efetivo!
      const incoming = Math.max(1, Math.round(params.amountCents ?? newPlatform - newReceived));
      newReceived = Math.min(newPlatform, newReceived + incoming);
      const isFull = newReceived >= newPlatform;
      nextStatus = isFull ? 'recebida' : calc.status === 'prevista' || calc.status === 'calculada' ? 'aprovada' : calc.status;
      await client.query(
        `UPDATE public.remuneration_calculations
         SET received_amount_cents = $2, status = $3, received_at = CASE WHEN $4 THEN NOW() ELSE received_at END
         WHERE id = $1`,
        [calc.id, newReceived, nextStatus, isFull]
      );
      await client.query(
        `INSERT INTO public.remuneration_transactions
         (organization_id, calculation_id, partner_id, seller_id, profile_id, idempotency_key, transaction_type, amount_cents, direction, reference_code, notes, actor_profile_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'credit',$9,$10,$11) ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          params.organizationId, calc.id, calc.partner_id, calc.seller_id, calc.broker_profile_id, txKey,
          isFull ? 'full_receipt' : 'partial_receipt', incoming, params.referenceCode ?? null, params.reason, params.actorProfileId,
        ]
      );
      break;
    }

    case 'mark_available':
      if (calc.status !== 'recebida' && newReceived <= 0) {
        return { ok: false, error: 'Somente valores com recebimento confirmado podem se tornar saldo disponível.' };
      }
      nextStatus = 'disponivel';
      await client.query(`UPDATE public.remuneration_calculations SET status = 'disponivel', available_at = NOW() WHERE id = $1`, [calc.id]);
      await client.query(
        `INSERT INTO public.remuneration_transactions
         (organization_id, calculation_id, partner_id, seller_id, profile_id, idempotency_key, transaction_type, amount_cents, direction, reference_code, notes, actor_profile_id)
         VALUES ($1,$2,$3,$4,$5,$6,'release_available',$7,'credit',$8,$9,$10) ON CONFLICT (idempotency_key) DO NOTHING`,
        [params.organizationId, calc.id, calc.partner_id, calc.seller_id, calc.broker_profile_id, txKey, newReceived || newPlatform, params.referenceCode ?? null, params.reason, params.actorProfileId]
      );
      break;

    case 'mark_paid': {
      const payAmt = Math.max(1, Math.round(params.amountCents ?? newPlatform));
      newPaid += payAmt;
      nextStatus = 'paga';
      await client.query(
        `UPDATE public.remuneration_calculations SET status = 'paga', paid_amount_cents = $2, paid_at = NOW() WHERE id = $1`,
        [calc.id, newPaid]
      );
      await client.query(
        `INSERT INTO public.remuneration_transactions
         (organization_id, calculation_id, partner_id, seller_id, profile_id, idempotency_key, transaction_type, amount_cents, direction, reference_code, notes, actor_profile_id)
         VALUES ($1,$2,$3,$4,$5,$6,'payout_settlement',$7,'debit',$8,$9,$10) ON CONFLICT (idempotency_key) DO NOTHING`,
        [params.organizationId, calc.id, calc.partner_id, calc.seller_id, calc.broker_profile_id, txKey, payAmt, params.referenceCode ?? null, params.reason, params.actorProfileId]
      );
      break;
    }

    case 'clawback':
    case 'cancel': {
      const revAmt = Math.max(1, Math.round(params.amountCents ?? newPlatform));
      newReversed = Math.min(newPlatform, newReversed + revAmt);
      const isFullRev = newReversed >= newPlatform || params.action === 'cancel';
      nextStatus = 'estornada';
      await client.query(
        `UPDATE public.remuneration_calculations SET status = 'estornada', reversed_amount_cents = $2, reversed_at = NOW() WHERE id = $1`,
        [calc.id, isFullRev ? newPlatform : newReversed]
      );
      await client.query(
        `INSERT INTO public.remuneration_adjustments
         (organization_id, calculation_id, partner_id, seller_id, adjustment_type, delta_platform_cents, delta_participant_cents, reason, status, requested_by_profile_id, approved_by_profile_id, approved_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'applied',$9,$9,NOW())`,
        [
          params.organizationId, calc.id, calc.partner_id, calc.seller_id,
          params.action === 'cancel' ? 'cancellation' : 'clawback',
          -revAmt,
          -(params.deltaParticipantCents ?? 0),
          params.reason,
          params.actorProfileId,
        ]
      );
      await client.query(
        `INSERT INTO public.remuneration_transactions
         (organization_id, calculation_id, partner_id, seller_id, profile_id, idempotency_key, transaction_type, amount_cents, direction, reference_code, notes, actor_profile_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'debit',$9,$10,$11) ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          params.organizationId, calc.id, calc.partner_id, calc.seller_id, calc.broker_profile_id, txKey,
          params.action === 'cancel' ? 'cancellation' : isFullRev ? 'full_clawback' : 'partial_clawback',
          revAmt, params.referenceCode ?? null, params.reason, params.actorProfileId,
        ]
      );
      break;
    }

    case 'manual_adjustment': {
      const deltaPlat = Math.round(params.amountCents ?? 0);
      const deltaPart = Math.round(params.deltaParticipantCents ?? 0);
      newPlatform = Math.max(0, newPlatform + deltaPlat);
      newParticipant = Math.max(0, newParticipant + deltaPart);
      await client.query(
        `UPDATE public.remuneration_calculations SET platform_amount_cents = $2, participant_amount_cents = $3 WHERE id = $1`,
        [calc.id, newPlatform, newParticipant]
      );
      await client.query(
        `INSERT INTO public.remuneration_adjustments
         (organization_id, calculation_id, partner_id, seller_id, adjustment_type, delta_platform_cents, delta_participant_cents, reason, status, requested_by_profile_id, approved_by_profile_id, approved_at)
         VALUES ($1,$2,$3,$4,'manual_override',$5,$6,$7,'applied',$8,$8,NOW())`,
        [params.organizationId, calc.id, calc.partner_id, calc.seller_id, deltaPlat, deltaPart, params.reason, params.actorProfileId]
      );
      await client.query(
        `INSERT INTO public.remuneration_transactions
         (organization_id, calculation_id, partner_id, seller_id, profile_id, idempotency_key, transaction_type, amount_cents, direction, reference_code, notes, actor_profile_id)
         VALUES ($1,$2,$3,$4,$5,$6,'manual_adjustment',$7,$8,$9,$10,$11) ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          params.organizationId, calc.id, calc.partner_id, calc.seller_id, calc.broker_profile_id, txKey,
          Math.abs(deltaPlat), deltaPlat >= 0 ? 'credit' : 'debit', params.referenceCode ?? null, params.reason, params.actorProfileId,
        ]
      );
      break;
    }
  }

  await recordFinancialAuditLog(client, {
    organizationId: params.organizationId,
    actorProfileId: params.actorProfileId,
    actorRole: params.actorRole,
    action: `revenue_engine.${params.action}`,
    entityType: 'remuneration_calculation',
    entityId: calc.id,
    previousState: prevState,
    newState: {
      status: nextStatus,
      platformAmountCents: newPlatform,
      participantAmountCents: newParticipant,
      receivedAmountCents: newReceived,
      paidAmountCents: newPaid,
      reversedAmountCents: newReversed,
    },
    reason: params.reason,
    relatedContractId: calc.partner_contract_id,
    affectedParticipantId: calc.participant_id,
    relatedOperationId: calc.operation_key,
    approvalProfileId: params.actorProfileId,
    ipAddress: params.ipAddress,
  });

  return { ok: true, status: nextStatus, receivedAmountCents: newReceived, reversedAmountCents: newReversed };
}
