'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  ShieldCheck,
  Lock,
} from 'lucide-react';
import { QUOTING_MODALITIES, SEGMENT_LABELS } from '@/lib/format';

export interface DynamicField {
  name: string;
  label: string;
  type: 'text' | 'number' | 'select' | 'date';
  placeholder?: string;
  options?: string[];
  required?: boolean;
}

export interface CategoryOption {
  id: string;
  slug: string;
  name: string;
  segment: string;
  short_description: string;
  requires_susep_broker: boolean;
  dynamic_form_schema: DynamicField[];
}

export interface ProductOption {
  id: string;
  category_id: string;
  category_slug: string;
  name: string;
  summary: string;
  partner_name: string;
  quoting_modality: 'manual_assisted' | 'api_automated' | 'partner_redirect';
  availability_status: 'available' | 'unavailable' | 'coming_soon';
  is_demo: boolean;
}

interface QuoteResult {
  protocolNumber: string;
  quoteRequestId: string;
  leadId: string;
  deduplicated: boolean;
  categoryName: string;
  requiresSusepBroker: boolean;
  dispatch: {
    mode: 'manual_assisted' | 'api_automated' | 'partner_redirect';
    redirectUrl?: string | null;
    message: string;
    executedCount?: number;
    automatedProposalsCount?: number;
    providers?: Array<{
      partnerId: string;
      partnerName: string;
      mode: 'api_automated' | 'partner_redirect' | 'manual_assisted';
      status: string;
      proposalsCreated: number;
      latencyMs?: number;
      message: string;
    }>;
  };
}

