import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withPublicContext } from '@/lib/db';

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  try {
    const { searchParams } = new URL(request.url);
    const segment = searchParams.get('segment');
    const categorySlug = searchParams.get('category');

    const data = await withPublicContext(async (client) => {
      const catParams: unknown[] = [];
      let catWhere = 'WHERE is_active = TRUE';
      if (segment) {
        catParams.push(segment);
        catWhere += ` AND segment = $${catParams.length}`;
      }
      if (categorySlug) {
        catParams.push(categorySlug);
        catWhere += ` AND slug = $${catParams.length}`;
      }

      const categories = await client.query(
        `SELECT id, slug, name, segment, short_description, full_description, icon_name, requires_susep_broker, dynamic_form_schema, commercial_rules, seo_title, seo_description, sort_order
         FROM public.product_categories ${catWhere}
         ORDER BY sort_order ASC`,
        catParams
      );

      const products = await client.query(
        `SELECT
          pr.id, pr.slug, pr.name, pr.summary, pr.quoting_modality, pr.partner_redirect_url,
          pr.availability_status, pr.coverages_info, pr.exclusions_info, pr.consortium_params,
          pr.susep_process_number, pr.is_demo,
          pc.id AS category_id, pc.slug AS category_slug, pc.name AS category_name, pc.segment, pc.requires_susep_broker,
          pt.id AS partner_id, pt.name AS partner_name, pt.partner_type, pt.regulatory_authority, pt.regulatory_code, pt.sla_hours,
          ins.name AS insurer_name, ins.susep_registration_code,
          ca.name AS consortium_admin_name, ca.bcb_authorization_code
         FROM public.products pr
         JOIN public.product_categories pc ON pc.id = pr.category_id
         JOIN public.partners pt ON pt.id = pr.partner_id
         LEFT JOIN public.insurers ins ON ins.id = pr.insurer_id
         LEFT JOIN public.consortium_administrators ca ON ca.id = pr.consortium_administrator_id
         WHERE pr.active = TRUE AND pt.approval_status = 'approved' AND pt.active = TRUE
         ORDER BY pr.availability_status ASC, pr.name ASC`
      );

      const partners = await client.query(
        `SELECT id, name, legal_name, cnpj, partner_type, regulatory_authority, regulatory_code, description, sla_hours, website, is_demo
         FROM public.partners
         WHERE approval_status = 'approved' AND active = TRUE
         ORDER BY partner_type, name`
      );

      const administrators = await client.query(
        `SELECT id, partner_id, name, cnpj, bcb_authorization_code, segments, default_adjustment_index,
                default_admin_fee_pct, default_reserve_fund_pct, default_insurance_pct,
                min_term_months, max_term_months, bid_rules_summary, is_demo
         FROM public.consortium_administrators
         WHERE active = TRUE
         ORDER BY default_admin_fee_pct ASC`
      );

      return {
        categories: categories.rows,
        products: products.rows,
        partners: partners.rows,
        consortiumAdministrators: administrators.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/catalog]', err);
    return NextResponse.json({ error: 'Erro ao carregar catálogo.' }, { status: 500 });
  }
}
