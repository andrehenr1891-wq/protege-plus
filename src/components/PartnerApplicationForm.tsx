'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, AlertTriangle, Send, Building2, Lock } from 'lucide-react';

export function PartnerApplicationForm() {
  const [name, setName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [partnerType, setPartnerType] = useState<string>('insurer');
  const [regulatoryAuthority, setRegulatoryAuthority] = useState<string>('susep');
  const [regulatoryCode, setRegulatoryCode] = useState('');
  const [address, setAddress] = useState('');
  const [website, setWebsite] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [productsOfferedNotes, setProductsOfferedNotes] = useState('');
  const [negotiatedCommissionPct, setNegotiatedCommissionPct] = useState('');
  const [hasApi, setHasApi] = useState(true);
  const [apiDocumentationUrl, setApiDocumentationUrl] = useState('');
  const [consentLgpd, setConsentLgpd] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/partners/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          legalName,
          cnpj,
          partnerType,
          regulatoryAuthority,
          regulatoryCode: regulatoryCode || null,
          address: address || null,
          website: website || null,
          contactName,
          contactEmail,
          contactPhone,
          productsOfferedNotes,
          negotiatedCommissionPct: negotiatedCommissionPct ? Number(negotiatedCommissionPct) : null,
          hasApi,
          apiDocumentationUrl: apiDocumentationUrl || null,
          consentLgpd,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Verifique os campos informados.');
        return;
      }
      setSuccessMsg(json.message);
      setName('');
      setLegalName('');
      setCnpj('');
      setRegulatoryCode('');
      setContactName('');
      setContactEmail('');
      setContactPhone('');
      setProductsOfferedNotes('');
      setNegotiatedCommissionPct('');
      setApiDocumentationUrl('');
      setConsentLgpd(false);
    } catch {
      setError('Erro de comunicação com o servidor.');
    } finally {
      setSubmitting(false);
    }
  }

  if (successMsg) {
    return (
      <div className="protege-card p-8 space-y-4" id="partner-apply-success">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="w-7 h-7 text-emerald-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-xl font-extrabold text-[#0B1F3A]">Proposta de Parceria Registrada</h2>
            <p className="text-sm text-slate-600">{successMsg}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSuccessMsg(null)}
          className="px-4 py-2 rounded-xl bg-[#0B1F3A] text-white text-xs font-semibold hover:bg-[#155EEF]"
        >
          Enviar nova solicitação
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="protege-card p-6 sm:p-8 space-y-5" id="partner-apply-form">
      <div className="space-y-1">
        <h2 className="text-lg font-extrabold text-[#0B1F3A] flex items-center gap-2">
          <Building2 className="w-5 h-5 text-[#155EEF]" /> Credenciamento de Parceiro Comercial / Fornecedor
        </h2>
        <p className="text-xs text-slate-600">
          Os dados são gravados diretamente na Central de Parcerias para validação regulatória (SUSEP/BCB), assinatura contratual e homologação técnica.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Nome comercial / marca *</label>
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Seguradora Atlas S/A" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Razão social *</label>
          <input required value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Razão social completa" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">CNPJ *</label>
          <input required value={cnpj} onChange={(e) => setCnpj(e.target.value)} placeholder="00.000.000/0001-00" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Categoria do parceiro *</label>
          <select
            value={partnerType}
            onChange={(e) => {
              const v = e.target.value;
              setPartnerType(v);
              setRegulatoryAuthority(v === 'consortium_admin' || v === 'financial_partner' ? 'bcb' : v === 'insurer' || v === 'brokerage_partner' ? 'susep' : 'none');
            }}
            className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
          >
            <option value="insurer">Seguradora</option>
            <option value="consortium_admin">Administradora de Consórcios</option>
            <option value="brokerage_partner">Corretora de Seguros</option>
            <option value="multicalculo_platform">Plataforma de Multicálculo</option>
            <option value="commercial_representative">Representante Comercial</option>
            <option value="authorized_distributor">Correspondente / Distribuidor Autorizado</option>
            <option value="financial_partner">Instituição / Parceiro Financeiro</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Órgão regulador</label>
          <select value={regulatoryAuthority} onChange={(e) => setRegulatoryAuthority(e.target.value)} className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white">
            <option value="susep">SUSEP</option>
            <option value="bcb">Banco Central (BCB)</option>
            <option value="cvm">CVM</option>
            <option value="none">Não aplicável</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Código SUSEP / Autorização BCB</label>
          <input value={regulatoryCode} onChange={(e) => setRegulatoryCode(e.target.value)} placeholder="Ex.: SUSEP-05123 ou BCB-00412" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Contato comercial responsável *</label>
          <input required value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Nome do gerente / executivo" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">E-mail corporativo *</label>
          <input required type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="parcerias@empresa.com.br" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Telefone / WhatsApp comercial *</label>
          <input required value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="(11) 99999-9999" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Site oficial</label>
          <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://www.empresa.com.br" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <label className="font-semibold text-slate-700">Endereço comercial</label>
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Logradouro, cidade e UF" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <label className="font-semibold text-slate-700">Produtos / ramos oferecidos *</label>
          <textarea required rows={3} value={productsOfferedNotes} onChange={(e) => setProductsOfferedNotes(e.target.value)} placeholder="Ex.: Seguro Auto, Residencial, Vida, Consórcio Imobiliário e Pesados..." className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Comissão média proposta (%, opcional)</label>
          <input type="number" step="0.1" min="0" max="100" value={negotiatedCommissionPct} onChange={(e) => setNegotiatedCommissionPct(e.target.value)} placeholder="Ex.: 18.0" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">URL documentação técnica / API (opcional)</label>
          <input value={apiDocumentationUrl} onChange={(e) => setApiDocumentationUrl(e.target.value)} placeholder="https://developers.empresa.com.br" className="w-full px-3 py-2.5 rounded-xl border border-slate-300" />
        </div>
      </div>

      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
        <input type="checkbox" checked={hasApi} onChange={(e) => setHasApi(e.target.checked)} className="w-4 h-4 rounded border-slate-300" />
        <span>Possuímos API oficial de cotação, multicálculo ou ambiente homologado de redirecionamento.</span>
      </label>

      <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 cursor-pointer">
        <input type="checkbox" required checked={consentLgpd} onChange={(e) => setConsentLgpd(e.target.checked)} className="mt-0.5 w-4 h-4 rounded border-slate-300" />
        <span>
          Declaro que a empresa possui autorização regulatória válida para atuar nos ramos informados e autorizo o tratamento destes dados comerciais conforme a{' '}
          <Link href="/privacidade" className="text-[#155EEF] underline font-semibold">Política de Privacidade</Link>.
        </span>
      </label>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
        <span className="text-[11px] text-slate-500 flex items-center gap-1">
          <Lock className="w-3.5 h-3.5 text-[#0D9488]" /> Fluxo auditável • Sem aprovação automática sem revisão documental
        </span>
        <button
          type="submit"
          disabled={submitting}
          id="partner-apply-submit"
          className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#155EEF] text-white text-xs font-semibold hover:bg-[#0E4BC7] disabled:opacity-50"
        >
          <Send className="w-4 h-4" />
          {submitting ? 'Enviando...' : 'Solicitar Credenciamento de Parceiro'}
        </button>
      </div>
    </form>
  );
}
