import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { getCurrentSession, isPartnerRole, isStaffRole, toRlsContext } from '@/lib/auth';

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!isPartnerRole(session.role) && !isStaffRole(session.role)) {
    return NextResponse.json({ error: 'Acesso restrito ao Portal de Parceiros.' }, { status: 403 });
  }

  if (isPartnerRole(session.role) && !session.partnerId) {
    return NextResponse.json({ error: 'Conta de parceiro sem organização parceira vinculada.' }, { status: 403 });
  }
  const scopedPartnerId = isPartnerRole(session.role) ? session.partnerId : null;

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      // Defesa em profundidade: PostgreSQL RLS (SET LOCAL ROLE protege_app) + filtro explícito por partner_id
      const [partnerInfo, leads, quotes, proposals, contracts, commissions, products, categories] = await Promise.all([
        scopedPartnerId
          ? client.query(`SELECT * FROM public.partners WHERE id = $1 LIMIT 1`, [scopedPartnerId])
          : client.query(`SELECT * FROM public.partners ORDER BY name LIMIT 1`),
        client.query(
          `SELECT l.*, pc.name AS category_name, pc.segment, pr.name AS product_name
           FROM public.leads l
           JOIN public.product_categories pc ON pc.id = l.product_category_id
           LEFT JOIN public.products pr ON pr.id = l.product_id
           WHERE ($1::uuid IS NULL OR l.partner_id = $1::uuid)
           ORDER BY l.created_at DESC LIMIT 80`,
          [scopedPartnerId]
        ),
        client.query(
          `SELECT qr.*, pc.name AS category_name, pc.segment, pc.requires_susep_broker, pr.name AS product_name, l.full_name AS lead_name, l.email AS lead_email
           FROM public.quote_requests qr
           JOIN public.product_categories pc ON pc.id = qr.product_category_id
           JOIN public.leads l ON l.id = qr.lead_id
           LEFT JOIN public.products pr ON pr.id = qr.product_id
           WHERE ($1::uuid IS NULL OR qr.partner_id = $1::uuid)
           ORDER BY qr.created_at DESC LIMIT 80`,
          [scopedPartnerId]
        ),
        client.query(
          `SELECT p.*, qr.protocol_number, pr.name AS product_name
           FROM public.proposals p
           JOIN public.quote_requests qr ON qr.id = p.quote_request_id
           JOIN public.products pr ON pr.id = p.product_id
           WHERE ($1::uuid IS NULL OR p.partner_id = $1::uuid)
           ORDER BY p.created_at DESC LIMIT 80`,
          [scopedPartnerId]
        ),
        client.query(
          `SELECT ct.*, cu.full_name AS customer_name, pr.name AS product_name
           FROM public.contracts ct
           JOIN public.customers cu ON cu.id = ct.customer_id
           JOIN public.products pr ON pr.id = ct.product_id
           WHERE ($1::uuid IS NULL OR ct.partner_id = $1::uuid)
           ORDER BY ct.created_at DESC LIMIT 80`,
          [scopedPartnerId]
        ),
        client.query(
          `SELECT cm.*, ct.contract_number, pr.name AS product_name
           FROM public.commissions cm
           JOIN public.contracts ct ON ct.id = cm.contract_id
           JOIN public.products pr ON pr.id = cm.product_id
           WHERE ($1::uuid IS NULL OR cm.partner_id = $1::uuid)
           ORDER BY cm.created_at DESC LIMIT 80`,
          [scopedPartnerId]
        ),
        client.query(
          `SELECT pr.*, pc.name AS category_name, pc.segment
           FROM public.products pr
           JOIN public.product_categories pc ON pc.id = pr.category_id
           WHERE ($1::uuid IS NULL OR pr.partner_id = $1::uuid)
           ORDER BY pr.name ASC`,
          [scopedPartnerId]
        ),
        client.query(`SELECT id, name, slug, segment FROM public.product_categories WHERE is_active = TRUE ORDER BY sort_order ASC`),
      ]);

      return {
        partner: partnerInfo.rows[0] ?? null,
        isolatedPartnerId: session.partnerId,
        leads: leads.rows,
        quotes: quotes.rows,
        proposals: proposals.rows,
        contracts: contracts.rows,
        commissions: commissions.rows,
        products: products.rows,
        categories: categories.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/partner/overview GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar portal do parceiro.' }, { status: 500 });
  }
}
