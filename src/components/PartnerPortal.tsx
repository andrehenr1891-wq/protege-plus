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
  Upload,
  Download,
  MessageSquare,
  FileDown,
} from 'lucide-react';
import { COMMISSION_STATUSES, formatBRL, formatDateBR, formatDateTimeBR } from '@/lib/format';
import { ParticipantFinancialPanel } from '@/components/ParticipantFinancialPanel';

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
    partnership_stage?: string;
    contact_name?: string | null;
    contact_email?: string | null;
    contact_phone?: string | null;
    address?: string | null;
    website?: string | null;
    sla_hours: number;
  } | null;
  isolatedPartnerId: string | null;
  leads: Array<{ id: string; full_name: string; email: string; category_name: string; stage: string; estimated_value_cents: string; is_demo: boolean }>;
  quotes: Array<{ id: string; protocol_number: string; lead_name: string; category_name: string; segment: string; product_id: string | null; status: string; created_at: string }>;
  proposals: Array<{ id: string; proposal_code: string; title: string; total_price_cents: string; valid_until: string; status: string; analysis_status?: string }>;
  contracts: Array<{ id: string; contract_number: string; customer_name: string; product_name: string; total_value_cents: string; status: string; partner_confirmation_status?: string; partner_confirmation_code?: string | null; starts_at: string }>;
  commissions: Array<{ id: string; contract_number: string; product_name: string; contracted_amount_cents: string; received_amount_cents: string; expected_amount_cents: string; status: keyof typeof COMMISSION_STATUSES }>;
  products: Array<{ id: string; name: string; category_name: string; quoting_modality: string; availability_status: string }>;
  documents: Array<{ id: string; document_type: string; file_name: string; file_size_bytes: string; verification_status: string; created_at: string }>;
  adminMessages: Array<{ id: string; new_state: { subject?: string; message?: string; senderName?: string }; created_at: string }>;
  categories: Array<{ id: string; name: string; slug: string; segment: string }>;
}

