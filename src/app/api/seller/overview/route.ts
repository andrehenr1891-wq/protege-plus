import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { getCurrentSession, isStaffRole, toRlsContext } from '@/lib/auth';

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!isStaffRole(session.role) && session.role !== 'seller') {
    return NextResponse.json({ error: 'Acesso restrito ao Painel de Vendedores/Consultores.' }, { status: 403 });
  }

  const scopedSellerId = session.role === 'seller' ? session.sellerId : null;

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const [sellerInfo, leads, quotes, proposals, commissions, renewals, products] = await Promise.all([
        session.sellerId
          ? client.query(`SELECT * FROM public.sellers WHERE id = $1 LIMIT 1`, [session.sellerId])
          : client.query(`SELECT * FROM public.sellers WHERE profile_id = $1 LIMIT 1`, [session.userId]),
        client.query(
          `SELECT l.*, pc.name AS category_name, pc.segment, pc.requires_susep_broker, pr.name AS product_name, pt.name AS partner_name
           FROM public.leads l
           JOIN public.product_categories pc ON pc.id = l.product_category_id
           LEFT JOIN public.products pr ON pr.id = l.product_id
           LEFT JOIN public.partners pt ON pt.id = l.partner_id
           WHERE ($1::uuid IS NULL OR l.assigned_seller_id = $1::uuid)
           ORDER BY l.updated_at DESC LIMIT 100`,
          [scopedSellerId]
        ),
        client.query(
          `SELECT qr.*, pc.name AS category_name, pc.segment, pc.requires_susep_broker, pr.name AS product_name, l.full_name AS lead_name
           FROM public.quote_requests qr
           JOIN public.product_categories pc ON pc.id = qr.product_category_id
           JOIN public.leads l ON l.id = qr.lead_id
           LEFT JOIN public.products pr ON pr.id = qr.product_id
           WHERE ($1::uuid IS NULL OR l.assigned_seller_id = $1::uuid)
           ORDER BY qr.created_at DESC LIMIT 80`,
          [scopedSellerId]
        ),
        client.query(
          `SELECT p.*, qr.protocol_number, pr.name AS product_name, pt.name AS partner_name
           FROM public.proposals p
           JOIN public.quote_requests qr ON qr.id = p.quote_request_id
           JOIN public.leads l ON l.id = qr.lead_id
           JOIN public.products pr ON pr.id = p.product_id
           JOIN public.partners pt ON pt.id = p.partner_id
           WHERE ($1::uuid IS NULL OR l.assigned_seller_id = $1::uuid)
           ORDER BY p.created_at DESC LIMIT 80`,
          [scopedSellerId]
        ),
        client.query(
          `SELECT cm.*, ct.contract_number, pr.name AS product_name, pt.name AS partner_name
           FROM public.commissions cm
           JOIN public.contracts ct ON ct.id = cm.contract_id
           JOIN public.products pr ON pr.id = cm.product_id
           JOIN public.partners pt ON pt.id = cm.partner_id
           WHERE ($1::uuid IS NULL OR cm.seller_id = $1::uuid)
           ORDER BY cm.created_at DESC LIMIT 80`,
          [scopedSellerId]
        ),
        client.query(
          `SELECT rr.*, cu.full_name AS customer_name, prc.policy_number, prc.insured_asset_description
           FROM public.renewal_reminders rr
           JOIN public.customers cu ON cu.id = rr.customer_id
           LEFT JOIN public.policy_records prc ON prc.id = rr.policy_record_id
           WHERE ($1::uuid IS NULL OR rr.seller_id = $1::uuid)
           ORDER BY rr.policy_end_date ASC LIMIT 30`,
          [session.sellerId]
        ),
        client.query(
          `SELECT pr.id, pr.name, pc.segment, pc.requires_susep_broker, pt.name AS partner_name
           FROM public.products pr
           JOIN public.product_categories pc ON pc.id = pr.category_id
           JOIN public.partners pt ON pt.id = pr.partner_id
           WHERE pr.active = TRUE AND pr.availability_status = 'available'
           ORDER BY pr.name`
        ),
      ]);

      return {
        seller: sellerInfo.rows[0] ?? null,
        sessionSusep: {
          code: session.susepCode,
          status: session.susepStatus,
          segments: session.susepSegments,
          validUntil: session.susepValidUntil,
        },
        leads: leads.rows,
        quotes: quotes.rows,
        proposals: proposals.rows,
        commissions: commissions.rows,
        renewals: renewals.rows,
        products: products.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/seller/overview GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar painel do vendedor.' }, { status: 500 });
  }
}
