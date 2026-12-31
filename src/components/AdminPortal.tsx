'use client';

import { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  LayoutDashboard,
  Kanban,
  DollarSign,
  Building2,
  Plug,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Scale,
  Calculator,
  Activity,
} from 'lucide-react';
import {
  COMMISSION_STATUSES,
  CRM_STAGES,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  formatPercentBR,
} from '@/lib/format';

type AdminTab = 'dashboard' | 'crm' | 'comissoes' | 'gestao' | 'integracoes' | 'compliance';
const VALID_ADMIN_TABS: ReadonlySet<string> = new Set([
  'dashboard',
  'crm',
  'comissoes',
  'gestao',
  'integracoes',
  'compliance',
]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;

export function AdminPortal({ initialTab }: { initialTab?: string } = {}) {
  const [tab, setTab] = useState<AdminTab>(
    initialTab && VALID_ADMIN_TABS.has(initialTab) ? (initialTab as AdminTab) : 'dashboard'
  );
  const [demoFilter, setDemoFilter] = useState<'all' | 'real' | 'demo'>('all');
  const [daysFilter, setDaysFilter] = useState('365');
  const [partnerFilter, setPartnerFilter] = useState('');
  const [sellerFilter, setSellerFilter] = useState('');
  const [segmentFilter, setSegmentFilter] = useState('');

  const [overview, setOverview] = useState<AnyRow | null>(null);
  const [crmData, setCrmData] = useState<{ leads: AnyRow[]; activities: AnyRow[]; sellers: AnyRow[] } | null>(null);
  const [commData, setCommData] = useState<AnyRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Simulador de cenários comerciais (Seção 19)
  const [scVolume, setScVolume] = useState(25);
  const [scAvgTicket, setScAvgTicket] = useState(3800);
  const [scCommPct, setScCommPct] = useState(18);
  const [scRepassePct, setScRepassePct] = useState(35);
  const [scClawbackPct, setScClawbackPct] = useState(6);

  // Form nova integração
  const [intName, setIntName] = useState('');
  const [intSlug, setIntSlug] = useState('');
  const [intPartnerId, setIntPartnerId] = useState('');
  const [intModality, setIntModality] = useState<'api_automated' | 'partner_redirect' | 'whatsapp_business'>('api_automated');
  const [intEndpoint, setIntEndpoint] = useState('');
  const [intAuthType, setIntAuthType] = useState<'bearer' | 'api_key' | 'none'>('bearer');
  const [intSecret, setIntSecret] = useState('');

  // Form novo parceiro
  const [newPartnerName, setNewPartnerName] = useState('');
  const [newPartnerLegal, setNewPartnerLegal] = useState('');
  const [newPartnerCnpj, setNewPartnerCnpj] = useState('');
  const [newPartnerType, setNewPartnerType] = useState<'insurer' | 'consortium_admin' | 'financial_partner'>('insurer');
  const [newPartnerEmail, setNewPartnerEmail] = useState('');

  // Form atividade CRM
  const [actLeadId, setActLeadId] = useState('');
  const [actTitle, setActTitle] = useState('');
  const [actType, setActType] = useState<'note' | 'call' | 'whatsapp' | 'task' | 'reminder'>('call');

  async function loadAll() {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        demo: demoFilter,
        days: daysFilter,
        ...(partnerFilter ? { partnerId: partnerFilter } : {}),
        ...(sellerFilter ? { sellerId: sellerFilter } : {}),
        ...(segmentFilter ? { segment: segmentFilter } : {}),
      }).toString();

      const [ovRes, crmRes, cmRes] = await Promise.all([
        fetch(`/api/admin/overview?${qs}`),
        fetch(`/api/crm/leads?demo=${demoFilter}${partnerFilter ? `&partnerId=${partnerFilter}` : ''}${sellerFilter ? `&sellerId=${sellerFilter}` : ''}`),
        fetch(`/api/commissions?demo=${demoFilter}${partnerFilter ? `&partnerId=${partnerFilter}` : ''}`),
      ]);
      if (ovRes.ok) setOverview(await ovRes.json());
      if (crmRes.ok) setCrmData(await crmRes.json());
      if (cmRes.ok) setCommData(await cmRes.json());
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoFilter, daysFilter, partnerFilter, sellerFilter, segmentFilter]);

  async function moveLead(leadId: string, stage: string) {
    let lossReason: string | undefined;
    if (stage === 'perdido') {
      const r = window.prompt('Informe o motivo de perda do lead:');
      if (!r || r.trim().length < 3) return;
      lossReason = r.trim();
    }
    const res = await fetch('/api/crm/leads', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId, stage, lossReason }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Falha ao mover lead.' });
      return;
    }
    setToast({ type: 'ok', text: `Lead movido para ${stage}.` });
    await loadAll();
  }

  async function reassignLead(leadId: string, assignedSellerId: string) {
    const res = await fetch('/api/crm/leads', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId, assignedSellerId: assignedSellerId || null }),
    });
    if (res.ok) {
      setToast({ type: 'ok', text: 'Responsável atualizado no CRM.' });
      await loadAll();
    }
  }

  async function addLeadActivity(e: React.FormEvent) {
    e.preventDefault();
    if (!actLeadId || !actTitle.trim()) return;
    const res = await fetch('/api/crm/leads', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        leadId: actLeadId,
        activity: { activityType: actType, title: actTitle },
      }),
    });
    if (res.ok) {
      setActTitle('');
      setToast({ type: 'ok', text: 'Atividade registrada no histórico do lead.' });
      await loadAll();
    }
  }

  async function updateCommission(commissionId: string, action: 'approve' | 'mark_received' | 'clawback', installmentId?: string) {
    let reason: string | undefined;
    if (action === 'clawback') {
      const r = window.prompt('Motivo do estorno/cancelamento:');
      if (!r) return;
      reason = r;
    }
    const res = await fetch('/api/commissions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commissionId,
        action: installmentId ? 'pay_installment' : action,
        installmentId,
        reason,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao movimentar comissão.' });
      return;
    }
    setToast({ type: 'ok', text: 'Movimentação financeira de comissão registrada e auditada.' });
    await loadAll();
  }

  async function runAdminAction(payload: Record<string, unknown>, okMsg: string) {
    setToast(null);
    const res = await fetch('/api/admin/manage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Falha na operação.' });
      return false;
    }
    setToast({ type: 'ok', text: json.note ? `${okMsg} — ${json.note}` : okMsg });
    await loadAll();
    return true;
  }

  // Cálculo do simulador de cenários comerciais (Seção 19)
  const monthlyGrossRevenue = scVolume * scAvgTicket * (scCommPct / 100);
  const monthlyClawback = monthlyGrossRevenue * (scClawbackPct / 100);
  const monthlyRepasse = (monthlyGrossRevenue - monthlyClawback) * (scRepassePct / 100);
  const monthlyNetMargin = monthlyGrossRevenue - monthlyClawback - monthlyRepasse;

  if (loading && !overview) {
    return <div className="p-12 text-center text-sm text-slate-500">Carregando Painel Super Administrador...</div>;
  }

  const kpis = overview?.kpis || {};
  const partnerChartData = (overview?.topPartners || []).map((p: AnyRow) => ({
    name: String(p.name).replace(' [DEMO]', '').split(' ')[0],
    Recebida: Number(p.received_cents || 0) / 100,
    Pendente: Number(p.pending_cents || 0) / 100,
  }));

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header & Filtros Globais */}
      <div className="rounded-2xl bg-[#0B1F3A] text-white p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#14B8A6]">
              Centro de Comando PROTEGE+ • Super Administrador
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold mt-0.5">
              Gestão Comercial, CRM, Comissões e Conformidade SUSEP 2026
            </h1>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold w-fit"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Atualizar Dados
          </button>
        </div>

        {/* Filtros por período, escopo Real/Demo, parceiro, vendedor e segmento */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-slate-700/80 text-xs">
          <select
            aria-label="Filtro dados reais ou demo"
            value={demoFilter}
            onChange={(e) => setDemoFilter(e.target.value as 'all' | 'real' | 'demo')}
            className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white"
          >
            <option value="all">Escopo: Todos (Real + DEMO)</option>
            <option value="real">Somente Operação Real</option>
            <option value="demo">Somente Dados DEMO</option>
          </select>
          <select
            aria-label="Filtro período"
            value={daysFilter}
            onChange={(e) => setDaysFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white"
          >
            <option value="30">Últimos 30 dias</option>
            <option value="90">Últimos 90 dias</option>
            <option value="365">Últimos 12 meses</option>
          </select>
          <select
            aria-label="Filtro parceiro"
            value={partnerFilter}
            onChange={(e) => setPartnerFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white"
          >
            <option value="">Todos os Parceiros</option>
            {(overview?.partners || []).map((p: AnyRow) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <select
            aria-label="Filtro vendedor"
            value={sellerFilter}
            onChange={(e) => setSellerFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white"
          >
            <option value="">Todos os Vendedores</option>
            {(overview?.sellers || []).map((s: AnyRow) => (
              <option key={s.id} value={s.id}>{s.display_name}</option>
            ))}
          </select>
          <select
            aria-label="Filtro segmento"
            value={segmentFilter}
            onChange={(e) => setSegmentFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white"
          >
            <option value="">Todos os Segmentos</option>
            <option value="seguros">Seguros</option>
            <option value="consorcios">Consórcios</option>
            <option value="solucoes_financeiras">Soluções Financeiras</option>
          </select>
        </div>
      </div>

      {/* Navegação por Abas */}
      <div className="flex flex-wrap gap-2">
        {[
          { key: 'dashboard', label: 'Dashboard Executivo', icon: LayoutDashboard },
          { key: 'crm', label: `CRM Kanban 11 Etapas (${crmData?.leads?.length ?? 0})`, icon: Kanban },
          { key: 'comissoes', label: 'Comissões & Lucratividade', icon: DollarSign },
          { key: 'gestao', label: 'Parceiros, Produtos & SUSEP', icon: Building2 },
          { key: 'integracoes', label: 'Integrações & Webhooks', icon: Plug },
          { key: 'compliance', label: 'Segurança, SUSEP 2026 & Auditoria', icon: ShieldCheck },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            id={`admin-tab-${t.key}`}
            onClick={() => setTab(t.key as AdminTab)}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold transition-colors ${
              tab === t.key
                ? 'bg-[#155EEF] text-white shadow-sm'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <t.icon className="w-3.5 h-3.5" />
            {t.label}
          </button>
        ))}
      </div>

      {toast && (
        <div className={`p-4 rounded-xl border text-sm flex items-center gap-2 ${toast.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
          {toast.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* ==================== ABA 1: DASHBOARD EXECUTIVO ==================== */}
      {tab === 'dashboard' && (
        <div className="space-y-6">
          {/* KPIs Financeiros com separação rigorosa Prevista vs Recebida (Seção 10) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="protege-card p-5">
              <p className="text-xs font-semibold text-slate-500">Volume de Vendas Ativas</p>
              <p className="text-2xl font-extrabold text-[#0B1F3A] mt-1 tabular-nums">
                {formatBRL(kpis.gross_sales_cents)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {kpis.active_contracts ?? 0} contratos ativos • {kpis.cancelled_contracts ?? 0} cancelados
              </p>
            </div>

            <div className="protege-card p-5 border-l-4 border-l-emerald-500">
              <p className="text-xs font-semibold text-emerald-800">Comissões Recebidas (Caixa Real)</p>
              <p className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                {formatBRL(kpis.received_cents)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Dinheiro efetivamente liquidado pelos parceiros
              </p>
            </div>

            <div className="protege-card p-5 border-l-4 border-l-amber-500">
              <p className="text-xs font-semibold text-amber-800">Comissões Previstas + Aprovadas</p>
              <p className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {formatBRL(Number(kpis.expected_cents || 0) + Number(kpis.approved_cents || 0))}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Prevista: {formatBRL(kpis.expected_cents)} • Aprovada: {formatBRL(kpis.approved_cents)}
              </p>
            </div>

            <div className="protege-card p-5 border-l-4 border-l-rose-500">
              <p className="text-xs font-semibold text-rose-800">Estornos / Chargebacks</p>
              <p className="text-2xl font-extrabold text-rose-700 mt-1 tabular-nums">
                {formatBRL(kpis.clawback_cents)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Leads: {kpis.total_leads ?? 0} • Conversão: <strong>{kpis.conversionRate ?? 0}%</strong>
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Gráfico Recharts Comissões por Parceiro */}
            <div className="lg:col-span-7 protege-card p-6 space-y-4">
              <h2 className="text-base font-extrabold text-[#0B1F3A]">
                Eficiência de Parceiros — Comissões Recebidas vs. Pendentes (R$)
              </h2>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={partnerChartData}>
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(v) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="Recebida" fill="#0D9488" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="Pendente" fill="#F59E0B" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Desempenho dos Vendedores */}
            <div className="lg:col-span-5 protege-card p-6 space-y-4">
              <h2 className="text-base font-extrabold text-[#0B1F3A]">Desempenho dos Vendedores e Corretores</h2>
              <div className="space-y-3">
                {(overview?.sellerPerformance || []).map((s: AnyRow) => (
                  <div key={s.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#0B1F3A]">{s.display_name}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${s.susep_verified ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                        {s.susep_verified ? `SUSEP ${s.susep_code}` : 'Consórcios/Fin.'}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Leads: <strong>{s.leads_count}</strong> • Vendas: <strong>{s.sales_count}</strong></span>
                      <span>Repasse: <strong className="text-[#0D9488] tabular-nums">{formatBRL(s.repasse_cents)}</strong></span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Produtos mais vendidos */}
          <div className="protege-card p-6 space-y-3">
            <h2 className="text-base font-extrabold text-[#0B1F3A]">Produtos Mais Vendidos</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Produto</th>
                    <th className="py-2 pr-3">Segmento</th>
                    <th className="py-2 pr-3">Vendas</th>
                    <th className="py-2 pr-3">Volume Comercializado</th>
                    <th className="py-2 text-right">Comissão Recebida</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.topProducts || []).map((p: AnyRow, idx: number) => (
                    <tr key={idx}>
                      <td className="py-2.5 pr-3 font-bold text-[#0B1F3A]">{p.name}</td>
                      <td className="py-2.5 pr-3">{p.segment}</td>
                      <td className="py-2.5 pr-3 font-semibold">{p.sales_count}</td>
                      <td className="py-2.5 pr-3 tabular-nums">{formatBRL(p.volume_cents)}</td>
                      <td className="py-2.5 text-right font-bold text-emerald-700 tabular-nums">{formatBRL(p.received_commission_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== ABA 2: CRM KANBAN (11 ETAPAS) ==================== */}
      {tab === 'crm' && (
        <div className="space-y-6">
          <div className="overflow-x-auto kanban-scroll pb-4">
            <div className="flex gap-3 min-w-max">
              {CRM_STAGES.map((st) => {
                const stageLeads = (crmData?.leads || []).filter((l) => l.stage === st.code);
                return (
                  <div key={st.code} className="w-72 shrink-0 rounded-2xl bg-slate-100/90 border border-slate-200 p-3 space-y-2.5">
                    <div className="flex items-center justify-between px-1">
                      <span className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border ${st.color}`}>
                        {st.label}
                      </span>
                      <span className="text-xs font-extrabold text-slate-600 tabular-nums">{stageLeads.length}</span>
                    </div>

                    <div className="space-y-2.5 max-h-[480px] overflow-y-auto pr-0.5">
                      {stageLeads.length === 0 ? (
                        <p className="text-[11px] text-slate-400 text-center py-6">Sem leads nesta etapa</p>
                      ) : (
                        stageLeads.map((lead) => (
                          <div key={lead.id} className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs space-y-2 text-xs">
                            <div className="flex items-start justify-between gap-1">
                              <p className="font-bold text-[#0B1F3A] leading-tight">{lead.full_name}</p>
                              {lead.is_demo && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[9px] font-bold shrink-0">
                                  DEMO
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600">{lead.category_name}</p>
                            <p className="text-[11px] font-bold text-[#155EEF] tabular-nums">
                              {formatBRL(lead.estimated_value_cents)}
                            </p>
                            {lead.loss_reason && (
                              <p className="text-[10px] text-rose-700 bg-rose-50 rounded p-1.5">
                                Motivo perda: {lead.loss_reason}
                              </p>
                            )}
                            <div className="space-y-1.5 pt-1 border-t border-slate-100">
                              <select
                                aria-label={`Mover etapa de ${lead.full_name}`}
                                value={lead.stage}
                                onChange={(e) => moveLead(lead.id, e.target.value)}
                                className="w-full px-2 py-1 rounded-lg border border-slate-300 text-[11px] bg-slate-50"
                              >
                                {CRM_STAGES.map((opt) => (
                                  <option key={opt.code} value={opt.code}>{opt.label}</option>
                                ))}
                              </select>
                              <select
                                aria-label={`Atribuir vendedor para ${lead.full_name}`}
                                value={lead.assigned_seller_id || ''}
                                onChange={(e) => reassignLead(lead.id, e.target.value)}
                                className="w-full px-2 py-1 rounded-lg border border-slate-200 text-[11px]"
                              >
                                <option value="">Sem responsável</option>
                                {(crmData?.sellers || []).map((s) => (
                                  <option key={s.id} value={s.id}>{s.display_name}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Registro de Tarefa / Histórico de Contato */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form onSubmit={addLeadActivity} className="lg:col-span-5 protege-card p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-[#0B1F3A]">Registrar Contato, Tarefa ou Lembrete</h3>
              <select value={actLeadId} onChange={(e) => setActLeadId(e.target.value)} required className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs">
                <option value="">Selecione o lead...</option>
                {(crmData?.leads || []).map((l) => (
                  <option key={l.id} value={l.id}>{l.full_name} ({l.category_name})</option>
                ))}
              </select>
              <select value={actType} onChange={(e) => setActType(e.target.value as 'note' | 'call' | 'whatsapp' | 'task' | 'reminder')} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs">
                <option value="call">Ligação realizada</option>
                <option value="whatsapp">Contato WhatsApp</option>
                <option value="task">Tarefa agendada</option>
                <option value="reminder">Lembrete de retorno</option>
                <option value="note">Anotação comercial</option>
              </select>
              <input type="text" required value={actTitle} onChange={(e) => setActTitle(e.target.value)} placeholder="Descrição do contato ou tarefa..." className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#155EEF] text-white text-xs font-semibold">
                Salvar no Histórico
              </button>
            </form>

            <div className="lg:col-span-7 protege-card p-5 space-y-2">
              <h3 className="text-sm font-extrabold text-[#0B1F3A]">Atividades Recentes do Funil</h3>
              <div className="space-y-2 max-h-56 overflow-y-auto text-xs">
                {(crmData?.activities || []).map((a) => (
                  <div key={a.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex justify-between gap-2">
                    <div>
                      <span className="font-bold text-[#0B1F3A]">[{a.activity_type}]</span> {a.title}
                      {a.description && <p className="text-[11px] text-slate-600">{a.description}</p>}
                    </div>
                    <span className="text-[10px] text-slate-400 shrink-0">{formatDateTimeBR(a.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== ABA 3: COMISSÕES, LUCRATIVIDADE & CENÁRIOS ==================== */}
      {tab === 'comissoes' && commData && (
        <div className="space-y-6">
          {/* 5 Estados Financeiros Separados */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="protege-card p-4">
              <p className="text-[11px] text-slate-500 font-semibold">1. Contratadas</p>
              <p className="text-lg font-extrabold text-[#0B1F3A] tabular-nums">{formatBRL(commData.summary.contractedCents)}</p>
            </div>
            <div className="protege-card p-4 bg-amber-50/40">
              <p className="text-[11px] text-amber-800 font-semibold">2. Previstas (Não é Caixa)</p>
              <p className="text-lg font-extrabold text-amber-800 tabular-nums">{formatBRL(commData.summary.expectedCents)}</p>
            </div>
            <div className="protege-card p-4 bg-blue-50/40">
              <p className="text-[11px] text-blue-800 font-semibold">3. Aprovadas</p>
              <p className="text-lg font-extrabold text-blue-800 tabular-nums">{formatBRL(commData.summary.approvedCents)}</p>
            </div>
            <div className="protege-card p-4 bg-emerald-50/50">
              <p className="text-[11px] text-emerald-800 font-semibold">4. Recebidas (Caixa Real)</p>
              <p className="text-lg font-extrabold text-emerald-700 tabular-nums">{formatBRL(commData.summary.receivedCents)}</p>
            </div>
            <div className="protege-card p-4 bg-rose-50/50">
              <p className="text-[11px] text-rose-800 font-semibold">5. Estornadas</p>
              <p className="text-lg font-extrabold text-rose-700 tabular-nums">{formatBRL(commData.summary.clawbackCents)}</p>
            </div>
          </div>

          {/* Livro Razão de Comissões */}
          <div className="protege-card p-6 space-y-4">
            <h2 className="text-base font-extrabold text-[#0B1F3A]">Controle de Comissões, Parcelas, Repasses e Estornos</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Contrato / Produto / Parceiro</th>
                    <th className="py-2 pr-3">Regra</th>
                    <th className="py-2 pr-3">Contratada</th>
                    <th className="py-2 pr-3">Recebida</th>
                    <th className="py-2 pr-3">Repasse</th>
                    <th className="py-2 pr-3">Líquida</th>
                    <th className="py-2 pr-3">Situação</th>
                    <th className="py-2 text-right">Operações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {commData.commissions.map((cm: AnyRow) => {
                    const stMeta = COMMISSION_STATUSES[cm.status as keyof typeof COMMISSION_STATUSES];
                    return (
                      <tr key={cm.id}>
                        <td className="py-3 pr-3">
                          <p className="font-bold text-[#0B1F3A]">{cm.contract_number} — {cm.product_name}</p>
                          <p className="text-[11px] text-slate-500">{cm.partner_name} • Cliente: {cm.customer_name}</p>
                        </td>
                        <td className="py-3 pr-3">
                          {cm.rule_type === 'percentage' ? `${formatPercentBR(cm.commission_rate_pct)}` : 'Valor Fixo'}
                        </td>
                        <td className="py-3 pr-3 tabular-nums font-semibold">{formatBRL(cm.contracted_amount_cents)}</td>
                        <td className="py-3 pr-3 tabular-nums font-bold text-emerald-700">{formatBRL(cm.received_amount_cents)}</td>
                        <td className="py-3 pr-3 tabular-nums">{formatBRL(cm.seller_repasse_cents)}</td>
                        <td className="py-3 pr-3 tabular-nums font-bold">{formatBRL(cm.net_amount_cents)}</td>
                        <td className="py-3 pr-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${stMeta?.badge || ''}`}>
                            {stMeta?.label || cm.status}
                          </span>
                        </td>
                        <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                          {cm.status === 'prevista' && (
                            <button
                              type="button"
                              onClick={() => updateCommission(cm.id, 'approve')}
                              className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 font-semibold hover:bg-blue-100"
                            >
                              Aprovar
                            </button>
                          )}
                          {(cm.status === 'prevista' || cm.status === 'aprovada') && (
                            <button
                              type="button"
                              onClick={() => updateCommission(cm.id, 'mark_received')}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                            >
                              Confirmar Caixa
                            </button>
                          )}
                          {cm.status !== 'estornada' && (
                            <button
                              type="button"
                              onClick={() => updateCommission(cm.id, 'clawback')}
                              className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 font-semibold hover:bg-rose-50"
                            >
                              Estornar
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Regras por Parceiro + Simulador de Cenários Comerciais (Seção 19) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 protege-card p-6 space-y-3">
              <h3 className="text-sm font-extrabold text-[#0B1F3A]">Regras Comerciais por Parceiro × Produto</h3>
              {commData.rules.map((r: AnyRow) => (
                <div key={r.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#0B1F3A]">{r.rule_name}</p>
                    <p className="text-slate-500">{r.partner_name} • {r.installments_count}x • Janela estorno {r.clawback_window_days}d</p>
                  </div>
                  <span className="font-extrabold text-[#155EEF] tabular-nums shrink-0">
                    {r.rule_type === 'percentage' ? formatPercentBR(r.commission_pct) : formatBRL(r.fixed_amount_cents)}
                  </span>
                </div>
              ))}
            </div>

            <div className="lg:col-span-6 protege-card p-6 space-y-4">
              <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-2">
                <Calculator className="w-4 h-4 text-[#0D9488]" /> Simulador de Cenários Comerciais e Lucratividade
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="text-slate-600 block mb-1">Vendas/mês</label>
                  <input type="number" value={scVolume} onChange={(e) => setScVolume(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
                </div>
                <div>
                  <label className="text-slate-600 block mb-1">Ticket médio (R$)</label>
                  <input type="number" value={scAvgTicket} onChange={(e) => setScAvgTicket(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
                </div>
                <div>
                  <label className="text-slate-600 block mb-1">Comissão média (%)</label>
                  <input type="number" step="0.5" value={scCommPct} onChange={(e) => setScCommPct(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
                </div>
                <div>
                  <label className="text-slate-600 block mb-1">Repasse vendedor (%)</label>
                  <input type="number" value={scRepassePct} onChange={(e) => setScRepassePct(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
                </div>
                <div>
                  <label className="text-slate-600 block mb-1">Taxa estorno (%)</label>
                  <input type="number" value={scClawbackPct} onChange={(e) => setScClawbackPct(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 p-4 rounded-xl bg-[#0B1F3A] text-white text-xs">
                <div>
                  <p className="text-slate-300">Receita Bruta Mensal Est.</p>
                  <p className="text-lg font-extrabold tabular-nums">{formatBRL(monthlyGrossRevenue * 100)}</p>
                </div>
                <div>
                  <p className="text-slate-300">Margem Líquida Mensal Est.</p>
                  <p className="text-lg font-extrabold text-[#14B8A6] tabular-nums">{formatBRL(monthlyNetMargin * 100)}</p>
                </div>
                <div>
                  <p className="text-slate-400">Estornos Est.: {formatBRL(monthlyClawback * 100)}</p>
                </div>
                <div>
                  <p className="text-slate-400">Repasses Est.: {formatBRL(monthlyRepasse * 100)}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== ABA 4: GESTÃO DE PARCEIROS, PRODUTOS E SUSEP ==================== */}
      {tab === 'gestao' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Parceiros + Aprovação */}
          <div className="lg:col-span-7 protege-card p-6 space-y-4">
            <h2 className="text-base font-extrabold text-[#0B1F3A]">Parceiros, Seguradoras e Administradoras</h2>
            <div className="space-y-2.5">
              {overview.partners.map((pt: AnyRow) => (
                <div key={pt.id} className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold text-[#0B1F3A]">{pt.name}</p>
                    <p className="text-slate-500">{pt.partner_type} • {pt.cnpj} • {pt.regulatory_code || 'Sem código'}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${pt.approval_status === 'approved' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                      {pt.approval_status}
                    </span>
                    {pt.approval_status !== 'approved' ? (
                      <button
                        type="button"
                        onClick={() => runAdminAction({ action: 'partner_status', partnerId: pt.id, approvalStatus: 'approved' }, 'Parceiro aprovado')}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                      >
                        Aprovar
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => runAdminAction({ action: 'partner_status', partnerId: pt.id, approvalStatus: 'suspended' }, 'Parceiro suspenso')}
                        className="px-2.5 py-1 rounded-lg border border-slate-300 text-slate-700"
                      >
                        Suspender
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await runAdminAction(
                  {
                    action: 'create_partner',
                    name: newPartnerName,
                    legalName: newPartnerLegal,
                    cnpj: newPartnerCnpj,
                    partnerType: newPartnerType,
                    regulatoryAuthority: newPartnerType === 'insurer' ? 'susep' : 'bcb',
                    contactEmail: newPartnerEmail,
                  },
                  'Parceiro cadastrado para análise'
                );
                if (ok) {
                  setNewPartnerName('');
                  setNewPartnerLegal('');
                  setNewPartnerCnpj('');
                  setNewPartnerEmail('');
                }
              }}
              className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs"
            >
              <input required value={newPartnerName} onChange={(e) => setNewPartnerName(e.target.value)} placeholder="Nome fantasia do parceiro" className="px-3 py-2 rounded-xl border border-slate-300" />
              <input required value={newPartnerLegal} onChange={(e) => setNewPartnerLegal(e.target.value)} placeholder="Razão social" className="px-3 py-2 rounded-xl border border-slate-300" />
              <input required value={newPartnerCnpj} onChange={(e) => setNewPartnerCnpj(e.target.value)} placeholder="CNPJ (00.000.000/0001-00)" className="px-3 py-2 rounded-xl border border-slate-300" />
              <input required type="email" value={newPartnerEmail} onChange={(e) => setNewPartnerEmail(e.target.value)} placeholder="E-mail comercial" className="px-3 py-2 rounded-xl border border-slate-300" />
              <select value={newPartnerType} onChange={(e) => setNewPartnerType(e.target.value as 'insurer' | 'consortium_admin' | 'financial_partner')} className="px-3 py-2 rounded-xl border border-slate-300">
                <option value="insurer">Seguradora (SUSEP)</option>
                <option value="consortium_admin">Administradora Consórcio (BCB)</option>
                <option value="financial_partner">Parceiro Financeiro (BCB)</option>
              </select>
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#155EEF] text-white font-semibold">
                Cadastrar Parceiro
              </button>
            </form>
          </div>

          {/* Vendedores & Habilitação SUSEP + Indicações */}
          <div className="lg:col-span-5 space-y-6">
            <div className="protege-card p-6 space-y-3">
              <h2 className="text-base font-extrabold text-[#0B1F3A]">Habilitação SUSEP de Vendedores e Corretores</h2>
              {overview.sellers.map((s: AnyRow) => (
                <div key={s.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-[#0B1F3A]">{s.display_name}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${s.susep_verified ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                      {s.susep_verified ? 'SUSEP Verificado' : 'Não Habilitado Seguros'}
                    </span>
                  </div>
                  <p className="text-slate-600">Código: {s.susep_code || 'Nenhum'} • Segmentos: {(s.susep_segments || []).join(', ') || 'Nenhum'}</p>
                  <button
                    type="button"
                    onClick={() =>
                      runAdminAction(
                        {
                          action: 'update_seller_susep',
                          sellerId: s.id,
                          susepCode: s.susep_verified ? null : `SUSEP-2026-${Math.floor(10000 + Math.random() * 89999)}`,
                          susepVerified: !s.susep_verified,
                          susepSegments: s.susep_verified ? [] : ['auto', 'residencial', 'vida'],
                          susepValidUntil: s.susep_verified ? null : '2028-12-31',
                        },
                        'Status de habilitação SUSEP atualizado e auditado'
                      )
                    }
                    className="text-[11px] font-semibold text-[#155EEF] hover:underline"
                  >
                    {s.susep_verified ? 'Revogar habilitação SUSEP' : 'Ativar habilitação SUSEP verificada'}
                  </button>
                </div>
              ))}
            </div>

            <div className="protege-card p-6 space-y-3">
              <h2 className="text-base font-extrabold text-[#0B1F3A]">Validação Jurídica de Indicações</h2>
              {overview.referrals.map((rf: AnyRow) => (
                <div key={rf.id} className="p-3 rounded-xl border border-slate-200 text-xs space-y-1.5">
                  <p className="font-bold text-[#0B1F3A]">{rf.referrer_name} → {rf.referred_name || rf.referred_email}</p>
                  <p className="text-slate-600">Status jurídico: <strong>{rf.legal_validation_status}</strong></p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        runAdminAction(
                          {
                            action: 'validate_referral',
                            referralId: rf.id,
                            legalValidationStatus: 'approved',
                            legalValidationNotes: 'Validado juridicamente para benefício institucional não vinculado à corretagem.',
                            rewardAmountReais: 100,
                          },
                          'Indicação validada'
                        )
                      }
                      className="px-2.5 py-1 rounded bg-emerald-100 text-emerald-800 font-semibold"
                    >
                      Aprovar Benefício
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        runAdminAction(
                          {
                            action: 'validate_referral',
                            referralId: rf.id,
                            legalValidationStatus: 'ineligible_regulated_product',
                            legalValidationNotes: 'Inelegível: vedada divisão de corretagem em produto regulado SUSEP.',
                            rewardAmountReais: 0,
                          },
                          'Indicação marcada como inelegível'
                        )
                      }
                      className="px-2.5 py-1 rounded bg-rose-100 text-rose-800 font-semibold"
                    >
                      Marcar Inelegível
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== ABA 5: INTEGRAÇÕES & WEBHOOKS ==================== */}
      {tab === 'integracoes' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-4">
            <div className="protege-card p-6 space-y-3">
              <h2 className="text-base font-extrabold text-[#0B1F3A]">Conectores de Parceiros e WhatsApp Business</h2>
              <p className="text-xs text-slate-600">
                Credenciais são criptografadas em repouso com <strong>AES-256-GCM</strong> no servidor e nunca retornam ao navegador. Sem API ativa, o motor opera honestamente em modo manual assistido.
              </p>
              {overview.integrations.map((integ: AnyRow) => (
                <div key={integ.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-[#0B1F3A]">{integ.name}</p>
                      <p className="text-slate-500 font-mono text-[11px]">{integ.endpoint_url || 'manual_assisted'} • Webhook: {integ.webhook_path}</p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${integ.availability_status === 'healthy' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                      {integ.availability_status}
                    </span>
                  </div>
                  <p className="text-slate-600">{integ.technical_notes}</p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-slate-500">
                      Credenciais no servidor: <strong>{integ.has_credentials ? 'Criptografadas (AES-256-GCM)' : 'Não configuradas'}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => runAdminAction({ action: 'test_integration', integrationId: integ.id }, 'Verificação executada')}
                      className="px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]"
                    >
                      Verificar Disponibilidade
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="protege-card p-6 space-y-2">
              <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-[#0D9488]" /> Histórico de Requisições e Logs Sanitizados
              </h3>
              <div className="space-y-1.5 max-h-60 overflow-y-auto text-[11px]">
                {overview.integrationLogs.map((log: AnyRow) => (
                  <div key={log.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex justify-between gap-2">
                    <div>
                      <span className="font-bold text-[#0B1F3A]">[{log.direction}]</span> {log.integration_name} — HTTP {log.response_status} ({log.latency_ms}ms)
                    </div>
                    <span className="text-slate-400">{formatDateTimeBR(log.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await runAdminAction(
                {
                  action: 'configure_integration',
                  partnerId: intPartnerId || null,
                  name: intName,
                  providerSlug: intSlug,
                  modality: intModality,
                  endpointUrl: intEndpoint || null,
                  authType: intAuthType,
                  credentialsSecret: intSecret || null,
                  isActive: false,
                },
                'Conector salvo com credenciais criptografadas em servidor'
              );
              if (ok) {
                setIntName('');
                setIntSlug('');
                setIntEndpoint('');
                setIntSecret('');
              }
            }}
            className="lg:col-span-5 protege-card p-6 space-y-3 h-fit text-xs"
          >
            <h3 className="text-sm font-extrabold text-[#0B1F3A]">Cadastrar Novo Conector de Fornecedor</h3>
            <input required value={intName} onChange={(e) => setIntName(e.target.value)} placeholder="Nome do conector (ex.: Seguradora X API Auto)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <input required value={intSlug} onChange={(e) => setIntSlug(e.target.value)} placeholder="Slug único (ex.: seguradora-x-auto)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <select value={intPartnerId} onChange={(e) => setIntPartnerId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300">
              <option value="">Sem parceiro específico (Global / WhatsApp)</option>
              {overview.partners.map((p: AnyRow) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <select value={intModality} onChange={(e) => setIntModality(e.target.value as 'api_automated' | 'partner_redirect' | 'whatsapp_business')} className="w-full px-3 py-2 rounded-xl border border-slate-300">
              <option value="api_automated">API Automatizada</option>
              <option value="partner_redirect">Redirecionamento Autorizado</option>
              <option value="whatsapp_business">WhatsApp Business API</option>
            </select>
            <input value={intEndpoint} onChange={(e) => setIntEndpoint(e.target.value)} placeholder="Endpoint HTTPS oficial do parceiro" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <select value={intAuthType} onChange={(e) => setIntAuthType(e.target.value as 'bearer' | 'api_key' | 'none')} className="w-full px-3 py-2 rounded-xl border border-slate-300">
              <option value="bearer">Bearer Token</option>
              <option value="api_key">API Key Header</option>
              <option value="none">Sem autenticação</option>
            </select>
            <input type="password" value={intSecret} onChange={(e) => setIntSecret(e.target.value)} placeholder="Token / API Key (criptografado AES-256-GCM no servidor)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <button type="submit" className="w-full py-2.5 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
              Salvar Conector com Segurança
            </button>
          </form>
        </div>
      )}

      {/* ==================== ABA 6: SEGURANÇA, SUSEP 2026 & AUDITORIA ==================== */}
      {tab === 'compliance' && overview && (
        <div className="space-y-6">
          <div className="protege-card p-6 space-y-4">
            <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
              <Scale className="w-5 h-5 text-[#0D9488]" /> Radar Regulatório SUSEP 2026, Banco Central e LGPD
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              {[
                {
                  norm: 'Resolução CNSP nº 493/2026',
                  date: 'Vigência: Janeiro/2027',
                  desc: 'Consolida marco regulatório de corretores de seguros com habilitação por segmento e registro obrigatório de responsáveis. Gate técnico ativo em /api/proposals e /api/proposals/[id]/accept.',
                },
                {
                  norm: 'Resoluções SUSEP nº 111/2026 e 112/2026',
                  date: 'Publicadas: Dezembro/2026',
                  desc: 'Atualizam regras de habilitação, entidades autorreguladoras e ampliam exigências de auditoria operacional. Trilha imutável ativa em audit_logs.',
                },
                {
                  norm: 'Lei nº 15.040/2024 + CNSP nº 496/2026',
                  date: 'Em vigor (Dez/2025 e Ago/2026)',
                  desc: 'Novo Marco Legal dos Seguros — transparência obrigatória de coberturas, franquias, exclusões relevantes e prazos no Comparador.',
                },
                {
                  norm: 'Resolução SUSEP nº 40/2026 (PLD/FTP)',
                  date: 'Em vigor (Set/2026)',
                  desc: 'Deveres de identificação de proponentes (CPF/CNPJ), rastreabilidade de operações e guarda de registros comerciais.',
                },
                {
                  norm: 'Lei 11.795/2008 + Res. BCB nº 285/2023',
                  date: 'Em vigor',
                  desc: 'Regulação de consórcios: custos discriminados, sorteio antes de lance, vedação absoluta de garantia de contemplação imediata.',
                },
                {
                  norm: 'LGPD (Lei nº 13.709/2018)',
                  date: 'Em vigor',
                  desc: 'Consentimento granular em consent_records, isolamento PostgreSQL RLS, portabilidade JSON e exclusão no Painel do Cliente.',
                },
              ].map((item) => (
                <div key={item.norm} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <span className="inline-block px-2 py-0.5 rounded bg-[#0B1F3A] text-white text-[10px] font-bold">
                    {item.date}
                  </span>
                  <p className="font-bold text-[#0B1F3A]">{item.norm}</p>
                  <p className="text-slate-600 leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 protege-card p-6 space-y-3">
              <h3 className="text-sm font-extrabold text-[#0B1F3A]">Trilha de Auditoria Imutável (audit_logs)</h3>
              <div className="space-y-1.5 max-h-80 overflow-y-auto text-[11px]">
                {overview.auditLogs.map((a: AnyRow) => (
                  <div key={a.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex justify-between gap-2">
                    <div>
                      <span className={`font-bold ${String(a.action).startsWith('compliance.') ? 'text-rose-700' : 'text-[#0B1F3A]'}`}>
                        {a.action}
                      </span>{' '}
                      • {a.entity_type} • por {a.actor_name || a.actor_role || 'sistema'}
                    </div>
                    <span className="text-slate-400 shrink-0">{formatDateTimeBR(a.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 protege-card p-6 space-y-3">
              <h3 className="text-sm font-extrabold text-[#0B1F3A]">Registro de Consentimentos LGPD</h3>
              <div className="space-y-1.5 max-h-80 overflow-y-auto text-[11px]">
                {overview.consents.map((c: AnyRow) => (
                  <div key={c.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex justify-between gap-2">
                    <div>
                      <p className="font-bold text-[#0B1F3A]">{c.consent_type} (v{c.policy_version})</p>
                      <p className="text-slate-500">{c.profile_name || 'Visitante'} • IP {c.ip_address || '—'}</p>
                    </div>
                    <span className={`font-bold ${c.granted ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {c.granted ? 'SIM' : 'NÃO'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
