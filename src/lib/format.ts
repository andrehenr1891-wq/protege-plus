export function formatBRL(cents: number | string | null | undefined): string {
  const num = Number(cents ?? 0) / 100;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(num) ? num : 0);
}

export function formatDateBR(dateValue: string | Date | null | undefined): string {
  if (!dateValue) return '—';
  const d = typeof dateValue === 'string' ? new Date(dateValue) : dateValue;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

export function formatDateTimeBR(dateValue: string | Date | null | undefined): string {
  if (!dateValue) return '—';
  const d = typeof dateValue === 'string' ? new Date(dateValue) : dateValue;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  }).format(d);
}

export function formatPercentBR(val: number | string | null | undefined, digits = 2): string {
  const num = Number(val ?? 0);
  return `${num.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

export function onlyDigits(v: string): string {
  return v.replace(/\D/g, '');
}

export function validateCpfCnpj(raw: string): boolean {
  const d = onlyDigits(raw);
  return d.length === 11 || d.length === 14;
}

export const CRM_STAGES = [
  { code: 'novo_lead', label: '1. Novo lead', color: 'bg-slate-100 text-slate-800 border-slate-300' },
  { code: 'primeiro_contato', label: '2. Primeiro contato', color: 'bg-sky-50 text-sky-800 border-sky-200' },
  { code: 'qualificacao', label: '3. Qualificação', color: 'bg-blue-50 text-blue-800 border-blue-200' },
  { code: 'cotacao_solicitada', label: '4. Cotação solicitada', color: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  { code: 'proposta_recebida', label: '5. Proposta recebida', color: 'bg-cyan-50 text-cyan-800 border-cyan-200' },
  { code: 'proposta_apresentada', label: '6. Proposta apresentada', color: 'bg-teal-50 text-teal-800 border-teal-200' },
  { code: 'negociacao', label: '7. Negociação', color: 'bg-amber-50 text-amber-800 border-amber-200' },
  { code: 'aguardando_contratacao', label: '8. Aguardando contratação', color: 'bg-orange-50 text-orange-800 border-orange-200' },
  { code: 'venda_efetivada', label: '9. Venda efetivada', color: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  { code: 'perdido', label: '10. Perdido', color: 'bg-rose-50 text-rose-800 border-rose-200' },
  { code: 'pos_venda', label: '11. Pós-venda', color: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
] as const;

export const COMMISSION_STATUSES = {
  contratada: { label: 'Contratada', badge: 'bg-slate-100 text-slate-800' },
  prevista: { label: 'Prevista', badge: 'bg-amber-100 text-amber-900' },
  aprovada: { label: 'Aprovada', badge: 'bg-blue-100 text-blue-900' },
  recebida: { label: 'Recebida (Caixa)', badge: 'bg-emerald-100 text-emerald-900' },
  estornada: { label: 'Estornada', badge: 'bg-rose-100 text-rose-900' },
} as const;

export const QUOTING_MODALITIES = {
  manual_assisted: { label: 'Cotação Manual Assistida', short: 'Manual Assistida' },
  api_automated: { label: 'Cotação Automatizada por API', short: 'API Parceiro' },
  partner_redirect: { label: 'Redirecionamento Autorizado', short: 'Portal Parceiro' },
} as const;

export const SEGMENT_LABELS: Record<string, string> = {
  seguros: 'Seguros',
  consorcios: 'Consórcios',
  solucoes_financeiras: 'Soluções Financeiras',
};

export interface ConsortiumSimulationInput {
  creditValueReais: number;
  termMonths: number;
  adminFeePct: number; // total % over full term (e.g., 15.5)
  reserveFundPct: number; // total % over full term (e.g., 2.0)
  insuranceMonthlyPct: number; // monthly % on total balance (e.g., 0.032)
  bidPercent?: number; // optional % bid for educational projection
  embeddedBidPercent?: number; // optional % embedded bid
}

export interface ConsortiumSimulationResult {
  classification: 'ESTIMATIVA_EDUCATIVA';
  creditValueCents: number;
  termMonths: number;
  commonFundMonthlyCents: number;
  adminFeeTotalCents: number;
  adminFeeMonthlyCents: number;
  reserveFundTotalCents: number;
  reserveFundMonthlyCents: number;
  insuranceMonthlyCents: number;
  insuranceTotalCents: number;
  monthlyInstallmentCents: number;
  totalPayableCents: number;
  effectiveCostOverCreditPct: number;
  bidAmountCents: number;
  embeddedBidAmountCents: number;
  netCreditAfterEmbeddedBidCents: number;
  disclaimer: string;
}

/**
 * Cálculo discriminado e transparente de consórcio conforme prática de mercado e Resolução BCB nº 285/2023.
 * Sempre identifica o resultado como estimativa educativa e nunca garante contemplação imediata.
 */
export function simulateConsortium(input: ConsortiumSimulationInput): ConsortiumSimulationResult {
  const creditCents = Math.round(Math.max(5000, input.creditValueReais) * 100);
  const term = Math.max(12, Math.min(240, Math.round(input.termMonths)));
  const adminFeeTotalCents = Math.round(creditCents * (Math.max(0, input.adminFeePct) / 100));
  const reserveFundTotalCents = Math.round(creditCents * (Math.max(0, input.reserveFundPct) / 100));

  const commonFundMonthlyCents = Math.round(creditCents / term);
  const adminFeeMonthlyCents = Math.round(adminFeeTotalCents / term);
  const reserveFundMonthlyCents = Math.round(reserveFundTotalCents / term);

  // Seguro prestamista mensal incide sobre o saldo devedor total inicial (crédito + taxa + fundo)
  const baseForInsurance = creditCents + adminFeeTotalCents + reserveFundTotalCents;
  const insuranceMonthlyCents = Math.round(baseForInsurance * (Math.max(0, input.insuranceMonthlyPct) / 100));
  const insuranceTotalCents = insuranceMonthlyCents * term;

  const monthlyInstallmentCents =
    commonFundMonthlyCents + adminFeeMonthlyCents + reserveFundMonthlyCents + insuranceMonthlyCents;
  const totalPayableCents =
    creditCents + adminFeeTotalCents + reserveFundTotalCents + insuranceTotalCents;

  const effectiveCostOverCreditPct = Number(
    (((totalPayableCents - creditCents) / creditCents) * 100).toFixed(2)
  );

  const bidPct = Math.max(0, Math.min(80, input.bidPercent ?? 0));
  const embeddedPct = Math.max(0, Math.min(30, input.embeddedBidPercent ?? 0));
  const bidAmountCents = Math.round(totalPayableCents * (bidPct / 100));
  const embeddedBidAmountCents = Math.round(creditCents * (embeddedPct / 100));
  const netCreditAfterEmbeddedBidCents = Math.max(0, creditCents - embeddedBidAmountCents);

  return {
    classification: 'ESTIMATIVA_EDUCATIVA',
    creditValueCents: creditCents,
    termMonths: term,
    commonFundMonthlyCents,
    adminFeeTotalCents,
    adminFeeMonthlyCents,
    reserveFundTotalCents,
    reserveFundMonthlyCents,
    insuranceMonthlyCents,
    insuranceTotalCents,
    monthlyInstallmentCents,
    totalPayableCents,
    effectiveCostOverCreditPct,
    bidAmountCents,
    embeddedBidAmountCents,
    netCreditAfterEmbeddedBidCents,
    disclaimer:
      'ESTIMATIVA EDUCATIVA — Não constitui proposta oficial nem garante contemplação imediata. A contemplação ocorre exclusivamente por sorteio (obrigatório antes do lance, conforme Resolução BCB nº 285/2023) ou lance nas assembleias da administradora autorizada pelo Banco Central.',
  };
}
