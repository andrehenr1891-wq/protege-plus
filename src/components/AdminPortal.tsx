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
  Calculator,
  RotateCcw,
  CheckSquare,
  UserPlus,
} from 'lucide-react';
import {
  COMMISSION_STATUSES,
  CRM_STAGES,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  formatPercentBR,
} from '@/lib/format';
import { AdminPartnershipsTab } from '@/components/AdminPartnershipsTab';
import { AdminIntegrationsTab } from '@/components/AdminIntegrationsTab';
import { AdminGovernanceTab } from '@/components/AdminGovernanceTab';
import { AdminReportsSection } from '@/components/AdminReportsSection';
import { RemunerationHub } from '@/components/remuneration/RemunerationHub';

type AdminTab = 'dashboard' | 'crm' | 'parcerias' | 'comissoes' | 'remuneracao' | 'planos_saas' | 'integracoes' | 'compliance';
const VALID_ADMIN_TABS: ReadonlySet<string> = new Set([
  'dashboard',
  'crm',
  'parcerias',
  'comissoes',
  'remuneracao',
  'planos_saas',
  'integracoes',
  'compliance',
]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;

export function AdminPortal({ initialTab }: { initialTab?: string } = {}) {
  const normalizedInitial =
    initialTab === 'gestao'
      ? 'parcerias'
      : initialTab && VALID_ADMIN_TABS.has(initialTab)
        ? (initialTab as AdminTab)
        : 'dashboard';

  const [tab, setTab] = useState<AdminTab>(normalizedInitial);
  const [demoFilter, setDemoFilter] = useState<'all' | 'real' | 'demo'>('all');
  const [daysFilter, setDaysFilter] = useState('365');
  const [partnerFilter, setPartnerFilter] = useState('');
  const [sellerFilter, setSellerFilter] = useState('');
  const [segmentFilter, setSegmentFilter] = useState('');

  const [overview, setOverview] = useState<AnyRow | null>(null);
  const [crmData, setCrmData] = useState<{ leads: AnyRow[]; activities: AnyRow[]; sellers: AnyRow[] } | null>(null);
  const [commData, setCommData] = useState<AnyRow | null>(null);
  const [customersList, setCustomersList] = useState<AnyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Simulador de cenários comerciais
  const [scVolume, setScVolume] = useState(25);
  const [scAvgTicket, setScAvgTicket] = useState(3800);
  const [scCommPct, setScCommPct] = useState(18);
  const scRepassePct = 35;
  const scClawbackPct = 6;

  // Forms CRM: atividade, novo lead, novo cliente PF/PJ
  const [actLeadId, setActLeadId] = useState('');
  const [actTitle, setActTitle] = useState('');
  const [actType, setActType] = useState<'note' | 'call' | 'whatsapp' | 'task' | 'reminder' | 'meeting'>('call');
  const [actDueAt, setActDueAt] = useState('');

  const [leadName, setLeadName] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadCatSlug, setLeadCatSlug] = useState('seguro-auto');
  const [leadVal, setLeadVal] = useState('');

  const [custName, setCustName] = useState('');
  const [custType, setCustType] = useState<'PF' | 'PJ'>('PF');
  const [custDoc, setCustDoc] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custSegment, setCustSegment] = useState('geral');

  // Form nova regra comercial de comissão
  const [rulePartnerId, setRulePartnerId] = useState('');
  const [ruleName, setRuleName] = useState('');
  const [ruleType, setRuleType] = useState<'percentage' | 'fixed' | 'percentage_received_commission' | 'recurring'>('percentage');
  const [rulePct, setRulePct] = useState('15');
  const [ruleFixed, setRuleFixed] = useState('');
  const [ruleInstallments, setRuleInstallments] = useState('1');
  const [ruleRepasse, setRuleRepasse] = useState('30');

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

      const [ovRes, crmRes, cmRes, cuRes] = await Promise.all([
        fetch(`/api/admin/overview?${qs}`),
        fetch(`/api/crm/leads?demo=${demoFilter}${partnerFilter ? `&partnerId=${partnerFilter}` : ''}${sellerFilter ? `&sellerId=${sellerFilter}` : ''}`),
        fetch(`/api/commissions?demo=${demoFilter}${partnerFilter ? `&partnerId=${partnerFilter}` : ''}`),
        fetch('/api/crm/customers'),
      ]);
      if (ovRes.ok) {
        const ovJson = await ovRes.json();
        setOverview(ovJson);
        if (ovJson.partners?.[0]) setRulePartnerId((prev) => prev || ovJson.partners[0].id);
      }
      if (crmRes.ok) setCrmData(await crmRes.json());
      if (cmRes.ok) setCommData(await cmRes.json());
      if (cuRes.ok) {
        const cuJson = await cuRes.json();
        setCustomersList(cuJson.customers || []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const qs = new URLSearchParams({
          demo: demoFilter,
          days: daysFilter,
          ...(partnerFilter ? { partnerId: partnerFilter } : {}),
          ...(sellerFilter ? { sellerId: sellerFilter } : {}),
          ...(segmentFilter ? { segment: segmentFilter } : {}),
        }).toString();

        const [ovRes, crmRes, cmRes, cuRes] = await Promise.all([
          fetch(`/api/admin/overview?${qs}`),
          fetch(`/api/crm/leads?demo=${demoFilter}${partnerFilter ? `&partnerId=${partnerFilter}` : ''}${sellerFilter ? `&sellerId=${sellerFilter}` : ''}`),
          fetch(`/api/commissions?demo=${demoFilter}${partnerFilter ? `&partnerId=${partnerFilter}` : ''}`),
          fetch('/api/crm/customers'),
        ]);
        if (!active) return;
        if (ovRes.ok) {
          const ovJson = await ovRes.json();
          setOverview(ovJson);
          if (ovJson.partners?.[0]) setRulePartnerId((prev) => prev || ovJson.partners[0].id);
        }
        if (crmRes.ok) setCrmData(await crmRes.json());
        if (cmRes.ok) setCommData(await cmRes.json());
        if (cuRes.ok) {
          const cuJson = await cuRes.json();
          setCustomersList(cuJson.customers || []);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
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

  async function reactivateLead(leadId: string) {
    const res = await fetch('/api/crm/leads', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId, reactivate: true }),
    });
    if (res.ok) {
      setToast({ type: 'ok', text: 'Oportunidade reativada (Perdido → Negociação) e auditada.' });
      await loadAll();
    }
  }

  async function completeActivity(leadId: string, activityId: string) {
    const res = await fetch('/api/crm/leads', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId, completeActivityId: activityId }),
    });
    if (res.ok) {
      setToast({ type: 'ok', text: 'Tarefa/lembrete concluído.' });
      await loadAll();
    }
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
        activity: {
          activityType: actType,
          title: actTitle,
          dueAt: actDueAt ? new Date(actDueAt).toISOString() : null,
        },
      }),
    });
    if (res.ok) {
      setActTitle('');
      setActDueAt('');
      setToast({ type: 'ok', text: 'Atividade registrada no histórico do lead.' });
      await loadAll();
    }
  }

  async function handleCreateManualLead(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/crm/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        categorySlug: leadCatSlug,
        fullName: leadName,
        email: leadEmail,
        phone: leadPhone || null,
        estimatedValueReais: Number(leadVal || 0),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao criar oportunidade.' });
      return;
    }
    setLeadName('');
    setLeadEmail('');
    setLeadPhone('');
    setLeadVal('');
    setToast({ type: 'ok', text: 'Oportunidade comercial criada no CRM.' });
    await loadAll();
  }

  async function handleCreateCustomer(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/crm/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: custName,
        personType: custType,
        cpfCnpj: custDoc || null,
        email: custEmail,
        phone: custPhone || null,
        segmentTag: custSegment,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao cadastrar cliente.' });
      return;
    }
    setCustName('');
    setCustDoc('');
    setCustEmail('');
    setCustPhone('');
    setToast({ type: 'ok', text: `Cliente ${custType} cadastrado e segmentado no banco.` });
    await loadAll();
  }

  async function updateCommission(
    commissionId: string,
    action: 'approve' | 'mark_received' | 'clawback' | 'reconcile',
    installmentId?: string
  ) {
    let reason: string | undefined;
    let reconciliationRef: string | undefined;
    if (action === 'clawback') {
      const r = window.prompt('Motivo do estorno/cancelamento:');
      if (!r) return;
      reason = r;
    }
    if (action === 'reconcile') {
      const ref = window.prompt('Informe a referência do extrato/borderô de conciliação:');
      if (!ref || ref.trim().length < 2) return;
      reconciliationRef = ref.trim();
    }
    const res = await fetch('/api/commissions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commissionId,
        action: installmentId ? 'pay_installment' : action,
        installmentId,
        reason,
        reconciliationRef,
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

  async function handleCreateCommissionRule(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/commissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        partnerId: rulePartnerId,
        ruleName,
        ruleType,
        commissionPct: ruleType === 'fixed' ? null : Number(rulePct),
        fixedAmountReais: ruleType === 'fixed' ? Number(ruleFixed) : null,
        installmentsCount: Number(ruleInstallments),
        defaultSellerRepassePct: Number(ruleRepasse),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao cadastrar regra comercial.' });
      return;
    }
    setRuleName('');
    setToast({ type: 'ok', text: 'Regra comercial de comissão cadastrada no banco.' });
    await loadAll();
  }

  async function handleConfirmContract(contractId: string) {
    const code = window.prompt('Informe o código/protocolo oficial de emissão confirmado pelo parceiro:');
    if (!code || code.trim().length < 3) return;
    const res = await fetch(`/api/contracts/${contractId}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'confirm', confirmationCode: code.trim() }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Falha ao confirmar emissão do contrato.' });
      return;
    }
    setToast({ type: 'ok', text: 'Contratação confirmada oficialmente pelo parceiro e ativada!' });
    await loadAll();
  }

  const monthlyGrossRevenue = scVolume * scAvgTicket * (scCommPct / 100);
  const monthlyClawback = monthlyGrossRevenue * (scClawbackPct / 100);
  const monthlyRepasse = (monthlyGrossRevenue - monthlyClawback) * (scRepassePct / 100);
  const monthlyNetMargin = monthlyGrossRevenue - monthlyClawback - monthlyRepasse;

  if (loading && !overview) {
    return <div className="p-12 text-center text-sm text-slate-500">Carregando Painel Administrativo...</div>;
  }

  const kpis = overview?.kpis || {};
  const partnerChartData = (overview?.topPartners || []).map((p: AnyRow) => ({
    name: String(p.name).replace(' [DEMO]', '').split(' ')[0],
    Recebida: Number(p.received_cents || 0) / 100,
    Pendente: Number(p.pending_cents || 0) / 100,
  }));

  const pendingConfirmationContracts = (overview?.contracts || []).filter(
    (c: AnyRow) => c.partner_confirmation_status === 'awaiting_partner_confirmation' && c.status !== 'cancelled'
  );

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header & Filtros Globais */}
      <div className="rounded-2xl bg-[#0B1F3A] text-white p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#14B8A6]">
              Centro de Comando PROTEGE+ • Plataforma SaaS Operacional
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold mt-0.5">
              Administração Geral, CRM, Central de Parcerias, Integrações e Comissões
            </h1>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold w-fit whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5 shrink-0" /> Atualizar Dados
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
            <option value="all">Todos (Real + Demo)</option>
            <option value="real">Somente Operação Real</option>
            <option value="demo">Somente Homologação</option>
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
          { key: 'dashboard', label: 'Dashboard & Relatórios (CSV/PDF)', icon: LayoutDashboard },
          { key: 'crm', label: `CRM & Clientes (${crmData?.leads?.length ?? 0})`, icon: Kanban },
          { key: 'parcerias', label: `Central de Parcerias (${overview?.partners?.length ?? 0})`, icon: Building2 },
          { key: 'comissoes', label: 'Vendas, Comissões & Conciliação', icon: DollarSign },
          { key: 'remuneracao', label: 'Remuneração & Monetização (19)', icon: Calculator },
          { key: 'planos_saas', label: 'Planos & Assinaturas (SaaS)', icon: ShieldCheck },
          { key: 'integracoes', label: 'Central de Integrações & Fila', icon: Plug },
          { key: 'compliance', label: 'RBAC, FAQ & SUSEP 2026', icon: ShieldCheck },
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

      {/* ==================== ABA 1: DASHBOARD EXECUTIVO & 12 RELATÓRIOS ==================== */}
      {tab === 'dashboard' && (
        <div className="space-y-6">
          {/* Alertas Operacionais Reais */}
          {(kpis.failing_integrations > 0 || kpis.pending_contracts > 0 || kpis.unread_contacts > 0) && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  Alertas operacionais: {kpis.pending_contracts ?? 0} contrato(s) aguardando confirmação do parceiro • {kpis.failing_integrations ?? 0} integração(ões) com falha/expirada • {kpis.unread_contacts ?? 0} mensagem(ns) de contato nova(s).
                </span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 text-xs">
            {[
              { label: 'Clientes', val: kpis.total_customers ?? 0 },
              { label: 'Leads', val: kpis.total_leads ?? 0 },
              { label: 'Cotações', val: kpis.total_quotes ?? 0 },
              { label: 'Propostas Abertas', val: kpis.open_proposals ?? 0 },
              { label: 'Vendas Ativas', val: kpis.active_contracts ?? 0 },
              { label: 'Conversão', val: `${kpis.conversionRate ?? 0}%` },
              { label: 'Parceiros Ativos', val: kpis.active_partners ?? 0 },
              { label: 'Aguard. Confirm.', val: kpis.pending_contracts ?? 0 },
            ].map((item) => (
              <div key={item.label} className="protege-card p-3.5">
                <p className="text-[11px] text-slate-500 font-semibold">{item.label}</p>
                <p className="text-xl font-extrabold text-[#0B1F3A] tabular-nums mt-0.5">{item.val}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="protege-card p-5">
              <p className="text-xs font-semibold text-slate-500">Volume de Vendas Ativas</p>
              <p className="text-2xl font-extrabold text-[#0B1F3A] mt-1 tabular-nums">{formatBRL(kpis.gross_sales_cents)}</p>
              <p className="text-[11px] text-slate-500 mt-1">
                {kpis.active_contracts ?? 0} confirmados • {kpis.cancelled_contracts ?? 0} cancelados
              </p>
            </div>
            <div className="protege-card p-5 border-l-4 border-l-emerald-500">
              <p className="text-xs font-semibold text-emerald-800">Receita Confirmada (Caixa Real)</p>
              <p className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">{formatBRL(kpis.received_cents)}</p>
              <p className="text-[11px] text-slate-500 mt-1">Dinheiro efetivamente liquidado pelos parceiros</p>
            </div>
            <div className="protege-card p-5 border-l-4 border-l-amber-500">
              <p className="text-xs font-semibold text-amber-800">Receita Prevista + Aprovada</p>
              <p className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                {formatBRL(Number(kpis.expected_cents || 0) + Number(kpis.approved_cents || 0))}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Prevista: {formatBRL(kpis.expected_cents)} • Aprovada: {formatBRL(kpis.approved_cents)}
              </p>
            </div>
            <div className="protege-card p-5 border-l-4 border-l-rose-500">
              <p className="text-xs font-semibold text-rose-800">Estornos / Chargebacks</p>
              <p className="text-2xl font-extrabold text-rose-700 mt-1 tabular-nums">{formatBRL(kpis.clawback_cents)}</p>
              <p className="text-[11px] text-slate-500 mt-1">Líquida acumulada: <strong>{formatBRL(kpis.net_cents)}</strong></p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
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

          <AdminReportsSection demoFilter={demoFilter} daysFilter={daysFilter} />
        </div>
      )}

      {/* ==================== ABA 2: CRM KANBAN 11 ETAPAS + CLIENTES PF/PJ ==================== */}
      {tab === 'crm' && (
        <div className="space-y-6">
          <div className="overflow-x-auto kanban-scroll pb-4">
            <div className="flex gap-3 min-w-max">
              {CRM_STAGES.map((st) => {
                const stageLeads = (crmData?.leads || []).filter((l) => l.stage === st.code);
                return (
                  <div key={st.code} className="w-72 shrink-0 rounded-2xl bg-slate-100/90 border border-slate-200 p-3 space-y-2.5">
                    <div className="flex items-center justify-between px-1">
                      <span className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border ${st.color}`}>{st.label}</span>
                      <span className="text-xs font-extrabold text-slate-600 tabular-nums">{stageLeads.length}</span>
                    </div>

                    <div className="space-y-2.5 max-h-[440px] overflow-y-auto pr-0.5">
                      {stageLeads.length === 0 ? (
                        <p className="text-[11px] text-slate-400 text-center py-6">Sem leads nesta etapa</p>
                      ) : (
                        stageLeads.map((lead) => (
                          <div key={lead.id} className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs space-y-2 text-xs">
                            <div className="flex items-start justify-between gap-1">
                              <p className="font-bold text-[#0B1F3A] leading-tight">{lead.full_name}</p>
                              {lead.is_demo && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[9px] font-bold shrink-0">DEMO</span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600">{lead.category_name}</p>
                            <p className="text-[11px] font-bold text-[#155EEF] tabular-nums">{formatBRL(lead.estimated_value_cents)}</p>
                            {lead.loss_reason && (
                              <p className="text-[10px] text-rose-700 bg-rose-50 rounded p-1.5">Motivo perda: {lead.loss_reason}</p>
                            )}
                            {lead.stage === 'perdido' && (
                              <button
                                type="button"
                                onClick={() => reactivateLead(lead.id)}
                                className="w-full inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold text-[11px] hover:bg-emerald-100"
                              >
                                <RotateCcw className="w-3 h-3" /> Reativar Oportunidade
                              </button>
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

          {/* Nova Oportunidade + Cadastro Cliente PF/PJ + Agenda/Atividades */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
            <form onSubmit={handleCreateManualLead} className="lg:col-span-4 protege-card p-5 space-y-2.5">
              <h3 className="text-sm font-extrabold text-[#0B1F3A]">Nova Oportunidade no Funil</h3>
              <input required value={leadName} onChange={(e) => setLeadName(e.target.value)} placeholder="Nome do cliente / empresa *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              <input required type="email" value={leadEmail} onChange={(e) => setLeadEmail(e.target.value)} placeholder="E-mail *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              <input value={leadPhone} onChange={(e) => setLeadPhone(e.target.value)} placeholder="Telefone / WhatsApp" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              <select value={leadCatSlug} onChange={(e) => setLeadCatSlug(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
                {(overview?.categories || []).map((c: AnyRow) => (
                  <option key={c.slug} value={c.slug}>{c.name}</option>
                ))}
              </select>
              <input type="number" value={leadVal} onChange={(e) => setLeadVal(e.target.value)} placeholder="Valor estimado (R$)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              <button type="submit" className="w-full py-2 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
                Criar Oportunidade
              </button>
            </form>

            <form onSubmit={handleCreateCustomer} className="lg:col-span-4 protege-card p-5 space-y-2.5">
              <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
                <UserPlus className="w-4 h-4 text-[#0D9488]" /> Cadastrar Cliente PF / PJ ({customersList.length})
              </h3>
              <div className="grid grid-cols-3 gap-2">
                <select value={custType} onChange={(e) => setCustType(e.target.value as 'PF' | 'PJ')} className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white">
                  <option value="PF">PF</option>
                  <option value="PJ">PJ</option>
                </select>
                <input required value={custName} onChange={(e) => setCustName(e.target.value)} placeholder="Nome / Razão Social *" className="col-span-2 px-3 py-2 rounded-xl border border-slate-300" />
              </div>
              <input value={custDoc} onChange={(e) => setCustDoc(e.target.value)} placeholder="CPF ou CNPJ" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              <input required type="email" value={custEmail} onChange={(e) => setCustEmail(e.target.value)} placeholder="E-mail *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              <div className="grid grid-cols-2 gap-2">
                <input value={custPhone} onChange={(e) => setCustPhone(e.target.value)} placeholder="Telefone" className="px-3 py-2 rounded-xl border border-slate-300" />
                <select value={custSegment} onChange={(e) => setCustSegment(e.target.value)} className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white">
                  <option value="geral">Segmento: Geral</option>
                  <option value="pf_auto">PF Auto/Moto</option>
                  <option value="pf_familia">PF Família/Vida</option>
                  <option value="pj_pme">PJ PME/Empresarial</option>
                  <option value="investidor_consorcio">Consórcio/Imóveis</option>
                </select>
              </div>
              <button type="submit" className="w-full py-2 rounded-xl bg-[#0D9488] text-white font-semibold hover:bg-teal-700">
                Salvar Cliente no CRM
              </button>
            </form>

            <form onSubmit={addLeadActivity} className="lg:col-span-4 protege-card p-5 space-y-2.5">
              <h3 className="text-sm font-extrabold text-[#0B1F3A]">Agenda, Tarefa, Ligação ou Lembrete</h3>
              <select value={actLeadId} onChange={(e) => setActLeadId(e.target.value)} required className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="">Selecione o lead...</option>
                {(crmData?.leads || []).map((l) => (
                  <option key={l.id} value={l.id}>{l.full_name} ({l.category_name})</option>
                ))}
              </select>
              <select value={actType} onChange={(e) => setActType(e.target.value as typeof actType)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="call">Ligação realizada</option>
                <option value="whatsapp">Mensagem WhatsApp</option>
                <option value="meeting">Reunião agendada</option>
                <option value="task">Tarefa comercial</option>
                <option value="reminder">Lembrete de retorno</option>
                <option value="note">Anotação</option>
              </select>
              <input type="datetime-local" value={actDueAt} onChange={(e) => setActDueAt(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              <input type="text" required value={actTitle} onChange={(e) => setActTitle(e.target.value)} placeholder="Descrição da atividade..." className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              <button type="submit" className="w-full py-2 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]">
                Registrar na Agenda
              </button>
            </form>
          </div>

          <div className="protege-card p-5 space-y-2 text-xs">
            <h3 className="text-sm font-extrabold text-[#0B1F3A]">Atividades e Agenda Recente do CRM</h3>
            <div className="space-y-1.5 max-h-52 overflow-y-auto">
              {(crmData?.activities || []).map((a) => (
                <div key={a.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-[#0B1F3A]">[{a.activity_type}]</span>{' '}
                    <span className={a.completed_at ? 'line-through text-slate-400' : ''}>{a.title}</span>
                    {a.due_at && <span className="ml-2 text-[10px] text-[#155EEF]">Prazo: {formatDateTimeBR(a.due_at)}</span>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!a.completed_at && ['task', 'reminder', 'meeting'].includes(a.activity_type) && (
                      <button
                        type="button"
                        onClick={() => completeActivity(a.lead_id, a.id)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold"
                      >
                        <CheckSquare className="w-3 h-3" /> Concluir
                      </button>
                    )}
                    <span className="text-[10px] text-slate-400">{formatDateTimeBR(a.created_at)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== ABA 3: CENTRAL DE PARCERIAS ==================== */}
      {tab === 'parcerias' && (
        <AdminPartnershipsTab
          onNotify={(type, text) => {
            setToast({ type, text });
            if (type === 'ok') loadAll();
          }}
        />
      )}

      {/* ==================== ABA 4: VENDAS, COMISSÕES, CONTAS A RECEBER & CONCILIAÇÃO ==================== */}
      {tab === 'comissoes' && commData && (
        <div className="space-y-6">
          {/* Contratos Aguardando Confirmação Verificável do Parceiro (Seção 3.6) */}
          {pendingConfirmationContracts.length > 0 && (
            <div className="protege-card p-5 border-l-4 border-l-amber-500 space-y-3 text-xs">
              <h2 className="text-sm font-extrabold text-[#0B1F3A]">
                Contratos Aguardando Confirmação Verificável do Parceiro ({pendingConfirmationContracts.length})
              </h2>
              <div className="space-y-2">
                {pendingConfirmationContracts.map((ct: AnyRow) => (
                  <div key={ct.id} className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-[#0B1F3A]">{ct.contract_number} — {ct.product_name} ({ct.partner_name})</p>
                      <p className="text-slate-600">Cliente: {ct.customer_name} • Valor: {formatBRL(ct.total_value_cents)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleConfirmContract(ct.id)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-semibold hover:bg-emerald-800"
                    >
                      Confirmar Emissão Verificável
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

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

          <div className="protege-card p-6 space-y-4">
            <h2 className="text-base font-extrabold text-[#0B1F3A]">Livro Razão de Comissões, Conciliação e Estornos</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Contrato / Produto / Parceiro</th>
                    <th className="py-2 pr-3">Regra</th>
                    <th className="py-2 pr-3">Contratada</th>
                    <th className="py-2 pr-3">Recebida</th>
                    <th className="py-2 pr-3">Líquida</th>
                    <th className="py-2 pr-3">Conciliação</th>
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
                          <p className="text-[11px] text-slate-500">{cm.partner_name} • {cm.customer_name}</p>
                        </td>
                        <td className="py-3 pr-3">
                          {cm.rule_type === 'fixed' ? 'Valor Fixo' : `${formatPercentBR(cm.commission_rate_pct)} (${cm.rule_type})`}
                        </td>
                        <td className="py-3 pr-3 tabular-nums font-semibold">{formatBRL(cm.contracted_amount_cents)}</td>
                        <td className="py-3 pr-3 tabular-nums font-bold text-emerald-700">{formatBRL(cm.received_amount_cents)}</td>
                        <td className="py-3 pr-3 tabular-nums font-bold">{formatBRL(cm.net_amount_cents)}</td>
                        <td className="py-3 pr-3 text-[11px]">
                          {cm.reconciled_at ? (
                            <span className="text-emerald-700 font-semibold">{cm.reconciliation_ref}</span>
                          ) : (
                            <span className="text-slate-400">Pendente</span>
                          )}
                        </td>
                        <td className="py-3 pr-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${stMeta?.badge || ''}`}>
                            {stMeta?.label || cm.status}
                          </span>
                        </td>
                        <td className="py-3 text-right space-x-1 whitespace-nowrap">
                          {cm.status === 'prevista' && (
                            <button type="button" onClick={() => updateCommission(cm.id, 'approve')} className="px-2 py-1 rounded-lg bg-blue-50 text-blue-800 font-semibold">
                              Aprovar
                            </button>
                          )}
                          {(cm.status === 'prevista' || cm.status === 'aprovada') && (
                            <button type="button" onClick={() => updateCommission(cm.id, 'mark_received')} className="px-2 py-1 rounded-lg bg-emerald-600 text-white font-semibold">
                              Caixa
                            </button>
                          )}
                          {cm.status === 'recebida' && !cm.reconciled_at && (
                            <button type="button" onClick={() => updateCommission(cm.id, 'reconcile')} className="px-2 py-1 rounded-lg bg-[#0B1F3A] text-white font-semibold">
                              Conciliar
                            </button>
                          )}
                          {cm.status !== 'estornada' && (
                            <button type="button" onClick={() => updateCommission(cm.id, 'clawback')} className="px-2 py-1 rounded-lg border border-rose-200 text-rose-700 font-semibold">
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

          {/* Contas a Receber + Regras Comerciais + Simulador */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
            <div className="lg:col-span-6 protege-card p-6 space-y-4">
              <h3 className="text-sm font-extrabold text-[#0B1F3A]">Regras Comerciais por Parceiro × Produto</h3>
              <div className="space-y-2 max-h-44 overflow-y-auto">
                {commData.rules.map((r: AnyRow) => (
                  <div key={r.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex justify-between gap-2">
                    <div>
                      <p className="font-bold text-[#0B1F3A]">{r.rule_name}</p>
                      <p className="text-slate-500">{r.partner_name} • {r.rule_type} • {r.installments_count}x</p>
                    </div>
                    <span className="font-extrabold text-[#155EEF] tabular-nums shrink-0">
                      {r.rule_type === 'fixed' ? formatBRL(r.fixed_amount_cents) : formatPercentBR(r.commission_pct)}
                    </span>
                  </div>
                ))}
              </div>

              <form onSubmit={handleCreateCommissionRule} className="pt-3 border-t border-slate-200 space-y-2">
                <p className="font-bold text-[#0B1F3A]">Cadastrar Nova Regra Comercial</p>
                <div className="grid grid-cols-2 gap-2">
                  <select required value={rulePartnerId} onChange={(e) => setRulePartnerId(e.target.value)} className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white">
                    {(overview?.partners || []).map((p: AnyRow) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  <select value={ruleType} onChange={(e) => setRuleType(e.target.value as typeof ruleType)} className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white">
                    <option value="percentage">% sobre prêmio</option>
                    <option value="fixed">Valor fixo por venda</option>
                    <option value="percentage_received_commission">% sobre comissão recebida</option>
                    <option value="recurring">Comissão recorrente</option>
                  </select>
                </div>
                <input required value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="Nome da regra (ex.: Auto Frota 18%)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
                <div className="grid grid-cols-3 gap-2">
                  {ruleType === 'fixed' ? (
                    <input type="number" step="0.01" required value={ruleFixed} onChange={(e) => setRuleFixed(e.target.value)} placeholder="Fixo R$" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                  ) : (
                    <input type="number" step="0.1" required value={rulePct} onChange={(e) => setRulePct(e.target.value)} placeholder="Comissão %" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                  )}
                  <input type="number" min="1" max="60" value={ruleInstallments} onChange={(e) => setRuleInstallments(e.target.value)} placeholder="Parcelas" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                  <input type="number" min="0" max="100" value={ruleRepasse} onChange={(e) => setRuleRepasse(e.target.value)} placeholder="Repasse %" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                </div>
                <button type="submit" className="w-full py-2 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
                  Salvar Regra Comercial
                </button>
              </form>
            </div>

            <div className="lg:col-span-6 space-y-5">
              <div className="protege-card p-5 space-y-2.5">
                <h3 className="text-sm font-extrabold text-[#0B1F3A]">
                  Contas a Receber ({(commData.accountsReceivable || []).length} parcela(s) aberta(s))
                </h3>
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {(commData.accountsReceivable || []).map((inst: AnyRow) => (
                    <div key={inst.id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between">
                      <span>Parcela {inst.installment_number}/{inst.total_installments} • Prev.: {formatDateBR(inst.expected_date)}</span>
                      <strong className="tabular-nums text-amber-800">{formatBRL(inst.amount_cents)} ({inst.status})</strong>
                    </div>
                  ))}
                </div>
              </div>

              <div className="protege-card p-5 space-y-3">
                <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-2">
                  <Calculator className="w-4 h-4 text-[#0D9488]" /> Simulador de Cenários Comerciais
                </h3>
                <div className="grid grid-cols-3 gap-2">
                  <input type="number" value={scVolume} onChange={(e) => setScVolume(Number(e.target.value))} title="Vendas/mês" className="px-2.5 py-1.5 rounded-lg border border-slate-300" />
                  <input type="number" value={scAvgTicket} onChange={(e) => setScAvgTicket(Number(e.target.value))} title="Ticket médio R$" className="px-2.5 py-1.5 rounded-lg border border-slate-300" />
                  <input type="number" step="0.5" value={scCommPct} onChange={(e) => setScCommPct(Number(e.target.value))} title="Comissão %" className="px-2.5 py-1.5 rounded-lg border border-slate-300" />
                </div>
                <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#0B1F3A] text-white">
                  <div>
                    <p className="text-slate-300">Receita Bruta Est.</p>
                    <p className="text-base font-extrabold tabular-nums">{formatBRL(monthlyGrossRevenue * 100)}</p>
                  </div>
                  <div>
                    <p className="text-slate-300">Margem Líquida Est.</p>
                    <p className="text-base font-extrabold text-[#14B8A6] tabular-nums">{formatBRL(monthlyNetMargin * 100)}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== ABA REMUNERAÇÃO E MONETIZAÇÃO (19 SUBMENUS) ==================== */}
      {tab === 'remuneracao' && (
        <RemunerationHub
          key="remuneracao-hub"
          initialSubmenu="visao_geral"
          onNotify={(type, text) => setToast({ type, text })}
        />
      )}

      {/* ==================== ABA PLANOS E ASSINATURAS SAAS (PRIVADO) ==================== */}
      {tab === 'planos_saas' && (
        <RemunerationHub
          key="planos-saas-hub"
          initialSubmenu="planos_saas"
          onNotify={(type, text) => setToast({ type, text })}
        />
      )}

      {/* ==================== ABA 5: CENTRAL DE INTEGRAÇÕES & FILA ==================== */}
      {tab === 'integracoes' && overview && (
        <AdminIntegrationsTab
          partners={overview.partners || []}
          onNotify={(type, text) => {
            setToast({ type, text });
            if (type === 'ok') loadAll();
          }}
        />
      )}

      {/* ==================== ABA 6: RBAC 9 PERFIS, FAQ, CONTATO, SUSEP 2026 & AUDITORIA ==================== */}
      {tab === 'compliance' && overview && (
        <AdminGovernanceTab
          partners={overview.partners || []}
          sellers={overview.sellers || []}
          auditLogs={overview.auditLogs || []}
          consents={overview.consents || []}
          onNotify={(type, text) => setToast({ type, text })}
          onRefreshMain={loadAll}
        />
      )}
    </div>
  );
}
