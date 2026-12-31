import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { getCurrentSession, hasPermission, isPartnerRole, toRlsContext } from '@/lib/auth';
import { formatBRL, formatDateBR, formatDateTimeBR } from '@/lib/format';
import { generateReportCsv, generateReportPdf } from '@/lib/pdf-export';

type ReportType =
  | 'sales'
  | 'commissions'
  | 'quotes_by_product'
  | 'quotes_by_provider'
  | 'top_products'
  | 'conversion'
  | 'sellers'
  | 'partners'
  | 'loss_reasons'
  | 'recurring_customers'
  | 'renewals'
  | 'avg_service_time';

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'reports.export')) {
    return NextResponse.json({ error: 'Sem permissão para exportar relatórios.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const type = (searchParams.get('type') || 'commissions') as ReportType;
  const format = (searchParams.get('format') || 'csv').toLowerCase();
  const demo = searchParams.get('demo') || 'all';
  const days = Math.max(1, Math.min(1095, Number(searchParams.get('days') || '365') || 365));
  const scopedPartnerId = isPartnerRole(session.role) ? session.partnerId : null;
  const demoSql = (alias: string) =>
    demo === 'real' ? `AND ${alias}.is_demo = FALSE` : demo === 'demo' ? `AND ${alias}.is_demo = TRUE` : '';

  try {
    const result = await withRlsContext(toRlsContext(session), async (client) => {
      switch (type) {
        case 'sales': {
          const { rows } = await client.query(
            `SELECT ct.contract_number, cu.full_name AS customer_name, pr.name AS product_name,
                    pt.name AS partner_name, ct.segment, ct.total_value_cents, ct.status,
                    ct.partner_confirmation_status, ct.starts_at
             FROM public.contracts ct
             JOIN public.customers cu ON cu.id = ct.customer_id
             JOIN public.products pr ON pr.id = ct.product_id
             JOIN public.partners pt ON pt.id = ct.partner_id
             WHERE ct.created_at >= NOW() - ($1 || ' days')::interval
               AND ($2::uuid IS NULL OR ct.partner_id = $2::uuid)
               ${demoSql('ct')}
             ORDER BY ct.created_at DESC LIMIT 500`,
            [days, scopedPartnerId]
          );
          return {
            title: 'Relatorio de Vendas e Contratos',
            columns: [
              { key: 'contract_number', label: 'Contrato' },
              { key: 'customer_name', label: 'Cliente' },
              { key: 'product_name', label: 'Produto' },
              { key: 'partner_name', label: 'Parceiro' },
              { key: 'value', label: 'Valor' },
              { key: 'status', label: 'Status' },
              { key: 'confirmed', label: 'Confirmacao' },
            ],
            rows: rows.map((r) => ({
              contract_number: r.contract_number,
              customer_name: r.customer_name,
              product_name: r.product_name,
              partner_name: r.partner_name,
              value: formatBRL(r.total_value_cents),
              status: r.status,
              confirmed: r.partner_confirmation_status,
            })),
          };
        }

        case 'quotes_by_product': {
          const { rows } = await client.query(
            `SELECT pc.name AS category_name, pc.segment, COUNT(qr.id)::int AS quotes_count,
                    COUNT(qr.id) FILTER (WHERE qr.status IN ('proposals_received','selected','contracted'))::int AS with_proposals
             FROM public.quote_requests qr
             JOIN public.product_categories pc ON pc.id = qr.product_category_id
             WHERE qr.created_at >= NOW() - ($1 || ' days')::interval
               AND ($2::uuid IS NULL OR qr.partner_id = $2::uuid)
               ${demoSql('qr')}
             GROUP BY pc.name, pc.segment
             ORDER BY quotes_count DESC`,
            [days, scopedPartnerId]
          );
          return {
            title: 'Relatorio de Cotacoes por Produto',
            columns: [
              { key: 'category_name', label: 'Categoria / Produto' },
              { key: 'segment', label: 'Segmento' },
              { key: 'quotes_count', label: 'Total Cotacoes' },
              { key: 'with_proposals', label: 'Com Propostas' },
            ],
            rows,
          };
        }

        case 'quotes_by_provider': {
          const { rows } = await client.query(
            `SELECT COALESCE(pt.name, 'Sem parceiro') AS partner_name, COUNT(qr.id)::int AS quotes_count,
                    COUNT(DISTINCT p.id)::int AS proposals_sent
             FROM public.quote_requests qr
             LEFT JOIN public.partners pt ON pt.id = qr.partner_id
             LEFT JOIN public.proposals p ON p.quote_request_id = qr.id
             WHERE qr.created_at >= NOW() - ($1 || ' days')::interval
               AND ($2::uuid IS NULL OR qr.partner_id = $2::uuid)
               ${demoSql('qr')}
             GROUP BY pt.name
             ORDER BY quotes_count DESC`,
            [days, scopedPartnerId]
          );
          return {
            title: 'Relatorio de Cotacoes por Fornecedor',
            columns: [
              { key: 'partner_name', label: 'Fornecedor / Parceiro' },
              { key: 'quotes_count', label: 'Cotacoes' },
              { key: 'proposals_sent', label: 'Propostas Emitidas' },
            ],
            rows,
          };
        }

        case 'sellers': {
          const { rows } = await client.query(
            `SELECT s.display_name, COALESCE(s.susep_code, 'N/A') AS susep_code,
                    COUNT(DISTINCT l.id)::int AS leads_count,
                    COUNT(DISTINCT ct.id) FILTER (WHERE ct.status <> 'cancelled')::int AS sales_count,
                    COALESCE(SUM(cm.seller_repasse_cents), 0)::text AS repasse_cents
             FROM public.sellers s
             LEFT JOIN public.leads l ON l.assigned_seller_id = s.id ${demoSql('l')}
             LEFT JOIN public.contracts ct ON ct.seller_id = s.id ${demoSql('ct')}
             LEFT JOIN public.commissions cm ON cm.seller_id = s.id ${demoSql('cm')}
             GROUP BY s.id, s.display_name, s.susep_code
             ORDER BY sales_count DESC`
          );
          return {
            title: 'Desempenho de Vendedores e Corretores',
            columns: [
              { key: 'display_name', label: 'Consultor / Corretor' },
              { key: 'susep_code', label: 'SUSEP' },
              { key: 'leads_count', label: 'Leads' },
              { key: 'sales_count', label: 'Vendas' },
              { key: 'repasse', label: 'Repasse' },
            ],
            rows: rows.map((r) => ({ ...r, repasse: formatBRL(r.repasse_cents) })),
          };
        }

        case 'partners': {
          const { rows } = await client.query(
            `SELECT pt.name, pt.partner_type, pt.partnership_stage, pt.cnpj,
                    COUNT(DISTINCT ct.id) FILTER (WHERE ct.status <> 'cancelled')::int AS active_sales,
                    COALESCE(SUM(cm.received_amount_cents), 0)::text AS received_cents
             FROM public.partners pt
             LEFT JOIN public.contracts ct ON ct.partner_id = pt.id ${demoSql('ct')}
             LEFT JOIN public.commissions cm ON cm.partner_id = pt.id ${demoSql('cm')}
             WHERE ($1::uuid IS NULL OR pt.id = $1::uuid)
             GROUP BY pt.id, pt.name, pt.partner_type, pt.partnership_stage, pt.cnpj
             ORDER BY active_sales DESC`,
            [scopedPartnerId]
          );
          return {
            title: 'Desempenho de Parceiros e Fornecedores',
            columns: [
              { key: 'name', label: 'Parceiro' },
              { key: 'partner_type', label: 'Tipo' },
              { key: 'partnership_stage', label: 'Estagio' },
              { key: 'active_sales', label: 'Contratos' },
              { key: 'received', label: 'Comissao Recebida' },
            ],
            rows: rows.map((r) => ({ ...r, received: formatBRL(r.received_cents) })),
          };
        }

        case 'loss_reasons': {
          const { rows } = await client.query(
            `SELECT COALESCE(NULLIF(TRIM(loss_reason), ''), 'Nao informado') AS loss_reason,
                    COUNT(*)::int AS lost_count,
                    COALESCE(SUM(estimated_value_cents), 0)::text AS lost_value_cents
             FROM public.leads l
             WHERE l.stage = 'perdido'
               AND ($1::uuid IS NULL OR l.partner_id = $1::uuid)
               ${demoSql('l')}
             GROUP BY 1 ORDER BY lost_count DESC`,
            [scopedPartnerId]
          );
          return {
            title: 'Relatorio de Motivos de Perda (CRM)',
            columns: [
              { key: 'loss_reason', label: 'Motivo de Perda' },
              { key: 'lost_count', label: 'Oportunidades' },
              { key: 'lost_value', label: 'Valor Perdido Est.' },
            ],
            rows: rows.map((r) => ({ ...r, lost_value: formatBRL(r.lost_value_cents) })),
          };
        }

        case 'renewals': {
          const { rows } = await client.query(
            `SELECT pr.policy_number, pr.insured_asset_description, pr.ends_at, pr.premium_cents,
                    c.full_name AS customer_name, pt.name AS partner_name
             FROM public.policy_records pr
             JOIN public.contracts ct ON ct.id = pr.contract_id
             JOIN public.customers c ON c.id = ct.customer_id
             JOIN public.partners pt ON pt.id = ct.partner_id
             WHERE pr.ends_at <= CURRENT_DATE + 120
               AND ($1::uuid IS NULL OR ct.partner_id = $1::uuid)
             ORDER BY pr.ends_at ASC`,
            [scopedPartnerId]
          );
          return {
            title: 'Relatorio de Renovacoes Proximas',
            columns: [
              { key: 'policy_number', label: 'Apolice' },
              { key: 'customer_name', label: 'Cliente' },
              { key: 'partner_name', label: 'Seguradora' },
              { key: 'asset', label: 'Bem Segurado' },
              { key: 'ends_at', label: 'Vencimento' },
              { key: 'premium', label: 'Premio' },
            ],
            rows: rows.map((r) => ({
              policy_number: r.policy_number,
              customer_name: r.customer_name,
              partner_name: r.partner_name,
              asset: r.insured_asset_description,
              ends_at: formatDateBR(r.ends_at),
              premium: formatBRL(r.premium_cents),
            })),
          };
        }

        case 'top_products': {
          const { rows } = await client.query(
            `SELECT pc.name AS category_name, pc.segment,
                    COUNT(DISTINCT l.id)::int AS leads_count,
                    COUNT(DISTINCT qr.id)::int AS quotes_count,
                    COUNT(DISTINCT ct.id) FILTER (WHERE ct.status <> 'cancelled')::int AS sales_count
             FROM public.product_categories pc
             LEFT JOIN public.leads l ON l.product_category_id = pc.id ${demoSql('l')}
             LEFT JOIN public.quote_requests qr ON qr.product_category_id = pc.id ${demoSql('qr')}
             LEFT JOIN public.products pr ON pr.category_id = pc.id
             LEFT JOIN public.contracts ct ON ct.product_id = pr.id ${demoSql('ct')}
             GROUP BY pc.id, pc.name, pc.segment
             ORDER BY leads_count DESC, quotes_count DESC`,
          );
          return {
            title: 'Produtos Mais Procurados (Demanda e Vendas)',
            columns: [
              { key: 'category_name', label: 'Categoria / Produto' },
              { key: 'segment', label: 'Segmento' },
              { key: 'leads_count', label: 'Leads' },
              { key: 'quotes_count', label: 'Cotacoes' },
              { key: 'sales_count', label: 'Vendas' },
            ],
            rows,
          };
        }

        case 'conversion': {
          const { rows } = await client.query(
            `SELECT COALESCE(NULLIF(TRIM(l.source_channel), ''), 'direto') AS source_channel,
                    COUNT(*)::int AS total_leads,
                    COUNT(*) FILTER (WHERE l.stage IN ('venda_efetivada','pos_venda'))::int AS won_leads,
                    ROUND(
                      (COUNT(*) FILTER (WHERE l.stage IN ('venda_efetivada','pos_venda'))::numeric / NULLIF(COUNT(*), 0)) * 100,
                      1
                    )::text AS conversion_pct
             FROM public.leads l
             WHERE l.created_at >= NOW() - ($1 || ' days')::interval
               AND ($2::uuid IS NULL OR l.partner_id = $2::uuid)
               ${demoSql('l')}
             GROUP BY 1 ORDER BY total_leads DESC`,
            [days, scopedPartnerId]
          );
          return {
            title: 'Taxa de Conversao por Canal de Origem',
            columns: [
              { key: 'source_channel', label: 'Canal de Origem' },
              { key: 'total_leads', label: 'Total Leads' },
              { key: 'won_leads', label: 'Vendas Efetivadas' },
              { key: 'conversion_pct', label: 'Conversao (%)' },
            ],
            rows: rows.map((r) => ({ ...r, conversion_pct: `${r.conversion_pct ?? 0}%` })),
          };
        }

        case 'recurring_customers': {
          const { rows } = await client.query(
            `SELECT c.full_name, c.email, c.person_type,
                    COUNT(DISTINCT qr.id)::int AS quotes_count,
                    COUNT(DISTINCT ct.id) FILTER (WHERE ct.status <> 'cancelled')::int AS contracts_count
             FROM public.customers c
             LEFT JOIN public.quote_requests qr ON qr.customer_id = c.id ${demoSql('qr')}
             LEFT JOIN public.contracts ct ON ct.customer_id = c.id ${demoSql('ct')}
             GROUP BY c.id, c.full_name, c.email, c.person_type
             HAVING COUNT(DISTINCT qr.id) >= 2 OR COUNT(DISTINCT ct.id) >= 2
             ORDER BY contracts_count DESC, quotes_count DESC`
          );
          return {
            title: 'Clientes Recorrentes (2+ Cotacoes ou Contratos)',
            columns: [
              { key: 'full_name', label: 'Cliente' },
              { key: 'email', label: 'E-mail' },
              { key: 'person_type', label: 'Tipo' },
              { key: 'quotes_count', label: 'Cotacoes' },
              { key: 'contracts_count', label: 'Contratos Ativos' },
            ],
            rows,
          };
        }

        case 'avg_service_time': {
          const { rows } = await client.query(
            `SELECT
               COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (p.created_at - qr.created_at)) / 3600.0)::numeric, 2), 0)::text AS avg_quote_to_proposal_hours,
               COUNT(DISTINCT qr.id)::int AS quotes_measured,
               COALESCE((
                 SELECT ROUND(AVG(EXTRACT(EPOCH FROM (st.updated_at - st.created_at)) / 3600.0)::numeric, 2)::text
                 FROM public.support_tickets st WHERE st.status IN ('resolved', 'closed')
               ), '0') AS avg_ticket_resolution_hours
             FROM public.quote_requests qr
             LEFT JOIN public.proposals p ON p.quote_request_id = qr.id
             WHERE qr.created_at >= NOW() - ($1 || ' days')::interval
               AND ($2::uuid IS NULL OR qr.partner_id = $2::uuid)
               ${demoSql('qr')}`,
            [days, scopedPartnerId]
          );
          const m = rows[0] || {};
          return {
            title: 'Tempo Medio de Atendimento (SLA Operacional)',
            columns: [
              { key: 'metric', label: 'Indicador SLA' },
              { key: 'value', label: 'Valor Medido' },
            ],
            rows: [
              { metric: 'Tempo medio Cotacao -> 1a Proposta (horas)', value: `${m.avg_quote_to_proposal_hours ?? 0}h` },
              { metric: 'Cotacoes medidas no periodo', value: String(m.quotes_measured ?? 0) },
              { metric: 'Tempo medio de resolucao de chamados (horas)', value: `${m.avg_ticket_resolution_hours ?? 0}h` },
            ],
          };
        }

        case 'commissions':
        default: {
          const { rows } = await client.query(
            `SELECT ct.contract_number, pt.name AS partner_name, pr.name AS product_name,
                    cm.contracted_amount_cents, cm.expected_amount_cents, cm.received_amount_cents,
                    cm.clawback_amount_cents, cm.net_amount_cents, cm.status, cm.reconciliation_ref
             FROM public.commissions cm
             JOIN public.contracts ct ON ct.id = cm.contract_id
             JOIN public.partners pt ON pt.id = cm.partner_id
             JOIN public.products pr ON pr.id = cm.product_id
             WHERE cm.created_at >= NOW() - ($1 || ' days')::interval
               AND ($2::uuid IS NULL OR cm.partner_id = $2::uuid)
               ${demoSql('cm')}
             ORDER BY cm.created_at DESC LIMIT 500`,
            [days, scopedPartnerId]
          );
          return {
            title: 'Relatorio Financeiro de Comissoes (5 Estados)',
            columns: [
              { key: 'contract_number', label: 'Contrato' },
              { key: 'partner_name', label: 'Parceiro' },
              { key: 'contracted', label: 'Contratada' },
              { key: 'expected', label: 'Prevista' },
              { key: 'received', label: 'Recebida (Caixa)' },
              { key: 'net', label: 'Liquida' },
              { key: 'status', label: 'Status' },
            ],
            rows: rows.map((r) => ({
              contract_number: r.contract_number,
              partner_name: r.partner_name,
              contracted: formatBRL(r.contracted_amount_cents),
              expected: formatBRL(r.expected_amount_cents),
              received: formatBRL(r.received_amount_cents),
              net: formatBRL(r.net_amount_cents),
              status: r.status,
            })),
          };
        }
      }
    });

    const dateTag = new Date().toISOString().slice(0, 10);
    const filename = `protege-${type}-${dateTag}.${format === 'pdf' ? 'pdf' : 'csv'}`;

    if (format === 'pdf') {
      const pdfBuf = generateReportPdf({
        title: result.title,
        subtitle: `Periodo: ultimos ${days} dias | Escopo: ${demo.toUpperCase()}`,
        generatedAt: formatDateTimeBR(new Date()),
        columns: result.columns,
        rows: result.rows,
      });
      return new NextResponse(new Uint8Array(pdfBuf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'private, no-store',
        },
      });
    }

    const csv = generateReportCsv(result.columns, result.rows);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('[api/reports/export GET]', err);
    return NextResponse.json({ error: 'Erro ao exportar relatório.' }, { status: 500 });
  }
}
