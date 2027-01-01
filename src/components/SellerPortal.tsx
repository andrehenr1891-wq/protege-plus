'use client';

import { useEffect, useState } from 'react';
import {
  Briefcase,
  ShieldCheck,
  ShieldAlert,
  Calendar,
  DollarSign,
  CheckCircle2,
  AlertTriangle,
  FilePlus2,
} from 'lucide-react';
import { COMMISSION_STATUSES, CRM_STAGES, formatBRL, formatDateBR } from '@/lib/format';
import { ParticipantFinancialPanel } from '@/components/ParticipantFinancialPanel';

interface SellerData {
  seller: {
    id: string;
    display_name: string;
    susep_code: string | null;
    susep_verified: boolean;
    susep_segments: string[];
    susep_valid_until: string | null;
    default_repasse_pct: string;
    monthly_goal_cents: string;
  } | null;
  sessionSusep: {
    code: string | null;
    status: string;
    segments: string[];
    validUntil: string | null;
  };
  leads: Array<{
    id: string;
    full_name: string;
    email: string;
    phone: string | null;
    category_name: string;
    segment: string;
    stage: string;
    priority: string;
    estimated_value_cents: string;
    notes: string | null;
  }>;
  quotes: Array<{
    id: string;
    protocol_number: string;
    lead_name: string;
    category_name: string;
    segment: string;
    requires_susep_broker: boolean;
    status: string;
  }>;
  commissions: Array<{
    id: string;
    contract_number: string;
    product_name: string;
    partner_name: string;
    seller_repasse_cents: string;
    status: keyof typeof COMMISSION_STATUSES;
    expected_payment_date: string | null;
  }>;
  renewals: Array<{
    id: string;
    customer_name: string;
    policy_number: string | null;
    insured_asset_description: string | null;
    policy_end_date: string;
  }>;
  products: Array<{
    id: string;
    name: string;
    segment: string;
    requires_susep_broker: boolean;
    partner_name: string;
  }>;
}

