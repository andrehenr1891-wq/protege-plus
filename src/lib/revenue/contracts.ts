import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { formatBRL, formatDateBR } from '@/lib/format';

export interface ContractClause {
  number: string;
  title: string;
  body: string;
}

export const MODEL_LABELS: Record<string, string> = {
  percent_received_remuneration: 'Modelo A — Percentual sobre Remuneração Recebida',
  fixed_per_operation: 'Modelo B — Valor Fixo por Operação',
  percent_on_sale: 'Modelo C — Percentual sobre Venda (Base Autorizada)',
  monthly_license: 'Modelo D — Mensalidade ou Licença Tecnológica',
  hybrid: 'Modelo E — Modelo Híbrido',
  custom_agreement: 'Modelo F — Remuneração Personalizada',
};

export const CALCULATION_BASE_LABELS: Record<string, string> = {
  distributor_remuneration: 'Remuneração efetivamente recebida pelo distribuidor/participante',
  authorized_contract_base: 'Base de cálculo contratualmente autorizada',
  insurance_premium: 'Prêmio líquido do seguro (quando autorizado)',
  consortium_credit: 'Valor do crédito de consórcio (somente se expressamente autorizado)',
  sale_total: 'Valor total da operação comercial (quando juridicamente permitido)',
  fixed_fee: 'Tarifa fixa contratual por operação ou licença',
};

export function describeRuleTerms(rule: {
  model_code: string;
  calculation_base: string;
  percentage_rate?: string | number | null;
  fixed_amount_cents?: string | number | null;
  hybrid_fixed_cents?: string | number | null;
  hybrid_percentage_rate?: string | number | null;
  periodicity?: string | null;
}): string {
  const pct = rule.percentage_rate !== null && rule.percentage_rate !== undefined ? Number(rule.percentage_rate) : null;
  const fixed = rule.fixed_amount_cents !== null && rule.fixed_amount_cents !== undefined ? Number(rule.fixed_amount_cents) : null;
  const hFixed = rule.hybrid_fixed_cents !== null && rule.hybrid_fixed_cents !== undefined ? Number(rule.hybrid_fixed_cents) : null;
  const hPct = rule.hybrid_percentage_rate !== null && rule.hybrid_percentage_rate !== undefined ? Number(rule.hybrid_percentage_rate) : null;

  switch (rule.model_code) {
    case 'percent_received_remuneration':
      return `${pct ?? 0}% sobre remuneração efetivamente recebida (${CALCULATION_BASE_LABELS[rule.calculation_base] || rule.calculation_base}).`;
    case 'fixed_per_operation':
      return `Valor fixo de ${formatBRL(fixed ?? 0)} por operação confirmada.`;
    case 'percent_on_sale':
      return `${pct ?? 0}% incidente exclusivamente sobre ${CALCULATION_BASE_LABELS[rule.calculation_base] || rule.calculation_base}.`;
    case 'monthly_license':
      return `Licença tecnológica recorrente de ${formatBRL(fixed ?? 0)} (${rule.periodicity === 'annual' ? 'anual' : 'mensal'}).`;
    case 'hybrid':
      return `Modelo híbrido: parcela fixa de ${formatBRL(hFixed ?? fixed ?? 0)} + ${hPct ?? pct ?? 0}% sobre ${CALCULATION_BASE_LABELS[rule.calculation_base] || rule.calculation_base}.`;
    case 'custom_agreement':
    default: {
      const parts: string[] = [];
      if (fixed && fixed > 0) parts.push(`fixo ${formatBRL(fixed)}`);
      if (hFixed && hFixed > 0) parts.push(`tarifa fixa ${formatBRL(hFixed)}`);
      if (pct && pct > 0) parts.push(`${pct}%`);
      if (hPct && hPct > 0) parts.push(`${hPct}%`);
      return `Acordo personalizado: ${parts.length > 0 ? parts.join(' + ') : 'conforme anexo comercial'} (${CALCULATION_BASE_LABELS[rule.calculation_base] || rule.calculation_base}).`;
    }
  }
}

export function renderContractText(params: {
  title: string;
  contractCode: string;
  versionNumber: number;
  clauses: ContractClause[];
  variables: Record<string, string>;
}): { renderedBody: string; paragraphs: string[]; sha256: string } {
  const replaceVars = (input: string) =>
    input.replace(/\{\{(\w+)\}\}/g, (_, key: string) => params.variables[key] ?? `[${key}]`);

  const paragraphs: string[] = [
    `AVISO DE CONFORMIDADE: MINUTA CONTRATUAL DINÂMICA (${params.contractCode} — Versão ${params.versionNumber}). Submeter à validação jurídica especializada antes de utilização comercial aberta. A PROTEGE+ atua exclusivamente como plataforma tecnológica e não assume automaticamente a condição de seguradora, administradora de consórcios ou corretora sem habilitação específica.`,
    `TÍTULO: ${params.title}`,
  ];

  for (const c of params.clauses) {
    paragraphs.push(`CLÁUSULA ${c.number} — ${c.title.toUpperCase()}: ${replaceVars(c.body)}`);
  }

  const renderedBody = paragraphs.join('\n\n');
  const sha256 = crypto.createHash('sha256').update(renderedBody, 'utf8').digest('hex');

  return { renderedBody, paragraphs, sha256 };
}

