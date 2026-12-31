import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { simulateConsortium } from '@/lib/format';

const simSchema = z.object({
  segment: z.enum(['imoveis', 'automoveis', 'motocicletas', 'caminhoes', 'maquinas', 'servicos']).default('imoveis'),
  creditValueReais: z.coerce.number().min(10000).max(5000000),
  termMonths: z.coerce.number().min(12).max(240),
  includeInsurance: z.boolean().default(true),
  bidPercent: z.coerce.number().min(0).max(80).default(0),
  embeddedBidPercent: z.coerce.number().min(0).max(30).default(0),
  customAdminFeePct: z.coerce.number().min(0).max(40).optional(),
  customReserveFundPct: z.coerce.number().min(0).max(15).optional(),
});

export async function POST(request: Request) {
  try {
    const parsed = simSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Parâmetros de simulação inválidos.', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const input = parsed.data;

    if (!isDatabaseConfigured()) {
      const adminFee = input.customAdminFeePct ?? 16;
      const reserveFund = input.customReserveFundPct ?? 2;
      const insPct = input.includeInsurance ? 0.03 : 0;
      const simulation = simulateConsortium({
        creditValueReais: input.creditValueReais,
        termMonths: input.termMonths,
        adminFeePct: adminFee,
        reserveFundPct: reserveFund,
        insuranceMonthlyPct: insPct,
        bidPercent: input.bidPercent,
        embeddedBidPercent: input.embeddedBidPercent,
      });

      metric('consortium.simulated', 1, { segment: input.segment, mode: 'math_only' });

      return NextResponse.json({
        classification: 'ESTIMATIVA_EDUCATIVA',
        isOfficialProposal: false,
        databaseConnected: false,
        segment: input.segment,
        comparisons: [
          {
            administratorId: 'math-reference',
            partnerId: 'none',
            administratorName: 'Simulação Matemática Educacional (sem administradora vinculada)',
            bcbAuthorizationCode: 'Parâmetro de referência — conecte o banco PostgreSQL para comparar administradoras BCB',
            adjustmentIndex: input.segment === 'imoveis' ? 'INCC (referência)' : 'IPCA / Tabela do Bem (referência)',
            adminFeePct: adminFee,
            reserveFundPct: reserveFund,
            insuranceMonthlyPct: insPct,
            termMonthsApplied: input.termMonths,
            bidRulesSummary:
              'Cálculo educacional puro (fundo comum + taxa de administração + fundo de reserva + seguro opcional). Não representa oferta de nenhuma administradora específica e nunca garante contemplação imediata.',
            supportsRequestedSegment: true,
            isDemo: false,
            simulation,
          },
        ],
        legalNotice:
          'Todas as cifras acima são ESTIMATIVAS EDUCATIVAS para planejamento inicial (Lei 11.795/2008 e Resolução BCB nº 285/2023). Conecte o banco PostgreSQL na Vercel para comparar administradoras autorizadas cadastradas e solicitar propostas oficiais com grupo e cota.',
      });
    }

    const admins = await withPublicContext(async (client) => {
      const { rows } = await client.query<{
        id: string;
        partner_id: string;
        name: string;
        bcb_authorization_code: string;
        segments: string[];
        default_adjustment_index: string;
        default_admin_fee_pct: string;
        default_reserve_fund_pct: string;
        default_insurance_pct: string;
        min_term_months: number;
        max_term_months: number;
        bid_rules_summary: string;
        is_demo: boolean;
      }>(
        `SELECT id, partner_id, name, bcb_authorization_code, segments, default_adjustment_index,
                default_admin_fee_pct, default_reserve_fund_pct, default_insurance_pct,
                min_term_months, max_term_months, bid_rules_summary, is_demo
         FROM public.consortium_administrators
         WHERE active = TRUE
         ORDER BY default_admin_fee_pct ASC`
      );
      return rows;
    });

    const comparisons = admins.map((adm) => {
      const clampedTerm = Math.max(adm.min_term_months, Math.min(adm.max_term_months, input.termMonths));
      const adminFee = input.customAdminFeePct ?? Number(adm.default_admin_fee_pct);
      const reserveFund = input.customReserveFundPct ?? Number(adm.default_reserve_fund_pct);
      const insPct = input.includeInsurance ? Number(adm.default_insurance_pct) : 0;

      const simulation = simulateConsortium({
        creditValueReais: input.creditValueReais,
        termMonths: clampedTerm,
        adminFeePct: adminFee,
        reserveFundPct: reserveFund,
        insuranceMonthlyPct: insPct,
        bidPercent: input.bidPercent,
        embeddedBidPercent: input.embeddedBidPercent,
      });

      return {
        administratorId: adm.id,
        partnerId: adm.partner_id,
        administratorName: adm.name,
        bcbAuthorizationCode: adm.bcb_authorization_code,
        adjustmentIndex: adm.default_adjustment_index,
        adminFeePct: adminFee,
        reserveFundPct: reserveFund,
        insuranceMonthlyPct: insPct,
        termMonthsApplied: clampedTerm,
        bidRulesSummary: adm.bid_rules_summary,
        supportsRequestedSegment: adm.segments.includes(input.segment),
        isDemo: adm.is_demo,
        simulation,
      };
    });

    metric('consortium.simulated', 1, { segment: input.segment, mode: 'db' });

    return NextResponse.json({
      classification: 'ESTIMATIVA_EDUCATIVA',
      isOfficialProposal: false,
      databaseConnected: true,
      segment: input.segment,
      comparisons,
      legalNotice:
        'Todas as cifras acima são ESTIMATIVAS EDUCATIVAS para comparação inicial. Propostas oficiais (com grupo, cota e regulamento) são emitidas exclusivamente pelas administradoras autorizadas pelo Banco Central (Lei 11.795/2008 e Resolução BCB nº 285/2023). Não existe garantia de contemplação imediata.',
    });
  } catch (err) {
    console.error('[api/consortium/simulate]', err);
    return NextResponse.json({ error: 'Erro ao simular consórcio.' }, { status: 500 });
  }
}