export function SellerPortal() {
  const [data, setData] = useState<SellerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [quoteId, setQuoteId] = useState('');
  const [productId, setProductId] = useState('');
  const [title, setTitle] = useState('');
  const [totalReais, setTotalReais] = useState('');
  const [monthlyReais, setMonthlyReais] = useState('');
  const [deductibleReais, setDeductibleReais] = useState('');
  const [validUntil, setValidUntil] = useState(() => new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));

  async function load() {
    setLoading(true);
    try {
      const res = await fetch('/api/seller/overview');
      const json = await res.json();
      if (res.ok) {
        setData(json);
        if (json.quotes?.[0]) setQuoteId((prev) => prev || json.quotes[0].id);
        if (json.products?.[0]) setProductId((prev) => prev || json.products[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/seller/overview');
        const json = await res.json();
        if (res.ok && active) {
          setData(json);
          if (json.quotes?.[0]) setQuoteId((prev) => prev || json.quotes[0].id);
          if (json.products?.[0]) setProductId((prev) => prev || json.products[0].id);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function moveLeadStage(leadId: string, nextStage: string) {
    let lossReason: string | undefined;
    if (nextStage === 'perdido') {
      const input = window.prompt('Informe o motivo de perda do lead:');
      if (!input || input.trim().length < 3) return;
      lossReason = input.trim();
    }
    const res = await fetch('/api/crm/leads', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId, stage: nextStage, lossReason }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao mover etapa.' });
      return;
    }
    setToast({ type: 'ok', text: `Etapa atualizada para ${nextStage}.` });
    await load();
  }

  async function handleProposalSubmit(e: React.FormEvent) {
    e.preventDefault();
    setToast(null);
    const res = await fetch('/api/proposals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quoteRequestId: quoteId,
        productId,
        title,
        totalPriceReais: Number(totalReais),
        monthlyInstallmentReais: Number(monthlyReais),
        deductibleReais: deductibleReais ? Number(deductibleReais) : null,
        coverages: ['Cobertura principal conforme cotação oficial do parceiro'],
        relevantExclusions: ['Exclusões conforme condições gerais da seguradora/administradora'],
        validUntil,
        isDemo: false,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Proposta bloqueada.' });
      return;
    }
    setTitle('');
    setTotalReais('');
    setMonthlyReais('');
    setToast({ type: 'ok', text: `Proposta ${json.proposalCode} emitida e enviada ao cliente.` });
    await load();
  }

  if (loading) return <div className="p-12 text-center text-sm text-slate-500">Carregando Painel do Consultor...</div>;
  if (!data) return <div className="p-12 text-center text-sm text-rose-600">Sem acesso ao Painel do Consultor.</div>;

  const repasseRecebido = data.commissions
    .filter((c) => c.status === 'recebida')
    .reduce((acc, c) => acc + Number(c.seller_repasse_cents || 0), 0);
  const repassePrevisto = data.commissions
    .filter((c) => c.status === 'prevista' || c.status === 'aprovada')
    .reduce((acc, c) => acc + Number(c.seller_repasse_cents || 0), 0);

  const isSusepOk = data.sessionSusep.status === 'verified' && Boolean(data.sessionSusep.code);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="rounded-2xl bg-[#0B1F3A] text-white p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase text-[#14B8A6]">
            <Briefcase className="w-4 h-4" /> Painel de Vendedores e Corretores
          </span>
          <h1 className="text-2xl font-extrabold">{data.seller?.display_name || 'Consultor Comercial'}</h1>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {isSusepOk ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-200 text-xs font-semibold">
                <ShieldCheck className="w-4 h-4" /> Habilitado SUSEP: {data.sessionSusep.code} (Segmentos: {data.sessionSusep.segments.join(', ')})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 text-amber-200 text-xs font-semibold">
                <ShieldAlert className="w-4 h-4" /> Sem habilitação SUSEP — atuação restrita a Consórcios e Soluções Financeiras (bloqueio técnico ativo para Seguros)
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 shrink-0">
          <div className="bg-white/10 rounded-xl px-4 py-2.5">
            <p className="text-[11px] text-slate-300">Meus Leads</p>
            <p className="text-xl font-extrabold tabular-nums">{data.leads.length}</p>
          </div>
          <div className="bg-white/10 rounded-xl px-4 py-2.5">
            <p className="text-[11px] text-slate-300">Repasse Previsto</p>
            <p className="text-lg font-extrabold text-amber-300 tabular-nums">{formatBRL(repassePrevisto)}</p>
          </div>
          <div className="bg-white/10 rounded-xl px-4 py-2.5">
            <p className="text-[11px] text-slate-300">Repasse Recebido</p>
            <p className="text-lg font-extrabold text-[#14B8A6] tabular-nums">{formatBRL(repasseRecebido)}</p>
          </div>
        </div>
      </div>

      {toast && (
        <div className={`p-4 rounded-xl border text-sm flex items-center gap-2 ${toast.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
          {toast.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Carteira de Leads */}
        <div className="lg:col-span-7 protege-card p-6 space-y-4">
          <h2 className="text-base font-extrabold text-[#0B1F3A]">Minha Carteira de Leads no Funil (11 Etapas)</h2>
          <div className="space-y-3">
            {data.leads.map((lead) => (
              <div key={lead.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <p className="font-bold text-sm text-[#0B1F3A]">{lead.full_name}</p>
                  <p className="text-slate-600">{lead.category_name} • {lead.email} • {lead.phone || 'Sem fone'}</p>
                  <p className="text-slate-500">Valor estimado: <strong className="tabular-nums">{formatBRL(lead.estimated_value_cents)}</strong></p>
                </div>
                <select
                  value={lead.stage}
                  onChange={(e) => moveLeadStage(lead.id, e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-[#0B1F3A]"
                >
                  {CRM_STAGES.map((st) => (
                    <option key={st.code} value={st.code}>{st.label}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </div>

        {/* Emissão de Proposta (com validação real do Gate SUSEP) */}
        <form onSubmit={handleProposalSubmit} className="lg:col-span-5 protege-card p-6 space-y-3 h-fit">
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <FilePlus2 className="w-4 h-4 text-[#155EEF]" /> Emitir Proposta Assistida
          </h2>
          <p className="text-[11px] text-slate-600">
            Propostas do segmento <strong>Seguros</strong> exigem habilitação SUSEP verificada por segmento. Tentativas sem registro são bloqueadas e auditadas.
          </p>
          <select value={quoteId} onChange={(e) => setQuoteId(e.target.value)} required className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs">
            <option value="">Selecione a solicitação...</option>
            {data.quotes.map((q) => (
              <option key={q.id} value={q.id}>{q.protocol_number} — {q.lead_name} ({q.category_name})</option>
            ))}
          </select>
          <select value={productId} onChange={(e) => setProductId(e.target.value)} required className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs">
            <option value="">Selecione o produto...</option>
            {data.products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {p.partner_name} {p.requires_susep_broker ? '[Exige SUSEP]' : '[BCB/Livre]'}
              </option>
            ))}
          </select>
          <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Título da proposta" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
          <div className="grid grid-cols-3 gap-2">
            <input type="number" step="0.01" required value={totalReais} onChange={(e) => setTotalReais(e.target.value)} placeholder="Total R$" className="px-3 py-2 rounded-xl border border-slate-300 text-xs" />
            <input type="number" step="0.01" required value={monthlyReais} onChange={(e) => setMonthlyReais(e.target.value)} placeholder="Parcela R$" className="px-3 py-2 rounded-xl border border-slate-300 text-xs" />
            <input type="number" step="0.01" value={deductibleReais} onChange={(e) => setDeductibleReais(e.target.value)} placeholder="Franquia" className="px-3 py-2 rounded-xl border border-slate-300 text-xs" />
          </div>
          <input type="date" required value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
          <button type="submit" id="seller-submit-proposal-btn" className="w-full py-2.5 rounded-xl bg-[#155EEF] text-white text-xs font-semibold hover:bg-[#0E4BC7]">
            Registrar Proposta
          </button>
        </form>
      </div>

      {/* Extrato de Repasses e Renovações */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 protege-card p-6 space-y-3">
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <DollarSign className="w-4 h-4 text-[#0D9488]" /> Extrato Individual de Repasses de Comissão
          </h2>
          <div className="space-y-2">
            {data.commissions.map((cm) => (
              <div key={cm.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-[#0B1F3A]">{cm.contract_number} — {cm.product_name}</p>
                  <p className="text-slate-500">{cm.partner_name} • Previsão: {formatDateBR(cm.expected_payment_date)}</p>
                </div>
                <div className="text-right">
                  <p className="font-extrabold text-[#0B1F3A] tabular-nums">{formatBRL(cm.seller_repasse_cents)}</p>
                  <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${COMMISSION_STATUSES[cm.status]?.badge || ''}`}>
                    {COMMISSION_STATUSES[cm.status]?.label || cm.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 protege-card p-6 space-y-3">
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <Calendar className="w-4 h-4 text-amber-600" /> Agenda de Renovações
          </h2>
          {data.renewals.length === 0 ? (
            <p className="text-xs text-slate-500">Sem renovações próximas sob sua responsabilidade.</p>
          ) : (
            data.renewals.map((r) => (
              <div key={r.id} className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs">
                <p className="font-bold text-amber-900">{r.customer_name}</p>
                <p className="text-amber-800">{r.insured_asset_description || r.policy_number}</p>
                <p className="text-amber-900 font-semibold mt-0.5">Vence em {formatDateBR(r.policy_end_date)}</p>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Painel Financeiro Individual do Corretor / Consultor & Contratos de Adesão (Seção 7) */}
      <div className="pt-4 border-t border-slate-200 space-y-3">
        <h2 className="text-lg font-extrabold text-[#0B1F3A]">
          Meu Financeiro Individual, Condições Contratuais & Repasses
        </h2>
        <ParticipantFinancialPanel
          roleTitle="Corretor / Consultor"
          onNotify={(type, text) => setToast({ type, text })}
        />
      </div>
    </div>
  );
}