export interface ContractGateResult {
  allowed: boolean;
  reason?: string;
  code?: 'CONTRACT_MISSING' | 'CONTRACT_PENDING' | 'CONTRACT_EXPIRED' | 'CONTRACT_REJECTED' | 'CONTRACT_REVOKED' | 'CONTRACT_REACCEPTANCE_REQUIRED';
  partnerContractId?: string;
  contractVersionId?: string;
  contractAcceptanceId?: string | null;
  contractCode?: string;
}

/**
 * Trava obrigatória (Seção 5, Etapa 6):
 * Bloqueia operações comerciais/cálculos se o contrato do participante estiver pendente,
 * expirado, recusado, rescindido ou aguardando novo aceite de nova versão.
 */
export async function assertActiveCommercialContract(
  client: PoolClient,
  params: {
    organizationId: string;
    participantId?: string | null;
    partnerId?: string | null;
    sellerId?: string | null;
    partnerContractId?: string | null;
  }
): Promise<ContractGateResult> {
  const { rows } = await client.query<{
    id: string;
    contract_code: string;
    contract_version_id: string;
    status: string;
    valid_from: string;
    valid_until: string;
    latest_acceptance_id: string | null;
  }>(
    `SELECT pc.id, pc.contract_code, pc.contract_version_id, pc.status, pc.valid_from, pc.valid_until,
            (
              SELECT ca.id FROM public.contract_acceptances ca
              WHERE ca.partner_contract_id = pc.id
                AND ca.contract_version_id = pc.contract_version_id
                AND ca.decision = 'accepted'
                AND ca.read_confirmed = TRUE
                AND ca.agreement_declared = TRUE
              ORDER BY ca.decided_at DESC LIMIT 1
            ) AS latest_acceptance_id
     FROM public.partner_contracts pc
     WHERE pc.organization_id = $1
       AND (
         ($2::uuid IS NOT NULL AND pc.id = $2::uuid)
         OR ($2::uuid IS NULL AND $3::uuid IS NOT NULL AND pc.participant_id = $3::uuid)
         OR ($2::uuid IS NULL AND $3::uuid IS NULL AND $4::uuid IS NOT NULL AND pc.partner_id = $4::uuid)
         OR ($2::uuid IS NULL AND $3::uuid IS NULL AND $4::uuid IS NULL AND $5::uuid IS NOT NULL AND pc.seller_id = $5::uuid)
       )
     ORDER BY
       CASE pc.status WHEN 'active' THEN 0 WHEN 'reacceptance_required' THEN 1 WHEN 'pending_acceptance' THEN 2 ELSE 3 END,
       pc.created_at DESC
     LIMIT 1`,
    [
      params.organizationId,
      params.partnerContractId ?? null,
      params.participantId ?? null,
      params.partnerId ?? null,
      params.sellerId ?? null,
    ]
  );

  if (rows.length === 0) {
    return {
      allowed: false,
      code: 'CONTRACT_MISSING',
      reason: 'Nenhum contrato de adesão comercial cadastrado para este participante.',
    };
  }

  const c = rows[0];
  const now = new Date();
  const validUntil = new Date(c.valid_until);

  if (c.status === 'rejected') {
    return {
      allowed: false,
      code: 'CONTRACT_REJECTED',
      partnerContractId: c.id,
      contractCode: c.contract_code,
      reason: `Contrato ${c.contract_code} foi recusado pelo participante. Operação comercial bloqueada.`,
    };
  }
  if (c.status === 'revoked') {
    return {
      allowed: false,
      code: 'CONTRACT_REVOKED',
      partnerContractId: c.id,
      contractCode: c.contract_code,
      reason: `Contrato ${c.contract_code} está rescindido/revogado. Operação comercial bloqueada.`,
    };
  }
  if (c.status === 'reacceptance_required') {
    return {
      allowed: false,
      code: 'CONTRACT_REACCEPTANCE_REQUIRED',
      partnerContractId: c.id,
      contractCode: c.contract_code,
      reason: `Contrato ${c.contract_code} possui nova versão aguardando novo aceite eletrônico.`,
    };
  }
  if (c.status === 'expired' || validUntil < now) {
    if (c.status !== 'expired') {
      await client.query(`UPDATE public.partner_contracts SET status = 'expired' WHERE id = $1`, [c.id]);
    }
    return {
      allowed: false,
      code: 'CONTRACT_EXPIRED',
      partnerContractId: c.id,
      contractCode: c.contract_code,
      reason: `Contrato ${c.contract_code} expirou em ${formatDateBR(c.valid_until)}. Renove e colha novo aceite para operar.`,
    };
  }
  if (c.status !== 'active' || !c.latest_acceptance_id) {
    return {
      allowed: false,
      code: 'CONTRACT_PENDING',
      partnerContractId: c.id,
      contractCode: c.contract_code,
      reason: `Contrato ${c.contract_code} ainda está pendente de leitura, declaração de concordância e aceite eletrônico autenticado.`,
    };
  }

  return {
    allowed: true,
    partnerContractId: c.id,
    contractVersionId: c.contract_version_id,
    contractAcceptanceId: c.latest_acceptance_id,
    contractCode: c.contract_code,
  };
}