export function QuoteWizard({
  categories,
  products,
  initialCategorySlug,
  initialSegment,
  defaultEmail,
  defaultName,
}: {
  categories: CategoryOption[];
  products: ProductOption[];
  initialCategorySlug?: string;
  initialSegment?: string;
  defaultEmail?: string;
  defaultName?: string;
}) {
  const initialCat =
    categories.find((c) => c.slug === initialCategorySlug) ||
    categories.find((c) => c.segment === initialSegment) ||
    categories[0];

  const [selectedSegment, setSelectedSegment] = useState<string>(initialCat?.segment || 'seguros');
  const [selectedCategorySlug, setSelectedCategorySlug] = useState<string>(initialCat?.slug || '');
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [formData, setFormData] = useState<Record<string, string>>({});
  const [fullName, setFullName] = useState(defaultName || '');
  const [email, setEmail] = useState(defaultEmail || '');
  const [phone, setPhone] = useState('');
  const [cpfCnpj, setCpfCnpj] = useState('');
  const [estimatedValueReais, setEstimatedValueReais] = useState('');
  const [referralCodeUsed, setReferralCodeUsed] = useState('');
  const [consentDataSharing, setConsentDataSharing] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<QuoteResult | null>(null);

  const segmentCategories = useMemo(
    () => categories.filter((c) => c.segment === selectedSegment),
    [categories, selectedSegment]
  );

  const activeCategory = useMemo(
    () => categories.find((c) => c.slug === selectedCategorySlug) || segmentCategories[0],
    [categories, selectedCategorySlug, segmentCategories]
  );

  const categoryProducts = useMemo(
    () => products.filter((p) => p.category_slug === activeCategory?.slug),
    [products, activeCategory]
  );

  function handleSegmentChange(seg: string) {
    setSelectedSegment(seg);
    const first = categories.find((c) => c.segment === seg);
    if (first) {
      setSelectedCategorySlug(first.slug);
      setSelectedProductId('');
      setFormData({});
    }
  }

  function handleCategoryChange(slug: string) {
    setSelectedCategorySlug(slug);
    setSelectedProductId('');
    setFormData({});
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeCategory) return;
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch('/api/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          categorySlug: activeCategory.slug,
          productId: selectedProductId || null,
          fullName,
          email,
          phone,
          cpfCnpj,
          estimatedValueReais: Number(estimatedValueReais || formData.valor_credito || formData.valor_reconstrucao || formData.valor_bem || 0),
          formData,
          referralCodeUsed: referralCodeUsed || null,
          consentDataSharing,
          isDemo: false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Verifique os campos obrigatórios e tente novamente.');
        return;
      }
      setResult(data);
    } catch {
      setError('Falha de comunicação com o servidor ao registrar cotação.');
    } finally {
      setSubmitting(false);
    }
  }

  if (result) {
    return (
      <div className="protege-card p-6 sm:p-8 space-y-6" id="quote-success-panel">
        <div className="flex items-start gap-3">
          <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Solicitação de Cotação Registrada
            </p>
            <h2 className="text-2xl font-extrabold text-[#0B1F3A] mt-0.5">
              Protocolo {result.protocolNumber}
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              Categoria: <strong>{result.categoryName}</strong> • Modalidade:{' '}
              <strong>{QUOTING_MODALITIES[result.dispatch.mode].label}</strong>
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm text-slate-700 space-y-2">
          <p>{result.dispatch.message}</p>
          {result.requiresSusepBroker && (
            <p className="text-xs text-[#0B1F3A] font-medium flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#0D9488]" />
              Direcionado automaticamente para corretor com habilitação SUSEP verificada.
            </p>
          )}
          {result.deduplicated && (
            <p className="text-xs text-amber-800">
              Detectamos uma oportunidade ativa recente para este e-mail/categoria e vinculamos a solicitação ao mesmo atendimento (prevenção de duplicidade).
            </p>
          )}
          {result.dispatch.providers && result.dispatch.providers.length > 0 && (
            <div className="pt-2 border-t border-slate-200 space-y-1.5">
              <p className="text-xs font-bold text-[#0B1F3A]">
                Roteamento Multi-Provedor ({result.dispatch.providers.length} fornecedor(es) consultado(s)):
              </p>
              {result.dispatch.providers.map((pr, idx) => (
                <div key={`${pr.partnerId}-${idx}`} className="text-xs flex flex-wrap justify-between gap-2 bg-white px-3 py-2 rounded-lg border border-slate-200">
                  <span>
                    <strong>{pr.partnerName}</strong> ({QUOTING_MODALITIES[pr.mode]?.short || pr.mode}): {pr.message}
                  </span>
                  {pr.latencyMs ? <span className="text-slate-400 tabular-nums">{pr.latencyMs}ms</span> : null}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-3">
          {result.dispatch.redirectUrl && (
            <a
              href={result.dispatch.redirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#0D9488] text-white text-sm font-semibold hover:bg-teal-700"
            >
              Prosseguir no Ambiente Oficial do Parceiro
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
          <Link
            href="/comparador"
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#155EEF] text-white text-sm font-semibold hover:bg-[#0E4BC7]"
          >
            Ir para o Comparador de Propostas
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            href="/cliente"
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-slate-300 text-[#0B1F3A] text-sm font-semibold hover:bg-slate-50"
          >
            Acompanhar no Meu Painel
          </Link>
          <button
            type="button"
            onClick={() => setResult(null)}
            className="px-4 py-3 text-sm font-medium text-slate-600 hover:text-[#0B1F3A]"
          >
            Fazer outra cotação
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="protege-card p-6 sm:p-8 space-y-8" id="quote-wizard-form">
      {/* Passo 1: Segmento e Categoria */}
      <div className="space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="text-lg font-bold text-[#0B1F3A]">1. Selecione o segmento e o produto</h2>
          <span className="text-xs text-slate-500">Formulário adaptado automaticamente por categoria</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {(['seguros', 'consorcios', 'solucoes_financeiras'] as const).map((seg) => (
            <button
              key={seg}
              type="button"
              onClick={() => handleSegmentChange(seg)}
              className={`px-4 py-3 rounded-xl border text-sm font-semibold transition-all text-left ${
                selectedSegment === seg
                  ? 'bg-[#0B1F3A] text-white border-[#0B1F3A] shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
              }`}
            >
              {SEGMENT_LABELS[seg]}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {segmentCategories.map((cat) => (
            <button
              key={cat.slug}
              type="button"
              onClick={() => handleCategoryChange(cat.slug)}
              className={`px-3 py-2.5 rounded-xl border text-xs font-semibold text-left transition-colors ${
                activeCategory?.slug === cat.slug
                  ? 'bg-[#155EEF]/10 border-[#155EEF] text-[#155EEF]'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        {activeCategory && (
          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5">
            <strong>{activeCategory.name}:</strong> {activeCategory.short_description}
          </p>
        )}
      </div>

      {/* Parceiros / Produtos disponíveis na categoria */}
      {categoryProducts.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-bold text-[#0B1F3A]">
            Parceiros disponíveis nesta categoria (opcional — deixe em aberto para cotar com todos os elegíveis)
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label
              className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer ${
                selectedProductId === '' ? 'border-[#155EEF] bg-blue-50/40' : 'border-slate-200 bg-white'
              }`}
            >
              <input
                type="radio"
                name="productId"
                checked={selectedProductId === ''}
                onChange={() => setSelectedProductId('')}
                className="mt-1"
              />
              <div className="text-xs">
                <p className="font-bold text-[#0B1F3A]">Cotação Multi-Parceiro (Recomendado)</p>
                <p className="text-slate-600">
                  Encaminha sua solicitação para comparação entre parceiros elegíveis autorizados.
                </p>
              </div>
            </label>

            {categoryProducts.map((pr) => {
              const unavailable = pr.availability_status !== 'available';
              return (
                <label
                  key={pr.id}
                  className={`flex items-start gap-3 p-3.5 rounded-xl border ${
                    unavailable
                      ? 'border-slate-200 bg-slate-100/70 opacity-70 cursor-not-allowed'
                      : selectedProductId === pr.id
                      ? 'border-[#155EEF] bg-blue-50/40 cursor-pointer'
                      : 'border-slate-200 bg-white cursor-pointer'
                  }`}
                >
                  <input
                    type="radio"
                    name="productId"
                    disabled={unavailable}
                    checked={selectedProductId === pr.id}
                    onChange={() => setSelectedProductId(pr.id)}
                    className="mt-1"
                  />
                  <div className="text-xs space-y-1">
                    <div className="flex items-center flex-wrap gap-1.5">
                      <span className="font-bold text-[#0B1F3A]">{pr.name}</span>
                      {pr.is_demo && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                          DEMO
                        </span>
                      )}
                      {unavailable && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                          Indisponível
                        </span>
                      )}
                    </div>
                    <p className="text-slate-600">
                      {pr.partner_name} • {QUOTING_MODALITIES[pr.quoting_modality].short}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Passo 2: Campos Dinâmicos da Categoria */}
      {activeCategory && activeCategory.dynamic_form_schema.length > 0 && (
        <div className="space-y-4">
          <h2 className="text-lg font-bold text-[#0B1F3A]">
            2. Detalhes técnicos — {activeCategory.name}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {activeCategory.dynamic_form_schema.map((field) => (
              <div key={field.name} className="space-y-1.5">
                <label htmlFor={`dyn-${field.name}`} className="block text-xs font-semibold text-slate-700">
                  {field.label} {field.required && <span className="text-rose-600">*</span>}
                </label>
                {field.type === 'select' && field.options ? (
                  <select
                    id={`dyn-${field.name}`}
                    required={field.required}
                    value={formData[field.name] || ''}
                    onChange={(e) => setFormData((prev) => ({ ...prev, [field.name]: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF]"
                  >
                    <option value="">Selecione...</option>
                    {field.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={`dyn-${field.name}`}
                    type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
                    required={field.required}
                    placeholder={field.placeholder || ''}
                    value={formData[field.name] || ''}
                    onChange={(e) => setFormData((prev) => ({ ...prev, [field.name]: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF]"
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Passo 3: Dados do Proponente & LGPD */}
      <div className="space-y-4">
        <h2 className="text-lg font-bold text-[#0B1F3A]">3. Identificação do proponente</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="quote-fullName" className="block text-xs font-semibold text-slate-700">
              Nome completo ou Razão Social <span className="text-rose-600">*</span>
            </label>
            <input
              id="quote-fullName"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ex.: Mariana Ferreira"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF]"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="quote-email" className="block text-xs font-semibold text-slate-700">
              E-mail <span className="text-rose-600">*</span>
            </label>
            <input
              id="quote-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="voce@exemplo.com.br"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF]"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="quote-phone" className="block text-xs font-semibold text-slate-700">
              Telefone / WhatsApp <span className="text-rose-600">*</span>
            </label>
            <input
              id="quote-phone"
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="(11) 99999-9999"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF]"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="quote-cpfCnpj" className="block text-xs font-semibold text-slate-700">
              CPF ou CNPJ
            </label>
            <input
              id="quote-cpfCnpj"
              type="text"
              value={cpfCnpj}
              onChange={(e) => setCpfCnpj(e.target.value)}
              placeholder="000.000.000-00"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF]"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="quote-estVal" className="block text-xs font-semibold text-slate-700">
              Valor estimado do bem / crédito (R$, opcional)
            </label>
            <input
              id="quote-estVal"
              type="number"
              min="0"
              value={estimatedValueReais}
              onChange={(e) => setEstimatedValueReais(e.target.value)}
              placeholder="Ex.: 95000"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF]"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="quote-ref" className="block text-xs font-semibold text-slate-700">
              Código de indicação (opcional)
            </label>
            <input
              id="quote-ref"
              type="text"
              value={referralCodeUsed}
              onChange={(e) => setReferralCodeUsed(e.target.value)}
              placeholder="Ex.: MARINA-PROT26"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF]"
            />
          </div>
        </div>

        <label className="flex items-start gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer text-xs text-slate-700">
          <input
            id="quote-consent"
            type="checkbox"
            required
            checked={consentDataSharing}
            onChange={(e) => setConsentDataSharing(e.target.checked)}
            className="mt-0.5 w-4 h-4 rounded border-slate-300"
          />
          <span>
            Autorizo o tratamento e compartilhamento destes dados com parceiros autorizados (seguradoras, administradoras de consórcios e corretores habilitados) estritamente para elaboração de propostas comerciais, nos termos da{' '}
            <Link href="/privacidade" className="text-[#155EEF] underline font-semibold">
              Política de Privacidade (LGPD)
            </Link>{' '}
            e dos{' '}
            <Link href="/termos" className="text-[#155EEF] underline font-semibold">
              Termos de Uso
            </Link>
            .
          </span>
        </label>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-200">
        <span className="text-xs text-slate-500 flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-[#0D9488]" />
          Registro auditável • Propostas reais sem preços inventados
        </span>
        <button
          type="submit"
          id="quote-submit-btn"
          disabled={submitting}
          className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#155EEF] text-white font-semibold text-sm hover:bg-[#0E4BC7] disabled:opacity-50 transition-colors shadow-sm"
        >
          {submitting ? 'Registrando solicitação...' : 'Solicitar Propostas Reais'}
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </form>
  );
}
