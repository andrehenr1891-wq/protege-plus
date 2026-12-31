'use client';

import { useEffect, useState } from 'react';
import {
  Building2,
  ShieldCheck,
  FilePlus2,
  CheckCircle2,
  AlertTriangle,
  Package,
  DollarSign,
  Ban,
} from 'lucide-react';
import { COMMISSION_STATUSES, formatBRL, formatDateBR } from '@/lib/format';

interface PartnerData {
  partner: {
    id: string;
    name: string;
    legal_name: string;
    cnpj: string;
    partner_type: string;
    regulatory_authority: string;
    regulatory_code: string | null;
    approval_status: string;
    sla_hours: number;
  } | null;
  isolatedPartnerId: string | null;
  leads: Array<{ id: string; full_name: string; email: string; category_name: string; stage: string; estimated_value_cents: string; is_demo: boolean }>;
  quotes: Array<{ id: string; protocol_number: string; lead_name: string; category_name: string; segment: string; product_id: string | null; status: string; created_at: string }>;
  proposals: Array<{ id: string; proposal_code: string; title: string; total_price_cents: string; valid_until: string; status: string }>;
  contracts: Array<{ id: string; contract_number: string; customer_name: string; product_name: string; total_value_cents: string; status: string; starts_at: string }>;
  commissions: Array<{ id: string; contract_number: string; product_name: string; contracted_amount_cents: string; received_amount_cents: string; expected_amount_cents: string; status: keyof typeof COMMISSION_STATUSES }>;
  products: Array<{ id: string; name: string; category_name: string; quoting_modality: string; availability_status: string }>;
  categories: Array<{ id: string; name: string; slug: string; segment: string }>;
}

