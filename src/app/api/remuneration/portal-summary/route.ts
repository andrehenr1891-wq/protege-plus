import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { getCurrentSession, isPartnerRole, toRlsContext } from '@/lib/auth';

/**
 * Painel Financeiro Individual (Seção 7):
 * - Parceiro vê SOMENTE suas operações, condições contratuais, contratos, contas e repasses.
 * - Corretor/Vendedor vê SOMENTE suas vendas, regras, contratos, saldos e demonstrativos.
 * - Isolamento garantido por PostgreSQL FORCE ROW LEVEL SECURITY + filtro explícito.
 */
export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });

  const allowedRoles = ['super_admin', 'admin', 'finance', 'partner_admin', 'partner_agent', 'broker_susep', 'seller'];
  if (!allowedRoles.includes(session.role)) {
    return NextResponse.json({ error: 'Acesso restrito a participantes comerciais autorizados.' }, { status: 403 });
  }

  const isPartner = isPartnerRole(session.role);
  const isBrokerOrSeller = ['broker_susep', 'seller'].includes(session.role);
  const scopedPartnerId = isPartner ? session.partnerId : null;
  const scopedSellerId = isBrokerOrSeller ? session.sellerId : null;

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const participant = await client.query(
        `SELECT * FROM public.remuneration_participants
         WHERE organization_id = $1
           AND (
             ($2::uuid IS NOT NULL AND partner_id = $2::uuid)
             OR ($3::uuid IS NOT NULL AND seller_id = $3::uuid)
             OR profile_id = $4::uuid
           )
         ORDER BY created_at DESC LIMIT 1`,
        [session.organizationId, scopedPartnerId, scopedSellerId, session.userId]
      );

      const contracts = await client.query(
        `SELECT pc.id, pc.contract_code, pc.status, pc.valid_from, pc.valid_until, pc.accepted_at,
                pc.rendered_body, pc.document_sha256, pc.rejection_reason,
                COALESCE(cv.version_number, 1) AS version_number,
                COALESCE(cv.title, 'Contrato Comercial PROTEGE+') AS template_title,
                cv.change_summary, cv.remuneration_terms_summary,
                rr.name AS rule_name, rr.model_code
         FROM public.partner_contracts pc
         LEFT JOIN public.contract_versions cv ON cv.id = pc.contract_version_id
         LEFT JOIN public.remuneration_rules rr ON rr.id = pc.linked_rule_id
         WHERE pc.organization_id = $1
           AND ($2::uuid IS NULL OR pc.partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR pc.seller_id = $3::uuid OR pc.profile_id = $4::uuid)
         ORDER BY pc.created_at DESC`,
        [session.organizationId, scopedPartnerId, scopedSellerId, session.userId]
      );

      const rules = await client.query(
        `SELECT id, name, rule_scope, model_code, calculation_base, percentage_rate,
                fixed_amount_cents, hybrid_fixed_cents, hybrid_percentage_rate,
                periodicity, valid_from, valid_until, payment_terms, clawback_rules, current_version, status
         FROM public.remuneration_rules
         WHERE organization_id = $1
           AND (
             ($2::uuid IS NOT NULL AND partner_id = $2::uuid)
             OR ($3::uuid IS NOT NULL AND (seller_id = $3::uuid OR broker_profile_id = $4::uuid))
           )
         ORDER BY created_at DESC`,
        [session.organizationId, scopedPartnerId, scopedSellerId, session.userId]
      );

      const calculations = await client.query(
        `SELECT rc.id, rc.operation_key, rc.model_code, rc.calculation_base, rc.operation_type,
                rc.sale_total_cents, rc.distributor_remuneration_cents, rc.authorized_base_cents,
                rc.platform_amount_cents, rc.participant_amount_cents, rc.received_amount_cents,
                rc.paid_amount_cents, rc.reversed_amount_cents, rc.status, rc.formula_expression,
                rc.created_at, pr.name AS product_name
         FROM public.remuneration_calculations rc
         LEFT JOIN public.products pr ON pr.id = rc.product_id
         WHERE rc.organization_id = $1
           AND ($2::uuid IS NULL OR rc.partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR rc.seller_id = $3::uuid OR rc.broker_profile_id = $4::uuid)
         ORDER BY rc.created_at DESC LIMIT 80`,
        [session.organizationId, scopedPartnerId, scopedSellerId, session.userId]
      );

      const accounts = await client.query(
        `SELECT id, holder_name, holder_cpf_cnpj, account_type, pix_key_type, pix_key_masked,
                bank_name, account_number_masked, titularity_status, titularity_notes, created_at
         FROM public.financial_accounts
         WHERE organization_id = $1
           AND ($2::uuid IS NULL OR partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR seller_id = $3::uuid OR owner_profile_id = $4::uuid)
         ORDER BY created_at DESC`,
        [session.organizationId, scopedPartnerId, scopedSellerId, session.userId]
      );

      const payouts = await client.query(
        `SELECT id, request_code, requested_amount_cents, payment_method, scheduled_for,
                status, receipt_reference, paid_at, rejection_or_failure_reason, created_at
         FROM public.payout_requests
         WHERE organization_id = $1
           AND ($2::uuid IS NULL OR partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR seller_id = $3::uuid OR requester_profile_id = $4::uuid)
         ORDER BY created_at DESC LIMIT 40`,
        [session.organizationId, scopedPartnerId, scopedSellerId, session.userId]
      );

      let previstaCents = 0;
      let aprovadaCents = 0;
      let recebidaCents = 0;
      let disponivelCents = 0;
      let pagaCents = 0;
      let estornadaCents = 0;
      for (const c of calculations.rows) {
        const partAmt = Number(c.participant_amount_cents || 0);
        if (c.status === 'prevista' || c.status === 'calculada') previstaCents += partAmt;
        if (c.status === 'aprovada' || c.status === 'faturada') aprovadaCents += partAmt;
        if (c.status === 'recebida') recebidaCents += partAmt;
        if (c.status === 'disponivel') disponivelCents += partAmt;
        if (c.status === 'paga') pagaCents += Number(c.paid_amount_cents || partAmt);
        if (c.status === 'estornada') estornadaCents += Number(c.reversed_amount_cents || 0);
      }

      return {
        scopeRole: session.role,
        participant: participant.rows[0] ?? null,
        summary: {
          previstaCents,
          aprovadaCents,
          recebidaCents,
          disponivelCents,
          pagaCents,
          estornadaCents,
          totalOperations: calculations.rows.length,
        },
        contracts: contracts.rows,
        rules: rules.rows,
        calculations: calculations.rows,
        accounts: accounts.rows,
        payouts: payouts.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/remuneration/portal-summary GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar painel financeiro individual.' }, { status: 500 });
  }
}