export function PartnerPortal() {
  const [data, setData] = useState<PartnerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Nova proposta
  const [quoteId, setQuoteId] = useState('');
  const [productId, setProductId] = useState('');
  const [propTitle, setPropTitle] = useState('');
  const [totalReais, setTotalReais] = useState('');
  const [monthlyReais, setMonthlyReais] = useState('');
  const [deductibleReais, setDeductibleReais] = useState('');
  const [coveragesText, setCoveragesText] = useState('Cobertura principal conforme condições gerais, Assistência 24h');
  const [exclusionsText, setExclusionsText] = useState('Exclusões gerais descritas nas condições contratuais oficiais');
  const [validUntil, setValidUntil] = useState(() => new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10));

  // Novo produto
  const [newProdCatId, setNewProdCatId] = useState('');
  const [newProdName, setNewProdName] = useState('');
  const [newProdSummary, setNewProdSummary] = useState('');
  const [newProdModality, setNewProdModality] = useState<'manual_assisted' | 'partner_redirect' | 'api_automated'>('manual_assisted');

  // Upload documento
  const [docType, setDocType] = useState('apolice');
  const [docFile, setDocFile] = useState<File | null>(null);

  // Dados cadastrais + Mensagem à Administração
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [msgSubject, setMsgSubject] = useState('');
  const [msgBody, setMsgBody] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await fetch('/api/partner/overview');
      const json = await res.json();
      if (res.ok) {
        setData(json);
        if (json.quotes?.[0]) setQuoteId((prev) => prev || json.quotes[0].id);
        if (json.products?.[0]) setProductId((prev) => prev || json.products[0].id);
        if (json.categories?.[0]) setNewProdCatId((prev) => prev || json.categories[0].id);
        if (json.partner) {
          setContactName(json.partner.contact_name || '');
          setContactPhone(json.partner.contact_phone || '');
          setWebsite(json.partner.website || '');
        }
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/partner/overview');
        const json = await res.json();
        if (res.ok && active) {
          setData(json);
          if (json.quotes?.[0]) setQuoteId((prev) => prev || json.quotes[0].id);
          if (json.products?.[0]) setProductId((prev) => prev || json.products[0].id);
          if (json.categories?.[0]) setNewProdCatId((prev) => prev || json.categories[0].id);
          if (json.partner) {
            setContactName(json.partner.contact_name || '');
            setContactPhone(json.partner.contact_phone || '');
            setWebsite(json.partner.website || '');
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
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
        coverages: coveragesText.split(',').map((s) => s.trim()).filter(Boolean),
        relevantExclusions: exclusionsText.split(',').map((s) => s.trim()).filter(Boolean),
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

  async function handleUpdateProposalAnalysis(proposalId: string, analysisStatus: string) {
    let pendingDocumentsNotes: string | undefined;
    if (analysisStatus === 'pendencia_documentos') {
      const note = window.prompt('Informe quais documentos estão pendentes:');
      if (!note) return;
      pendingDocumentsNotes = note;
    }
    const res = await fetch('/api/proposals', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proposalId, analysisStatus, pendingDocumentsNotes }),
    });
    if (res.ok) {
      setToast({ type: 'ok', text: `Status de análise atualizado para ${analysisStatus}.` });
      await load();
    }
  }

  async function handleConfirmContract(contractId: string) {
    const code = window.prompt('Informe o código/protocolo oficial de confirmação de emissão:');
    if (!code || code.trim().length < 3) return;
    const policyNumber = window.prompt('Número da apólice ou deixe vazio se consórcio/outro:') || null;
    const res = await fetch(`/api/contracts/${contractId}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'confirm', confirmationCode: code.trim(), policyNumber }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao confirmar contrato.' });
      return;
    }
    setToast({ type: 'ok', text: 'Emissão confirmada oficialmente e auditada!' });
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

  async function handleUploadDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!docFile) return;
    const fd = new FormData();
    fd.append('file', docFile);
    fd.append('documentType', docType);
    const res = await fetch('/api/client/documents', { method: 'POST', body: fd });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Falha no upload do arquivo.' });
      return;
    }
    setDocFile(null);
    setToast({ type: 'ok', text: `Documento "${json.fileName}" anexado com SHA-256.` });
    await load();
  }

  async function handleUpdateProfile(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/partner/overview', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contactName, contactPhone, website }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Falha ao atualizar cadastro.' });
      return;
    }
    setToast({ type: 'ok', text: 'Dados cadastrais do parceiro atualizados e auditados.' });
    await load();
  }

  async function handleSendAdminMessage(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/partner/overview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject: msgSubject, message: msgBody }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Falha ao enviar mensagem.' });
      return;
    }
    setMsgSubject('');
    setMsgBody('');
    setToast({ type: 'ok', text: json.message });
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
            CNPJ: {data.partner?.cnpj} • Registro: {data.partner?.regulatory_code || '—'} • Estágio: {data.partner?.partnership_stage || data.partner?.approval_status}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href="/api/reports/export?type=sales&format=csv" className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold">
            <FileDown className="w-3.5 h-3.5" /> Relatório Vendas CSV
          </a>
          <a href="/api/reports/export?type=commissions&format=pdf" className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#14B8A6] text-[#0B1F3A] hover:bg-teal-400 text-xs font-bold">
            <FileDown className="w-3.5 h-3.5" /> Borderô PDF
          </a>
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
        <form onSubmit={handleSubmitProposal} className="lg:col-span-5 protege-card p-6 space-y-2.5 text-xs">
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <FilePlus2 className="w-4 h-4 text-[#155EEF]" /> Enviar Proposta Oficial para Solicitação
          </h2>
          <select value={quoteId} onChange={(e) => setQuoteId(e.target.value)} required className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
            <option value="">Selecione a solicitação...</option>
            {data.quotes.map((q) => (
              <option key={q.id} value={q.id}>{q.protocol_number} — {q.lead_name} ({q.category_name})</option>
            ))}
          </select>
          <select value={productId} onChange={(e) => setProductId(e.target.value)} required className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
            <option value="">Selecione seu produto...</option>
            {data.products.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <input type="text" required value={propTitle} onChange={(e) => setPropTitle(e.target.value)} placeholder="Título da proposta" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <div className="grid grid-cols-3 gap-2">
            <input type="number" step="0.01" required value={totalReais} onChange={(e) => setTotalReais(e.target.value)} placeholder="Total R$" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input type="number" step="0.01" required value={monthlyReais} onChange={(e) => setMonthlyReais(e.target.value)} placeholder="Parcela R$" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input type="number" step="0.01" value={deductibleReais} onChange={(e) => setDeductibleReais(e.target.value)} placeholder="Franquia R$" className="px-3 py-2 rounded-xl border border-slate-300" />
          </div>
          <input value={coveragesText} onChange={(e) => setCoveragesText(e.target.value)} placeholder="Coberturas (separadas por vírgula)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <input value={exclusionsText} onChange={(e) => setExclusionsText(e.target.value)} placeholder="Exclusões relevantes (separadas por vírgula)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <div>
            <label className="text-[11px] font-semibold text-slate-600 block mb-1">Validade da proposta</label>
            <input type="date" required value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          </div>
          <button type="submit" className="w-full py-2.5 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
            Publicar Proposta para o Cliente
          </button>
        </form>

        {/* Leads & Propostas com Status de Análise */}
        <div className="lg:col-span-7 protege-card p-6 space-y-4 text-xs">
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#0D9488]" /> Oportunidades e Propostas Exclusivas deste Parceiro
          </h2>
          <div className="overflow-x-auto max-h-44">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Lead / Cliente</th>
                  <th className="py-2 pr-3">Categoria</th>
                  <th className="py-2 pr-3">Etapa</th>
                  <th className="py-2 text-right">Valor Est.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.leads.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2 pr-3 font-semibold text-[#0B1F3A]">{l.full_name}</td>
                    <td className="py-2 pr-3">{l.category_name}</td>
                    <td className="py-2 pr-3"><span className="px-2 py-0.5 rounded bg-slate-100">{l.stage}</span></td>
                    <td className="py-2 text-right tabular-nums">{formatBRL(l.estimated_value_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pt-3 border-t border-slate-200 space-y-2">
            <h3 className="font-bold text-[#0B1F3A]">Acompanhamento de Análise de Propostas</h3>
            <div className="space-y-1.5 max-h-44 overflow-y-auto">
              {data.proposals.map((p) => (
                <div key={p.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#0B1F3A]">{p.proposal_code} — {p.title}</p>
                    <p className="text-slate-500">{formatBRL(p.total_price_cents)} • Val.: {formatDateBR(p.valid_until)}</p>
                  </div>
                  <select
                    aria-label={`Análise de ${p.proposal_code}`}
                    value={p.analysis_status || 'recebida'}
                    onChange={(e) => handleUpdateProposalAnalysis(p.id, e.target.value)}
                    className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px]"
                  >
                    <option value="recebida">Recebida</option>
                    <option value="enviada_fornecedor">Enviada ao fornecedor</option>
                    <option value="em_analise">Em análise</option>
                    <option value="pendencia_documentos">Pendência de documentos</option>
                    <option value="aprovada_fornecedor">Aprovada</option>
                    <option value="recusada_fornecedor">Recusada</option>
                    <option value="emitida">Emitida</option>
                  </select>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Contratos (com Confirmação Verificável), Comissões, Documentos e Catálogo */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
        <div className="lg:col-span-7 protege-card p-6 space-y-3">
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <DollarSign className="w-4 h-4 text-[#0D9488]" /> Contratos, Confirmação de Emissão e Comissões
          </h2>
          <div className="space-y-2.5">
            {data.contracts.map((ct) => (
              <div key={ct.id} className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-[#0B1F3A]">{ct.contract_number} — {ct.product_name}</p>
                  <p className="text-slate-500">
                    Cliente: {ct.customer_name} • Início: {formatDateBR(ct.starts_at)} • {formatBRL(ct.total_value_cents)}
                    {ct.partner_confirmation_code ? ` • Prot.: ${ct.partner_confirmation_code}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${ct.status === 'active' ? 'bg-emerald-100 text-emerald-800' : ct.status === 'pending_docs' ? 'bg-amber-100 text-amber-900' : 'bg-rose-100 text-rose-800'}`}>
                    {ct.status}
                  </span>
                  {ct.partner_confirmation_status === 'awaiting_partner_confirmation' && ct.status !== 'cancelled' && (
                    <button
                      type="button"
                      onClick={() => handleConfirmContract(ct.id)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                    >
                      Confirmar Emissão
                    </button>
                  )}
                  {ct.status !== 'cancelled' && (
                    <button
                      type="button"
                      onClick={() => handleCancelContract(ct.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 font-semibold"
                    >
                      <Ban className="w-3 h-3" /> Cancelar
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-200">
            <h3 className="font-bold text-[#0B1F3A] mb-2">Borderô de Comissões do Parceiro</h3>
            <div className="space-y-1.5">
              {data.commissions.map((cm) => (
                <div key={cm.id} className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-100">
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

        <div className="lg:col-span-5 space-y-5">
          {/* Anexar Documentos */}
          <form onSubmit={handleUploadDoc} className="protege-card p-5 space-y-2.5">
            <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
              <Upload className="w-4 h-4 text-[#155EEF]" /> Anexar Documentos ({data.documents?.length ?? 0})
            </h3>
            <select value={docType} onChange={(e) => setDocType(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
              <option value="apolice">Apólice Emitida</option>
              <option value="proposta">Proposta Oficial PDF</option>
              <option value="contrato_consorcio">Contrato de Consórcio</option>
              <option value="contrato_parceria">Documentação Cadastral/Contratual</option>
            </select>
            <input type="file" accept=".pdf,.png,.jpg,.jpeg,.txt" required onChange={(e) => setDocFile(e.target.files?.[0] || null)} className="w-full border border-slate-300 rounded-xl p-2 bg-white" />
            <button type="submit" disabled={!docFile} className="w-full py-2 rounded-xl bg-[#0D9488] text-white font-semibold hover:bg-teal-700 disabled:opacity-50">
              Enviar Documento com SHA-256
            </button>
            {(data.documents || []).length > 0 && (
              <div className="space-y-1 max-h-28 overflow-y-auto pt-1">
                {data.documents.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-50">
                    <span className="truncate">{d.file_name}</span>
                    <a href={`/api/documents/${d.id}`} className="inline-flex items-center gap-1 text-[#155EEF] font-bold shrink-0 hover:underline">
                      <Download className="w-3 h-3" /> Baixar
                    </a>
                  </div>
                ))}
              </div>
            )}
          </form>

          {/* Meus Produtos */}
          <form onSubmit={handleCreateProduct} className="protege-card p-5 space-y-2.5">
            <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
              <Package className="w-4 h-4 text-[#155EEF]" /> Meus Produtos Autorizados ({data.products.length})
            </h3>
            <select value={newProdCatId} onChange={(e) => setNewProdCatId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
              {data.categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <input type="text" required value={newProdName} onChange={(e) => setNewProdName(e.target.value)} placeholder="Nome do produto" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <input type="text" required value={newProdSummary} onChange={(e) => setNewProdSummary(e.target.value)} placeholder="Descrição objetiva" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <select value={newProdModality} onChange={(e) => setNewProdModality(e.target.value as typeof newProdModality)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
              <option value="manual_assisted">Cotação Manual Assistida</option>
              <option value="partner_redirect">Redirecionamento Autorizado</option>
              <option value="api_automated">API Automatizada</option>
            </select>
            <button type="submit" className="w-full py-2 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]">
              Adicionar Produto
            </button>
          </form>
        </div>
      </div>

      {/* Atualização Cadastral + Comunicação com a Administração */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
        <form onSubmit={handleUpdateProfile} className="lg:col-span-5 protege-card p-6 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#0B1F3A]">Atualizar Dados Cadastrais da Parceira</h3>
          <input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Responsável comercial" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="Telefone comercial" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="Site oficial" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <button type="submit" className="px-4 py-2 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
            Salvar Dados Cadastrais
          </button>
        </form>

        <form onSubmit={handleSendAdminMessage} className="lg:col-span-7 protege-card p-6 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
            <MessageSquare className="w-4 h-4 text-[#0D9488]" /> Canal Direto com a Administração PROTEGE+
          </h3>
          <input required value={msgSubject} onChange={(e) => setMsgSubject(e.target.value)} placeholder="Assunto (ex.: Atualização de tabela comercial / credenciais API)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <textarea required rows={2} value={msgBody} onChange={(e) => setMsgBody(e.target.value)} placeholder="Escreva sua mensagem para a equipe administrativa..." className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <button type="submit" className="px-4 py-2 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]">
            Enviar Mensagem Auditada
          </button>
          {(data.adminMessages || []).length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-1.5 max-h-28 overflow-y-auto">
              {data.adminMessages.map((m) => (
                <div key={m.id} className="p-2 rounded-lg bg-slate-50 flex justify-between gap-2 text-[11px]">
                  <span><strong>{m.new_state?.subject}:</strong> {m.new_state?.message}</span>
                  <span className="text-slate-400 shrink-0">{formatDateTimeBR(m.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </form>
      </div>

      {/* Painel Financeiro Individual do Parceiro & Contratos de Adesão (Seção 7) */}
      <div className="pt-4 border-t border-slate-200 space-y-3">
        <h2 className="text-lg font-extrabold text-[#0B1F3A]">
          Meu Painel Financeiro, Contratos de Adesão & Repasses (Isolado por RLS)
        </h2>
        <ParticipantFinancialPanel
          roleTitle="Parceiro"
          onNotify={(type, text) => setToast({ type, text })}
        />
      </div>
    </div>
  );
}