export function PartnerPortal() {
  const [data, setData] = useState<PartnerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Form nova proposta do parceiro
  const [quoteId, setQuoteId] = useState('');
  const [productId, setProductId] = useState('');
  const [propTitle, setPropTitle] = useState('');
  const [totalReais, setTotalReais] = useState('');
  const [monthlyReais, setMonthlyReais] = useState('');
  const [deductibleReais, setDeductibleReais] = useState('');
  const [validUntil, setValidUntil] = useState(
    new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10)
  );

  // Form novo produto do parceiro
  const [newProdCatId, setNewProdCatId] = useState('');
  const [newProdName, setNewProdName] = useState('');
  const [newProdSummary, setNewProdSummary] = useState('');
  const [newProdModality, setNewProdModality] = useState<'manual_assisted' | 'partner_redirect' | 'api_automated'>('manual_assisted');

  async function load() {
    setLoading(true);
    try {
      const res = await fetch('/api/partner/overview');
      const json = await res.json();
      if (res.ok) {
        setData(json);
        if (json.quotes?.[0] && !quoteId) setQuoteId(json.quotes[0].id);
        if (json.products?.[0] && !productId) setProductId(json.products[0].id);
        if (json.categories?.[0] && !newProdCatId) setNewProdCatId(json.categories[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmitProposal(e: React.FormEvent) {
    e.preventDefault();
    setToast(null);
    const res = await fetch('/api/proposals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quoteRequestId: quoteId,
        productId,
        title: propTitle,
        totalPriceReais: Number(totalReais),
        monthlyInstallmentReais: Number(monthlyReais),
        deductibleReais: deductibleReais ? Number(deductibleReais) : null,
        coverages: ['Cobertura principal conforme condições gerais do parceiro', 'Assistência 24h conforme apólice/contrato'],
        relevantExclusions: ['Exclusões gerais descritas nas condições contratuais oficiais do parceiro'],
        validUntil,
        isDemo: false,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao enviar proposta.' });
      return;
    }
    setPropTitle('');
    setTotalReais('');
    setMonthlyReais('');
    setToast({ type: 'ok', text: `Proposta ${json.proposalCode} enviada ao cliente e registrada sob isolamento RLS.` });
    await load();
  }

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    setToast(null);
    const res = await fetch('/api/admin/manage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_product',
        categoryId: newProdCatId,
        name: newProdName,
        summary: newProdSummary,
        quotingModality: newProdModality,
        availabilityStatus: 'available',
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao cadastrar produto.' });
      return;
    }
    setNewProdName('');
    setNewProdSummary('');
    setToast({ type: 'ok', text: 'Produto autorizado cadastrado no catálogo do parceiro.' });
    await load();
  }

  async function handleCancelContract(contractId: string) {
    const reason = window.prompt('Informe o motivo do cancelamento informado pelo parceiro:');
    if (!reason || reason.trim().length < 5) return;
    const res = await fetch('/api/admin/manage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'cancel_contract', contractId, reason }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao cancelar contrato.' });
      return;
    }
    setToast({ type: 'ok', text: `Cancelamento registrado com estorno automático de ${json.commissionsClawedBack} comissão(ões).` });
    await load();
  }

  if (loading) return <div className="p-12 text-center text-sm text-slate-500">Carregando Portal do Parceiro...</div>;
  if (!data) return <div className="p-12 text-center text-sm text-rose-600">Sem acesso ao Portal do Parceiro.</div>;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="rounded-2xl bg-[#0B1F3A] text-white p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase text-[#14B8A6]">
            <Building2 className="w-4 h-4" /> Portal Isolado de Parceiros (PostgreSQL RLS Ativo)
          </span>
          <h1 className="text-2xl font-extrabold">{data.partner?.name || 'Parceiro PROTEGE+'}</h1>
          <p className="text-xs text-slate-300">
            CNPJ: {data.partner?.cnpj} • Registro: {data.partner?.regulatory_code || '—'} • Nenhum dado de terceiros é acessível nesta sessão.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="bg-white/10 rounded-xl px-4 py-2.5">
            <p className="text-[11px] text-slate-300">Leads</p>
            <p className="text-xl font-extrabold tabular-nums">{data.leads.length}</p>
          </div>
          <div className="bg-white/10 rounded-xl px-4 py-2.5">
            <p className="text-[11px] text-slate-300">Propostas</p>
            <p className="text-xl font-extrabold tabular-nums">{data.proposals.length}</p>
          </div>
          <div className="bg-white/10 rounded-xl px-4 py-2.5">
            <p className="text-[11px] text-slate-300">Contratos</p>
            <p className="text-xl font-extrabold text-[#14B8A6] tabular-nums">{data.contracts.length}</p>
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
        {/* Enviar Nova Proposta */}
        <form onSubmit={handleSubmitProposal} className="lg:col-span-5 protege-card p-6 space-y-3">
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <FilePlus2 className="w-4 h-4 text-[#155EEF]" /> Enviar Proposta Oficial para Solicitação
          </h2>
          <select value={quoteId} onChange={(e) => setQuoteId(e.target.value)} required className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs">
            <option value="">Selecione a solicitação...</option>
            {data.quotes.map((q) => (
              <option key={q.id} value={q.id}>{q.protocol_number} — {q.lead_name} ({q.category_name})</option>
            ))}
          </select>
          <select value={productId} onChange={(e) => setProductId(e.target.value)} required className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs">
            <option value="">Selecione seu produto...</option>
            {data.products.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <input type="text" required value={propTitle} onChange={(e) => setPropTitle(e.target.value)} placeholder="Título da proposta (ex.: Auto Completo — Franquia Reduzida)" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
          <div className="grid grid-cols-3 gap-2">
            <input type="number" step="0.01" required value={totalReais} onChange={(e) => setTotalReais(e.target.value)} placeholder="Total R$" className="px-3 py-2 rounded-xl border border-slate-300 text-xs" />
            <input type="number" step="0.01" required value={monthlyReais} onChange={(e) => setMonthlyReais(e.target.value)} placeholder="Parcela R$" className="px-3 py-2 rounded-xl border border-slate-300 text-xs" />
            <input type="number" step="0.01" value={deductibleReais} onChange={(e) => setDeductibleReais(e.target.value)} placeholder="Franquia R$" className="px-3 py-2 rounded-xl border border-slate-300 text-xs" />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-slate-600 block mb-1">Validade da proposta</label>
            <input type="date" required value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
          </div>
          <button type="submit" className="w-full py-2.5 rounded-xl bg-[#155EEF] text-white text-xs font-semibold hover:bg-[#0E4BC7]">
            Publicar Proposta para o Cliente
          </button>
        </form>

        {/* Leads & Solicitações Autorizadas */}
        <div className="lg:col-span-7 protege-card p-6 space-y-3">
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#0D9488]" /> Leads e Solicitações Exclusivas deste Parceiro
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Lead / Cliente</th>
                  <th className="py-2 pr-3">Categoria</th>
                  <th className="py-2 pr-3">Etapa CRM</th>
                  <th className="py-2 text-right">Valor Est.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.leads.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 pr-3 font-semibold text-[#0B1F3A]">{l.full_name}</td>
                    <td className="py-2.5 pr-3">{l.category_name}</td>
                    <td className="py-2.5 pr-3"><span className="px-2 py-0.5 rounded bg-slate-100">{l.stage}</span></td>
                    <td className="py-2.5 text-right tabular-nums">{formatBRL(l.estimated_value_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Contratos & Comissões do Parceiro */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 protege-card p-6 space-y-3">
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <DollarSign className="w-4 h-4 text-[#0D9488]" /> Contratos e Informes de Cancelamento / Comissões
          </h2>
          <div className="space-y-2.5">
            {data.contracts.map((ct) => (
              <div key={ct.id} className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-bold text-[#0B1F3A]">{ct.contract_number} — {ct.product_name}</p>
                  <p className="text-slate-500">Cliente: {ct.customer_name} • Início: {formatDateBR(ct.starts_at)} • {formatBRL(ct.total_value_cents)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${ct.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                    {ct.status}
                  </span>
                  {ct.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => handleCancelContract(ct.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 font-semibold"
                    >
                      <Ban className="w-3 h-3" /> Informar Cancelamento
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-200">
            <h3 className="text-xs font-bold text-[#0B1F3A] mb-2">Borderô de Comissões do Parceiro</h3>
            <div className="space-y-1.5">
              {data.commissions.map((cm) => (
                <div key={cm.id} className="flex items-center justify-between text-xs p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                  <span><strong>{cm.contract_number}</strong> • {cm.product_name}</span>
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums font-bold">{formatBRL(cm.contracted_amount_cents)}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${COMMISSION_STATUSES[cm.status]?.badge || ''}`}>
                      {COMMISSION_STATUSES[cm.status]?.label || cm.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Produtos Autorizados do Parceiro */}
        <form onSubmit={handleCreateProduct} className="lg:col-span-5 protege-card p-6 space-y-3">
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <Package className="w-4 h-4 text-[#155EEF]" /> Meus Produtos Autorizados ({data.products.length})
          </h2>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {data.products.map((p) => (
              <div key={p.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex justify-between">
                <span className="font-semibold text-[#0B1F3A]">{p.name}</span>
                <span className="text-slate-500">{p.availability_status}</span>
              </div>
            ))}
          </div>
          <div className="pt-3 border-t border-slate-200 space-y-2.5">
            <p className="text-xs font-bold text-[#0B1F3A]">Cadastrar novo produto autorizado</p>
            <select value={newProdCatId} onChange={(e) => setNewProdCatId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs">
              {data.categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <input type="text" required value={newProdName} onChange={(e) => setNewProdName(e.target.value)} placeholder="Nome do produto" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
            <input type="text" required value={newProdSummary} onChange={(e) => setNewProdSummary(e.target.value)} placeholder="Descrição objetiva" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
            <select value={newProdModality} onChange={(e) => setNewProdModality(e.target.value as 'manual_assisted' | 'partner_redirect' | 'api_automated')} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs">
              <option value="manual_assisted">Cotação Manual Assistida</option>
              <option value="partner_redirect">Redirecionamento Autorizado</option>
              <option value="api_automated">API Automatizada</option>
            </select>
            <button type="submit" className="w-full py-2.5 rounded-xl bg-[#0B1F3A] text-white text-xs font-semibold hover:bg-[#155EEF]">
              Adicionar Produto
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
