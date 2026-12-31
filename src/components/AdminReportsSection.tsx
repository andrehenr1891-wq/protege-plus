'use client';

import { useEffect, useState } from 'react';
import { FileDown, BarChart3, Clock, AlertCircle } from 'lucide-react';
import { formatBRL, formatDateBR } from '@/lib/format';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;

const EXPORTABLE_REPORTS = [
  { key: 'commissions', label: '1. Comissões por Período (5 Estados)' },
  { key: 'sales', label: '2. Vendas & Contratos por Período' },
  { key: 'quotes_by_product', label: '3. Cotações por Produto' },
  { key: 'quotes_by_provider', label: '4. Cotações por Fornecedor' },
  { key: 'top_products', label: '5. Produtos Mais Procurados' },
  { key: 'conversion', label: '6. Taxa de Conversão por Canal' },
  { key: 'loss_reasons', label: '7. Motivos de Perda (CRM)' },
  { key: 'sellers', label: '8. Desempenho de Vendedores' },
  { key: 'partners', label: '9. Desempenho de Parceiros' },
  { key: 'recurring_customers', label: '10. Clientes Recorrentes' },
  { key: 'renewals', label: '11. Renovações Próximas' },
  { key: 'avg_service_time', label: '12. Tempo Médio de Atendimento (SLA)' },
] as const;

export function AdminReportsSection({ demoFilter, daysFilter }: { demoFilter: string; daysFilter: string }) {
  const [reports, setReports] = useState<AnyRow | null>(null);
  const [selectedExport, setSelectedExport] = useState<string>('commissions');

  useEffect(() => {
    fetch(`/api/reports?demo=${demoFilter}&days=${daysFilter}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setReports(j))
      .catch(() => {});
  }, [demoFilter, daysFilter]);

  if (!reports) return null;

  const qs = `type=${selectedExport}&demo=${demoFilter}&days=${daysFilter}`;

  return (
    <div className="protege-card p-6 space-y-5 text-xs">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#155EEF]" /> Inteligência Comercial & Exportação Real (CSV e PDF)
          </h2>
          <p className="text-slate-600 mt-0.5">
            Todos os 12 relatórios consultam dados reais do PostgreSQL conforme filtros ativos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Tipo de relatório para exportar"
            value={selectedExport}
            onChange={(e) => setSelectedExport(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
          >
            {EXPORTABLE_REPORTS.map((r) => (
              <option key={r.key} value={r.key}>{r.label}</option>
            ))}
          </select>
          <a
            href={`/api/reports/export?${qs}&format=csv`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 text-white font-semibold hover:bg-emerald-800"
          >
            <FileDown className="w-3.5 h-3.5" /> Exportar CSV
          </a>
          <a
            href={`/api/reports/export?${qs}&format=pdf`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]"
          >
            <FileDown className="w-3.5 h-3.5" /> Exportar PDF
          </a>
        </div>
      </div>

      {/* SLA / Tempo Médio de Atendimento + Conversão por Canal + Motivos de Perda */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <p className="font-bold text-[#0B1F3A] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#0D9488]" /> Tempo Médio de Atendimento
          </p>
          <p>
            Cotação → 1ª Proposta: <strong>{reports.serviceTimes?.avg_quote_to_proposal_hours ?? 0}h</strong>
          </p>
          <p>
            Resolução de Chamados: <strong>{reports.serviceTimes?.avg_ticket_resolution_hours ?? 0}h</strong>
          </p>
          <p className="text-[11px] text-slate-500">
            Clientes recorrentes (2+ cotações/contratos): <strong>{(reports.recurringCustomers || []).length}</strong>
          </p>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <p className="font-bold text-[#0B1F3A]">Conversão por Canal de Origem</p>
          <div className="space-y-1 max-h-32 overflow-y-auto">
            {(reports.conversionByChannel || []).map((c: AnyRow, i: number) => (
              <div key={i} className="flex justify-between">
                <span>{c.source_channel} ({c.total_leads} leads)</span>
                <strong className="text-[#155EEF] tabular-nums">{c.conversion_pct}%</strong>
              </div>
            ))}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <p className="font-bold text-[#0B1F3A] flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 text-rose-600" /> Motivos de Perda & Renovações
          </p>
          {(reports.lossReasons || []).slice(0, 3).map((lr: AnyRow, i: number) => (
            <p key={i} className="text-rose-800">
              • {lr.loss_reason}: <strong>{lr.lost_count}</strong> ({formatBRL(lr.lost_value_cents)})
            </p>
          ))}
          <p className="text-[11px] text-slate-600 pt-1">
            Renovações nos próximos 90 dias: <strong>{(reports.upcomingRenewals || []).length}</strong>
            {(reports.upcomingRenewals || [])[0] ? ` (próx.: ${formatDateBR(reports.upcomingRenewals[0].policy_end_date)})` : ''}
          </p>
        </div>
      </div>

      {/* Cotações por Produto & Por Fornecedor */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 space-y-2">
          <p className="font-bold text-[#0B1F3A]">Produtos Mais Procurados / Cotações por Produto</p>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {(reports.mostDemandedProducts || []).map((p: AnyRow, i: number) => (
              <div key={i} className="flex justify-between py-1 border-b border-slate-100 last:border-0">
                <span><strong>{p.category_name}</strong> ({p.segment})</span>
                <span className="tabular-nums">{p.leads_count} leads • {p.quotes_count} cotações</span>
              </div>
            ))}
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 space-y-2">
          <p className="font-bold text-[#0B1F3A]">Cotações & Conversões por Fornecedor</p>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {(reports.quotesByProvider || []).map((p: AnyRow, i: number) => (
              <div key={i} className="flex justify-between py-1 border-b border-slate-100 last:border-0">
                <span className="font-semibold">{p.partner_name}</span>
                <span className="tabular-nums">{p.quotes_count} cot. • {p.proposals_sent} prop. • {p.contracts_closed} vend.</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
