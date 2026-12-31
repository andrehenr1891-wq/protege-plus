import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { getCurrentSession, hasPermission, toRlsContext } from '@/lib/auth';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_SEGMENTS = new Set(['seguros', 'consorcios', 'solucoes_financeiras']);

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'dashboard.read')) {
    return NextResponse.json({ error: 'Acesso restrito ao Painel Administrativo.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const demo = searchParams.get('demo') || 'all'; // 'all' | 'demo' | 'real'
  const rawPartnerId = searchParams.get('partnerId') || '';
  const rawSellerId = searchParams.get('sellerId') || '';
  const rawSegment = searchParams.get('segment') || '';
  const partnerId = UUID_RE.test(rawPartnerId) ? rawPartnerId : '';
  const sellerId = UUID_RE.test(rawSellerId) ? rawSellerId : '';
  const segment = VALID_SEGMENTS.has(rawSegment) ? rawSegment : '';
  const days = Number(searchParams.get('days') || '365');

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const demoSql = (alias: string) =>
        demo === 'real' ? `AND ${alias}.is_demo = FALSE` : demo === 'demo' ? `AND ${alias}.is_demo = TRUE` : '';

      const pFilter = partnerId ? `AND partner_id = '${partnerId}'` : '';
      const sFilter = sellerId ? `AND seller_id = '${sellerId}'` : '';
      const leadSellerFilter = sellerId ? `AND assigned_seller_id = '${sellerId}'` : '';
      const segFilter = segment ? `AND segment = '${segment}'` : '';
      const safeDays = Math.max(1, Math.min(1095, Number.isFinite(days) ? days : 365));

      const kpiContracts = await client.query(
        `SELECT
          COUNT(*)::int AS total_contracts,
          COUNT(*) FILTER (WHERE status = 'active')::int AS active_contracts,
          COUNT(*) FILTER (WHERE status = 'pending_docs')::int AS pending_contracts,
          COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled_contracts,
          COALESCE(SUM(total_value_cents) FILTER (WHERE status IN ('active','renewed')), 0)::text AS gross_sales_cents
         FROM public.contracts ct
         WHERE ct.created_at >= NOW() - ($1 || ' days')::interval ${demoSql('ct')} ${pFilter} ${sFilter} ${segFilter}`,
        [safeDays]
      );
      const kpiCommissions = await client.query(
        `SELECT
          COALESCE(SUM(contracted_amount_cents), 0)::text AS contracted_cents,
          COALESCE(SUM(expected_amount_cents), 0)::text AS expected_cents,
          COALESCE(SUM(approved_amount_cents), 0)::text AS approved_cents,
          COALESCE(SUM(received_amount_cents), 0)::text AS received_cents,
          COALESCE(SUM(clawback_amount_cents), 0)::text AS clawback_cents,
          COALESCE(SUM(seller_repasse_cents), 0)::text AS repasse_cents,
          COALESCE(SUM(net_amount_cents), 0)::text AS net_cents
         FROM public.commissions cm
         WHERE cm.created_at >= NOW() - ($1 || ' days')::interval ${demoSql('cm')} ${pFilter} ${sFilter}`,
        [safeDays]
      );
      const kpiLeads = await client.query(
        `SELECT
          COUNT(*)::int AS total_leads,
          COUNT(*) FILTER (WHERE stage = 'venda_efetivada' OR stage = 'pos_venda')::int AS won_leads,
          COUNT(*) FILTER (WHERE stage = 'perdido')::int AS lost_leads,
          COUNT(*) FILTER (WHERE stage NOT IN ('venda_efetivada','perdido','pos_venda'))::int AS open_leads
         FROM public.leads l
         WHERE l.created_at >= NOW() - ($1 || ' days')::interval ${demoSql('l')} ${pFilter} ${leadSellerFilter}`,
        [safeDays]
      );
      const kpiOps = await client.query(
        `SELECT
          (SELECT COUNT(*)::int FROM public.customers c WHERE c.organization_id = $1 ${demoSql('c')}) AS total_customers,
          (SELECT COUNT(*)::int FROM public.quote_requests qr WHERE qr.created_at >= NOW() - ($2 || ' days')::interval ${demoSql('qr')}) AS total_quotes,
          (SELECT COUNT(*)::int FROM public.proposals p WHERE p.status IN ('sent','viewed') ${demoSql('p')}) AS open_proposals,
          (SELECT COUNT(*)::int FROM public.partners pt WHERE pt.approval_status = 'approved' AND pt.active = TRUE) AS active_partners,
          (SELECT COUNT(*)::int FROM public.integrations i WHERE i.availability_status IN ('unavailable','degraded','credentials_expired')) AS failing_integrations,
          (SELECT COUNT(*)::int FROM public.contact_messages cm WHERE cm.status = 'new') AS unread_contacts`,
        [session.organizationId, safeDays]
      );
      const topProducts = await client.query(
        `SELECT pr.name, pc.segment, COUNT(ct.id)::int AS sales_count,
                COALESCE(SUM(ct.total_value_cents), 0)::text AS volume_cents,
                COALESCE(SUM(cm.received_amount_cents), 0)::text AS received_commission_cents
         FROM public.contracts ct
         JOIN public.products pr ON pr.id = ct.product_id
         JOIN public.product_categories pc ON pc.id = pr.category_id
         LEFT JOIN public.commissions cm ON cm.contract_id = ct.id
         WHERE ct.status <> 'cancelled' ${demoSql('ct')}
         GROUP BY pr.name, pc.segment
         ORDER BY sales_count DESC, volume_cents DESC
         LIMIT 8`
      );
      const topPartners = await client.query(
        `SELECT pt.id, pt.name, pt.partner_type, pt.sla_hours,
                COUNT(DISTINCT l.id)::int AS leads_count,
                COUNT(DISTINCT ct.id) FILTER (WHERE ct.status = 'active')::int AS active_sales,
                COALESCE(SUM(cm.received_amount_cents), 0)::text AS received_cents,
                COALESCE(SUM(cm.expected_amount_cents + cm.approved_amount_cents), 0)::text AS pending_cents
         FROM public.partners pt
         LEFT JOIN public.leads l ON l.partner_id = pt.id ${demoSql('l')}
         LEFT JOIN public.contracts ct ON ct.partner_id = pt.id ${demoSql('ct')}
         LEFT JOIN public.commissions cm ON cm.partner_id = pt.id ${demoSql('cm')}
         GROUP BY pt.id, pt.name, pt.partner_type, pt.sla_hours
         ORDER BY active_sales DESC, leads_count DESC`
      );
      const sellerPerformance = await client.query(
        `SELECT s.id, s.display_name, s.susep_code, s.susep_verified, s.susep_valid_until, s.monthly_goal_cents,
                COUNT(DISTINCT l.id)::int AS leads_count,
                COUNT(DISTINCT ct.id) FILTER (WHERE ct.status = 'active')::int AS sales_count,
                COALESCE(SUM(ct.total_value_cents) FILTER (WHERE ct.status = 'active'), 0)::text AS sales_volume_cents,
                COALESCE(SUM(cm.seller_repasse_cents), 0)::text AS repasse_cents
         FROM public.sellers s
         LEFT JOIN public.leads l ON l.assigned_seller_id = s.id ${demoSql('l')}
         LEFT JOIN public.contracts ct ON ct.seller_id = s.id ${demoSql('ct')}
         LEFT JOIN public.commissions cm ON cm.seller_id = s.id ${demoSql('cm')}
         GROUP BY s.id, s.display_name, s.susep_code, s.susep_verified, s.susep_valid_until, s.monthly_goal_cents
         ORDER BY sales_count DESC`
      );
      const partners = await client.query(`SELECT * FROM public.partners ORDER BY created_at DESC`);
      const insurers = await client.query(`SELECT i.*, pt.name AS partner_name FROM public.insurers i JOIN public.partners pt ON pt.id = i.partner_id ORDER BY i.name`);
      const consortiumAdmins = await client.query(`SELECT ca.*, pt.name AS partner_name FROM public.consortium_administrators ca JOIN public.partners pt ON pt.id = ca.partner_id ORDER BY ca.name`);
      const products = await client.query(
        `SELECT pr.*, pc.name AS category_name, pc.segment, pt.name AS partner_name
         FROM public.products pr
         JOIN public.product_categories pc ON pc.id = pr.category_id
         JOIN public.partners pt ON pt.id = pr.partner_id
         ORDER BY pr.created_at DESC`
      );
      const categories = await client.query(`SELECT id, slug, name, segment, requires_susep_broker, is_active, sort_order FROM public.product_categories ORDER BY sort_order ASC`);
      const customers = await client.query(`SELECT * FROM public.customers ORDER BY created_at DESC LIMIT 100`);
      const sellers = await client.query(
        `SELECT s.*, p.email, p.susep_status, p.susep_segments AS profile_susep_segments
         FROM public.sellers s JOIN public.profiles p ON p.id = s.profile_id ORDER BY s.display_name`
      );
      const campaigns = await client.query(
        `SELECT c.*,
                (SELECT COUNT(*)::int FROM public.leads l WHERE l.campaign_id = c.id) AS leads_count,
                (SELECT COUNT(*)::int FROM public.leads l WHERE l.campaign_id = c.id AND l.stage IN ('venda_efetivada','pos_venda')) AS conversions_count
         FROM public.campaigns c ORDER BY c.created_at DESC`
      );
      const referrals = await client.query(
        `SELECT rf.*, cu.full_name AS referrer_name
         FROM public.referrals rf
         JOIN public.customers cu ON cu.id = rf.referrer_customer_id
         ORDER BY rf.created_at DESC LIMIT 50`
      );
      const renewals = await client.query(
        `SELECT rr.*, cu.full_name AS customer_name, prc.policy_number, prc.insured_asset_description
         FROM public.renewal_reminders rr
         JOIN public.customers cu ON cu.id = rr.customer_id
         LEFT JOIN public.policy_records prc ON prc.id = rr.policy_record_id
         ORDER BY rr.policy_end_date ASC LIMIT 50`
      );
      const integrations = await client.query(
        `SELECT id, organization_id, partner_id, name, provider_slug, provider_type, environment, modality, endpoint_url, auth_type,
                (encrypted_credentials IS NOT NULL) AS has_credentials,
                webhook_path, documentation_url, technical_notes, availability_status, timeout_ms, retry_max, rate_limit_per_min,
                credentials_expires_at, technical_owner, last_health_check_at, last_sync_at, last_error_message, is_active, is_demo, updated_at
         FROM public.integrations ORDER BY created_at DESC`
      );
      const integrationLogs = await client.query(
        `SELECT il.*, i.name AS integration_name
         FROM public.integration_logs il
         JOIN public.integrations i ON i.id = il.integration_id
         ORDER BY il.created_at DESC LIMIT 50`
      );
      const auditLogs = await client.query(
        `SELECT al.*, p.full_name AS actor_name
         FROM public.audit_logs al
         LEFT JOIN public.profiles p ON p.id = al.actor_profile_id
         ORDER BY al.created_at DESC LIMIT 80`
      );
      const consents = await client.query(
        `SELECT cr.*, p.full_name AS profile_name
         FROM public.consent_records cr
         LEFT JOIN public.profiles p ON p.id = cr.profile_id
         ORDER BY cr.granted_at DESC LIMIT 50`
      );
      const tickets = await client.query(
        `SELECT st.*, cu.full_name AS customer_name
         FROM public.support_tickets st
         JOIN public.customers cu ON cu.id = st.customer_id
         ORDER BY st.created_at DESC LIMIT 50`
      );
      const contracts = await client.query(
        `SELECT ct.*, cu.full_name AS customer_name, pr.name AS product_name, pt.name AS partner_name
         FROM public.contracts ct
         JOIN public.customers cu ON cu.id = ct.customer_id
         JOIN public.products pr ON pr.id = ct.product_id
         JOIN public.partners pt ON pt.id = ct.partner_id
         ORDER BY ct.created_at DESC LIMIT 60`
      );

      const leadsRow = kpiLeads.rows[0];
      const conversionRate =
        leadsRow.total_leads > 0
          ? Number(((leadsRow.won_leads / leadsRow.total_leads) * 100).toFixed(1))
          : 0;

      return {
        kpis: {
          ...kpiContracts.rows[0],
          ...kpiCommissions.rows[0],
          ...leadsRow,
          ...kpiOps.rows[0],
          conversionRate,
        },
        topProducts: topProducts.rows,
        topPartners: topPartners.rows,
        sellerPerformance: sellerPerformance.rows,
        partners: partners.rows,
        insurers: insurers.rows,
        consortiumAdmins: consortiumAdmins.rows,
        products: products.rows,
        categories: categories.rows,
        customers: customers.rows,
        sellers: sellers.rows,
        campaigns: campaigns.rows,
        referrals: referrals.rows,
        renewals: renewals.rows,
        integrations: integrations.rows,
        integrationLogs: integrationLogs.rows,
        auditLogs: auditLogs.rows,
        consents: consents.rows,
        tickets: tickets.rows,
        contracts: contracts.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/admin/overview GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar painel administrativo.' }, { status: 500 });
  }
}
