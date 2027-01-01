import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { getCurrentSession, hasPermission, toRlsContext } from '@/lib/auth';
import { formatBRL, formatDateTimeBR } from '@/lib/format';
import { generateReportCsv, generateReportPdf } from '@/lib/pdf-export';
import { verifyFinancialAuditChain } from '@/lib/revenue/audit';

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'financial_audit.read')) {
    return NextResponse.json({ error: 'Acesso restrito à trilha de auditoria financeira.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const format = (searchParams.get('format') || 'json').toLowerCase();
  const reportKind = (searchParams.get('kind') || 'audit').toLowerCase();
  const entityType = searchParams.get('entityType');

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      if (reportKind === 'profitability') {
        const rows = await client.query(
          `SELECT rc.operation_key, rc.model_code, rc.calculation_base, rc.acquisition_channel,
                  COALESCE(pt.name, 'Direto') AS partner_name,
                  COALESCE(pr.name, 'N/A') AS product_name,
                  rc.platform_amount_cents, rc.participant_amount_cents, rc.received_amount_cents,
                  rc.reversed_amount_cents, rc.status, rc.created_at
           FROM public.remuneration_calculations rc
           LEFT JOIN public.partners pt ON pt.id = rc.partner_id
           LEFT JOIN public.products pr ON pr.id = rc.product_id
           WHERE rc.organization_id = $1
           ORDER BY rc.created_at DESC LIMIT 300`,
          [session.organizationId]
        );
        return { kind: 'profitability' as const, rows: rows.rows };
      }

      const logs = await client.query(
        `SELECT f.id, f.action, f.entity_type, f.entity_id, f.actor_role, f.reason,
                f.previous_state, f.new_state, f.related_contract_id, f.affected_participant_id,
                f.related_operation_id, f.ip_address, f.previous_hash, f.entry_hash, f.created_at,
                p.full_name AS actor_name, p.email AS actor_email
         FROM public.financial_audit_logs f
         LEFT JOIN public.profiles p ON p.id = f.actor_profile_id
         WHERE f.organization_id = $1
           AND ($2::text IS NULL OR f.entity_type = $2::text)
         ORDER BY f.created_at DESC LIMIT 200`,
        [session.organizationId, entityType || null]
      );
      const chain = await verifyFinancialAuditChain(client, session.organizationId);
      return { kind: 'audit' as const, logs: logs.rows, chain };
    });

    if (format === 'csv' || format === 'pdf') {
      const dateTag = new Date().toISOString().slice(0, 10);
      if (data.kind === 'profitability') {
        const columns = [
          { key: 'operation_key', label: 'Operacao' },
          { key: 'model_code', label: 'Modelo' },
          { key: 'partner_name', label: 'Parceiro' },
          { key: 'platform', label: 'Receita Plataforma' },
          { key: 'participant', label: 'Participante' },
          { key: 'received', label: 'Recebido' },
          { key: 'status', label: 'Status' },
        ];
        const mapped = data.rows.map((r) => ({
          operation_key: r.operation_key,
          model_code: r.model_code,
          partner_name: r.partner_name,
          platform: formatBRL(r.platform_amount_cents),
          participant: formatBRL(r.participant_amount_cents),
          received: formatBRL(r.received_amount_cents),
          status: r.status,
        }));
        if (format === 'pdf') {
          const pdf = generateReportPdf({
            title: 'Relatorio de Rentabilidade e Monetizacao (Privado)',
            subtitle: 'Revenue Engine PROTEGE+ — Dados Reais Auditados',
            generatedAt: formatDateTimeBR(new Date()),
            columns,
            rows: mapped,
          });
          return new NextResponse(new Uint8Array(pdf), {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'Content-Disposition': `attachment; filename="protege-rentabilidade-${dateTag}.pdf"`,
              'Cache-Control': 'private, no-store',
            },
          });
        }
        return new NextResponse(generateReportCsv(columns, mapped), {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="protege-rentabilidade-${dateTag}.csv"`,
            'Cache-Control': 'private, no-store',
          },
        });
      }

      const columns = [
        { key: 'created_at', label: 'Data/Hora' },
        { key: 'actor', label: 'Responsavel' },
        { key: 'action', label: 'Acao' },
        { key: 'entity', label: 'Entidade' },
        { key: 'reason', label: 'Motivo' },
        { key: 'hash', label: 'Hash SHA-256' },
      ];
      const mapped = data.logs.map((l) => ({
        created_at: formatDateTimeBR(l.created_at),
        actor: `${l.actor_name || 'Sistema'} (${l.actor_role})`,
        action: l.action,
        entity: `${l.entity_type}:${String(l.entity_id).slice(0, 12)}`,
        reason: l.reason || '-',
        hash: String(l.entry_hash).slice(0, 16),
      }));
      if (format === 'pdf') {
        const pdf = generateReportPdf({
          title: 'Trilha de Auditoria Financeira Imutavel (SHA-256)',
          subtitle: `Cadeia integra: ${data.chain.chainIntact ? 'SIM' : 'ALERTA'} | Registros: ${data.chain.totalEntries}`,
          generatedAt: formatDateTimeBR(new Date()),
          columns,
          rows: mapped,
        });
        return new NextResponse(new Uint8Array(pdf), {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="protege-auditoria-financeira-${dateTag}.pdf"`,
            'Cache-Control': 'private, no-store',
          },
        });
      }
      return new NextResponse(generateReportCsv(columns, mapped), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="protege-auditoria-financeira-${dateTag}.csv"`,
          'Cache-Control': 'private, no-store',
        },
      });
    }

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/remuneration/audit GET]', err);
    return NextResponse.json({ error: 'Erro ao consultar auditoria financeira.' }, { status: 500 });
  }
}
