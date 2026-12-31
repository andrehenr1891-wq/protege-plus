import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { getCurrentSession, hasPermission, isPartnerRole, toRlsContext } from '@/lib/auth';

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'reports.read')) {
    return NextResponse.json({ error: 'Sem permissão para consultar relatórios comerciais.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const demo = searchParams.get('demo') || 'all';
  const days = Math.max(1, Math.min(1095, Number(searchParams.get('days') || '365') || 365));
  const scopedPartnerId = isPartnerRole(session.role) ? session.partnerId : null;

  const demoSql = (alias: string) =>
    demo === 'real' ? `AND ${alias}.is_demo = FALSE` : demo === 'demo' ? `AND ${alias}.is_demo = TRUE` : '';

  try {
    const reports = await withRlsContext(toRlsContext(session), async (client) => {
      // 1. Cotações por produto/categoria
      const quotesByProduct = await client.query(
        `SELECT pc.name AS category_name, pc.segment, COALESCE(pr.name, 'Multi-parceiro') AS product_name,
                COUNT(qr.id)::int AS quotes_count,
                COUNT(qr.id) FILTER (WHERE qr.status IN ('proposals_received','selected','contracted'))::int AS with_proposals
         FROM public.quote_requests qr
         JOIN public.product_categories pc ON pc.id = qr.product_category_id
         LEFT JOIN public.products pr ON pr.id = qr.product_id
         WHERE qr.created_at >= NOW() - ($1 || ' days')::interval
           AND ($2::uuid IS NULL OR qr.partner_id = $2::uuid)
           ${demoSql('qr')}
         GROUP BY pc.name, pc.segment, pr.name
         ORDER BY quotes_count DESC
         LIMIT 50`,
        [days, scopedPartnerId]
      );

      // 2. Cotações por fornecedor/parceiro
      const quotesByProvider = await client.query(
        `SELECT COALESCE(pt.name, 'Sem parceiro definido') AS partner_name,
                COUNT(qr.id)::int AS quotes_count,
                COUNT(DISTINCT p.id)::int AS proposals_sent,
                COUNT(DISTINCT ct.id)::int AS contracts_closed
         FROM public.quote_requests qr
         LEFT JOIN public.partners pt ON pt.id = qr.partner_id
         LEFT JOIN public.proposals p ON p.quote_request_id = qr.id
         LEFT JOIN public.contracts ct ON ct.proposal_id = p.id AND ct.status <> 'cancelled'
         WHERE qr.created_at >= NOW() - ($1 || ' days')::interval
           AND ($2::uuid IS NULL OR qr.partner_id = $2::uuid)
           ${demoSql('qr')}
         GROUP BY pt.name
         ORDER BY quotes_count DESC
         LIMIT 50`,
        [days, scopedPartnerId]
      );

      // 3. Produtos mais procurados (leads + cotações)
      const mostDemandedProducts = await client.query(
        `SELECT pc.name AS category_name, pc.segment,
                COUNT(DISTINCT l.id)::int AS leads_count,
                COUNT(DISTINCT qr.id)::int AS quotes_count,
                COALESCE(SUM(l.estimated_value_cents), 0)::text AS pipeline_value_cents
         FROM public.product_categories pc
         LEFT JOIN public.leads l ON l.product_category_id = pc.id
           AND l.created_at >= NOW() - ($1 || ' days')::interval
           AND ($2::uuid IS NULL OR l.partner_id = $2::uuid)
           ${demoSql('l')}
         LEFT JOIN public.quote_requests qr ON qr.product_category_id = pc.id
           AND qr.created_at >= NOW() - ($1 || ' days')::interval
           AND ($2::uuid IS NULL OR qr.partner_id = $2::uuid)
           ${demoSql('qr')}
         GROUP BY pc.name, pc.segment
         HAVING COUNT(DISTINCT l.id) > 0 OR COUNT(DISTINCT qr.id) > 0
         ORDER BY leads_count DESC, quotes_count DESC
         LIMIT 20`,
        [days, scopedPartnerId]
      );

      // 4. Taxa de conversão geral e por etapa/canal
      const conversionByChannel = await client.query(
        `SELECT source_channel,
                COUNT(*)::int AS total_leads,
                COUNT(*) FILTER (WHERE stage IN ('venda_efetivada','pos_venda'))::int AS won_leads,
                COUNT(*) FILTER (WHERE stage = 'perdido')::int AS lost_leads,
                ROUND(100.0 * COUNT(*) FILTER (WHERE stage IN ('venda_efetivada','pos_venda')) / GREATEST(COUNT(*), 1), 1) AS conversion_pct
         FROM public.leads l
         WHERE l.created_at >= NOW() - ($1 || ' days')::interval
           AND ($2::uuid IS NULL OR l.partner_id = $2::uuid)
           ${demoSql('l')}
         GROUP BY source_channel
         ORDER BY total_leads DESC`,
        [days, scopedPartnerId]
      );

      // 5. Motivos de perda
      const lossReasons = await client.query(
        `SELECT COALESCE(NULLIF(TRIM(loss_reason), ''), 'Não informado') AS loss_reason,
                COUNT(*)::int AS lost_count,
                COALESCE(SUM(estimated_value_cents), 0)::text AS lost_value_cents
         FROM public.leads l
         WHERE l.stage = 'perdido'
           AND l.created_at >= NOW() - ($1 || ' days')::interval
           AND ($2::uuid IS NULL OR l.partner_id = $2::uuid)
           ${demoSql('l')}
         GROUP BY 1
         ORDER BY lost_count DESC`,
        [days, scopedPartnerId]
      );

      // 6. Vendas por período (mensal)
      const salesByPeriod = await client.query(
        `SELECT TO_CHAR(ct.created_at, 'YYYY-MM') AS period,
                COUNT(*)::int AS contracts_count,
                COUNT(*) FILTER (WHERE ct.partner_confirmation_status = 'confirmed_by_partner')::int AS confirmed_count,
                COALESCE(SUM(ct.total_value_cents) FILTER (WHERE ct.status <> 'cancelled'), 0)::text AS total_volume_cents
         FROM public.contracts ct
         WHERE ct.created_at >= NOW() - ($1 || ' days')::interval
           AND ($2::uuid IS NULL OR ct.partner_id = $2::uuid)
           ${demoSql('ct')}
         GROUP BY 1
         ORDER BY 1 DESC`,
        [days, scopedPartnerId]
      );

      // 7. Comissões por período (mensal)
      const commissionsByPeriod = await client.query(
        `SELECT TO_CHAR(cm.created_at, 'YYYY-MM') AS period,
                COUNT(*)::int AS entries_count,
                COALESCE(SUM(cm.expected_amount_cents + cm.approved_amount_cents), 0)::text AS pending_cents,
                COALESCE(SUM(cm.received_amount_cents), 0)::text AS received_cents,
                COALESCE(SUM(cm.clawback_amount_cents), 0)::text AS clawback_cents,
                COALESCE(SUM(cm.net_amount_cents), 0)::text AS net_cents
         FROM public.commissions cm
         WHERE cm.created_at >= NOW() - ($1 || ' days')::interval
           AND ($2::uuid IS NULL OR cm.partner_id = $2::uuid)
           ${demoSql('cm')}
         GROUP BY 1
         ORDER BY 1 DESC`,
        [days, scopedPartnerId]
      );

      // 8. Desempenho dos vendedores
      const sellerPerformance = await client.query(
        `SELECT s.display_name AS seller_name, s.susep_code, s.susep_verified,
                COUNT(DISTINCT l.id)::int AS leads_count,
                COUNT(DISTINCT ct.id) FILTER (WHERE ct.status <> 'cancelled')::int AS sales_count,
                COALESCE(SUM(ct.total_value_cents) FILTER (WHERE ct.status <> 'cancelled'), 0)::text AS volume_cents,
                COALESCE(SUM(cm.seller_repasse_cents), 0)::text AS repasse_cents
         FROM public.sellers s
         LEFT JOIN public.leads l ON l.assigned_seller_id = s.id AND l.created_at >= NOW() - ($1 || ' days')::interval ${demoSql('l')}
         LEFT JOIN public.contracts ct ON ct.seller_id = s.id AND ct.created_at >= NOW() - ($1 || ' days')::interval ${demoSql('ct')}
         LEFT JOIN public.commissions cm ON cm.seller_id = s.id AND cm.created_at >= NOW() - ($1 || ' days')::interval ${demoSql('cm')}
         WHERE ($2::uuid IS NULL OR s.partner_id = $2::uuid)
         GROUP BY s.id, s.display_name, s.susep_code, s.susep_verified
         ORDER BY sales_count DESC, leads_count DESC`,
        [days, scopedPartnerId]
      );

      // 9. Desempenho dos parceiros
      const partnerPerformance = await client.query(
        `SELECT pt.name AS partner_name, pt.partner_type, pt.partnership_stage, pt.sla_hours,
                COUNT(DISTINCT qr.id)::int AS quotes_received,
                COUNT(DISTINCT p.id)::int AS proposals_sent,
                COUNT(DISTINCT ct.id) FILTER (WHERE ct.status <> 'cancelled')::int AS active_contracts,
                COALESCE(SUM(cm.received_amount_cents), 0)::text AS received_commission_cents
         FROM public.partners pt
         LEFT JOIN public.quote_requests qr ON qr.partner_id = pt.id AND qr.created_at >= NOW() - ($1 || ' days')::interval ${demoSql('qr')}
         LEFT JOIN public.proposals p ON p.partner_id = pt.id AND p.created_at >= NOW() - ($1 || ' days')::interval ${demoSql('p')}
         LEFT JOIN public.contracts ct ON ct.partner_id = pt.id AND ct.created_at >= NOW() - ($1 || ' days')::interval ${demoSql('ct')}
         LEFT JOIN public.commissions cm ON cm.partner_id = pt.id AND cm.created_at >= NOW() - ($1 || ' days')::interval ${demoSql('cm')}
         WHERE ($2::uuid IS NULL OR pt.id = $2::uuid)
         GROUP BY pt.id, pt.name, pt.partner_type, pt.partnership_stage, pt.sla_hours
         ORDER BY active_contracts DESC, quotes_received DESC`,
        [days, scopedPartnerId]
      );

      // 10. Clientes recorrentes (2+ cotações ou contratos)
      const recurringCustomers = await client.query(
        `SELECT c.full_name, c.person_type, c.email, c.segment_tag,
                COUNT(DISTINCT qr.id)::int AS quotes_count,
                COUNT(DISTINCT ct.id)::int AS contracts_count,
                COALESCE(SUM(ct.total_value_cents), 0)::text AS total_contracted_cents
         FROM public.customers c
         LEFT JOIN public.quote_requests qr ON qr.customer_id = c.id
         LEFT JOIN public.contracts ct ON ct.customer_id = c.id AND ($1::uuid IS NULL OR ct.partner_id = $1::uuid)
         WHERE ($1::uuid IS NULL OR ct.partner_id = $1::uuid)
         GROUP BY c.id, c.full_name, c.person_type, c.email, c.segment_tag
         HAVING COUNT(DISTINCT qr.id) >= 2 OR COUNT(DISTINCT ct.id) >= 2
         ORDER BY contracts_count DESC, quotes_count DESC
         LIMIT 50`,
        [scopedPartnerId]
      );

      // 11. Renovações próximas (90 dias)
      const upcomingRenewals = await client.query(
        `SELECT pr.policy_number, pr.insured_asset_description, pr.ends_at::text AS policy_end_date,
                pr.premium_cents::text, pr.renewal_status,
                c.full_name AS customer_name, c.email AS customer_email, pt.name AS partner_name
         FROM public.policy_records pr
         JOIN public.contracts ct ON ct.id = pr.contract_id
         JOIN public.customers c ON c.id = ct.customer_id
         JOIN public.partners pt ON pt.id = ct.partner_id
         WHERE pr.ends_at <= CURRENT_DATE + 90
           AND pr.renewal_status IN ('active', 'upcoming_renewal')
           AND ($1::uuid IS NULL OR ct.partner_id = $1::uuid)
         ORDER BY pr.ends_at ASC
         LIMIT 50`,
        [scopedPartnerId]
      );

      // 12. Tempo médio de atendimento (cotação → 1ª proposta + abertura → resolução chamados)
      const serviceTimes = await client.query(
        `SELECT
          COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (p.created_at - qr.created_at)) / 3600.0)::numeric, 1), 0) AS avg_quote_to_proposal_hours,
          COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (st.updated_at - st.created_at)) / 3600.0) FILTER (WHERE st.status IN ('resolved','closed'))::numeric, 1), 0) AS avg_ticket_resolution_hours,
          COUNT(DISTINCT qr.id)::int AS sample_quotes,
          COUNT(DISTINCT st.id)::int AS sample_tickets
         FROM public.quote_requests qr
         LEFT JOIN public.proposals p ON p.quote_request_id = qr.id
         LEFT JOIN public.support_tickets st ON st.customer_id = qr.customer_id
         WHERE qr.created_at >= NOW() - ($1 || ' days')::interval
           AND ($2::uuid IS NULL OR qr.partner_id = $2::uuid)`,
        [days, scopedPartnerId]
      );

      return {
        filters: { demo, days, scopedPartnerId },
        generatedAt: new Date().toISOString(),
        quotesByProduct: quotesByProduct.rows,
        quotesByProvider: quotesByProvider.rows,
        mostDemandedProducts: mostDemandedProducts.rows,
        conversionByChannel: conversionByChannel.rows,
        lossReasons: lossReasons.rows,
        salesByPeriod: salesByPeriod.rows,
        commissionsByPeriod: commissionsByPeriod.rows,
        sellerPerformance: sellerPerformance.rows,
        partnerPerformance: partnerPerformance.rows,
        recurringCustomers: recurringCustomers.rows,
        upcomingRenewals: upcomingRenewals.rows,
        serviceTimes: serviceTimes.rows[0],
      };
    });

    return NextResponse.json(reports);
  } catch (err) {
    console.error('[api/reports GET]', err);
    return NextResponse.json({ error: 'Erro ao gerar relatórios gerenciais.' }, { status: 500 });
  }
}
