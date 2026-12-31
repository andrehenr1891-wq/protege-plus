'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Filter,
  Scale,
  Calendar,
  Info,
  Check,
} from 'lucide-react';
import { formatBRL, formatDateBR } from '@/lib/format';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

interface ProposalItem {
  id: string;
  proposal_code: string;
  proposal_type: string;
  title: string;
  total_price_cents: string;
  monthly_installment_cents: string;
  payment_options: string[];
  coverages: string[];
  deductible_cents: string | null;
  deductible_notes: string | null;
  indemnity_limits: Record<string, string>;
  assistances: string[];
  relevant_exclusions: string[];
  special_conditions: string | null;
  valid_until: string;
  status: string;
  is_demo: boolean;
  protocol_number: string;
  category_name: string;
  segment: string;
  product_name: string;
  partner_name: string;
  insurer_name: string | null;
  susep_registration_code: string | null;
  broker_name: string | null;
  broker_susep_code: string | null;
  origin_type?: string | null;
  waiting_periods?: string[];
  contracting_url?: string | null;
  updated_from_provider_at?: string | null;
  analysis_status?: string | null;
}

export function InsuranceComparator({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [proposals, setProposals] = useState<ProposalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [dbNotConfigured, setDbNotConfigured] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [maxPrice, setMaxPrice] = useState('');
  const [maxDeductible, setMaxDeductible] = useState('');
  const [keyword, setKeyword] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  async function loadProposals() {
    setLoading(true);
    setDbNotConfigured(false);
    setLoadError(null);
    try {
      const res = await fetch('/api/proposals?segment=seguros');
      const data = await res.json();
      if (!res.ok) {
        if (data?.code === 'DATABASE_NOT_CONFIGURED') {
          setDbNotConfigured(true);
        } else {
          setLoadError(data?.error || 'Não foi possível carregar as propostas agora.');
        }
        setProposals([]);
        return;
      }
      const list: ProposalItem[] = data.proposals || [];
      setProposals(list);
      setSelectedIds(list.slice(0, 3).map((p) => p.id));
    } catch {
      setLoadError('Erro de conexão ao buscar propostas válidas.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/proposals');
        const data = await res.json();
        if (!active) return;
        if (!res.ok) {
          if (data?.code === 'DATABASE_NOT_CONFIGURED') {
            setDbNotConfigured(true);
          } else {
            setLoadError(data?.error || 'Não foi possível carregar as propostas agora.');
          }
          setProposals([]);
          return;
        }
        const list: ProposalItem[] = data.proposals || [];
        setProposals(list);
        setSelectedIds(list.slice(0, 3).map((p) => p.id));
      } catch {
        if (active) setLoadError('Erro de conexão ao buscar propostas válidas.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    return proposals.filter((p) => {
      const totalReais = Number(p.total_price_cents) / 100;
      const dedReais = p.deductible_cents ? Number(p.deductible_cents) / 100 : 0;
      if (maxPrice && totalReais > Number(maxPrice)) return false;
      if (maxDeductible && p.deductible_cents && dedReais > Number(maxDeductible)) return false;
      if (keyword.trim()) {
        const q = keyword.toLowerCase();
        const hay = [
          p.title,
          p.insurer_name,
          p.partner_name,
          ...(p.coverages || []),
          ...(p.assistances || []),
          p.special_conditions || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [proposals, maxPrice, maxDeductible, keyword]);

  const minPriceCents = useMemo(
    () => (filtered.length ? Math.min(...filtered.map((p) => Number(p.total_price_cents))) : null),
    [filtered]
  );
  const minDeductibleCents = useMemo(() => {
    const withDed = filtered.filter((p) => p.deductible_cents !== null);
    return withDed.length ? Math.min(...withDed.map((p) => Number(p.deductible_cents))) : null;
  }, [filtered]);

  const compared = useMemo(
    () => filtered.filter((p) => selectedIds.includes(p.id)),
    [filtered, selectedIds]
  );

  function toggleCompare(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 3 ? [...prev, id] : prev
    );
  }

  async function handleAccept(proposalId: string) {
    setFeedback(null);
    setAcceptingId(proposalId);
    try {
      const res = await fetch(`/api/proposals/${proposalId}/accept`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Não foi possível concluir a contratação.' });
        return;
      }
      setFeedback({
        type: 'ok',
        text:
          data.partnerConfirmationStatus === 'confirmed_by_partner'
            ? `Contratação confirmada! Contrato ${data.contractNumber} ativo no Meu Painel de Proteção.`
            : `Solicitação de contratação ${data.contractNumber} registrada! A efetivação definitiva será concluída após confirmação verificável do parceiro.`,
      });
      await loadProposals();
    } catch {
      setFeedback({ type: 'err', text: 'Erro de conexão ao registrar contratação.' });
    } finally {
      setAcceptingId(null);
    }
  }

  return (
    <div className="space-y-8">
      {/* Aviso metodológico transparente — Seção 5 */}
      <div className="rounded-2xl bg-[#0B1F3A] text-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <Scale className="w-5 h-5 text-[#14B8A6] shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm space-y-0.5">
            <p className="font-bold">Comparação Neutra e Transparente — Sem &ldquo;Melhor Opção&rdquo; Automática</p>
            <p className="text-slate-300">
              A PROTEGE+ nunca rotula automaticamente o menor preço como a melhor escolha. Avalie sempre o equilíbrio entre prêmio anual, valor da franquia, limites de terceiros, assistências e exclusões relevantes.
            </p>
          </div>
        </div>
        <Link
          href="/cotacao?segment=seguros"
          className="shrink-0 px-4 py-2.5 rounded-xl bg-[#155EEF] text-white text-xs font-semibold hover:bg-[#0E4BC7] text-center"
        >
          Solicitar Nova Cotação
        </Link>
      </div>

      {/* Filtros */}
      <div className="protege-card p-5 grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
        <div className="space-y-1">
          <label htmlFor="comp-max-price" className="text-xs font-semibold text-slate-700 flex items-center gap-1">
            <Filter className="w-3.5 h-3.5 text-[#155EEF]" /> Prêmio máximo (R$)
          </label>
          <input
            id="comp-max-price"
            type="number"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            placeholder="Ex.: 3600"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="comp-max-ded" className="text-xs font-semibold text-slate-700">
            Franquia máxima (R$)
          </label>
          <input
            id="comp-max-ded"
            type="number"
            value={maxDeductible}
            onChange={(e) => setMaxDeductible(e.target.value)}
            placeholder="Ex.: 4000"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <label htmlFor="comp-keyword" className="text-xs font-semibold text-slate-700">
            Filtrar por cobertura, assistência ou condição (ex.: guincho ilimitado, carro reserva, vidros)
          </label>
          <input
            id="comp-keyword"
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="Buscar cobertura ou assistência..."
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-sm flex items-start gap-2.5 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" />
          ) : (
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {loading ? (
        <div className="protege-card p-10 text-center text-sm text-slate-500">
          Carregando propostas válidas de parceiros...
        </div>
      ) : dbNotConfigured ? (
        <DatabaseSetupNotice
          title="Comparador de Seguros aguardando vinculação do banco PostgreSQL"
          description="Como a PROTEGE+ compara exclusivamente propostas válidas registradas no PostgreSQL por seguradoras e corretores habilitados na SUSEP, conecte o banco Neon Postgres ou Supabase em Vercel Dashboard → Storage e clique em Redeploy para ativar o comparador completo."
        />
      ) : loadError ? (
        <div className="protege-card p-8 text-center space-y-3">
          <p className="text-base font-bold text-rose-800">{loadError}</p>
          <button
            type="button"
            onClick={loadProposals}
            className="px-4 py-2 rounded-xl bg-[#155EEF] text-white text-xs font-semibold hover:bg-[#0E4BC7]"
          >
            Tentar novamente
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="protege-card p-10 text-center space-y-3">
          <p className="text-base font-bold text-[#0B1F3A]">Nenhuma proposta encontrada com esses filtros.</p>
          <p className="text-sm text-slate-600">
            Ajuste os critérios acima ou solicite uma nova cotação para receber propostas reais de seguradoras parceiras.
          </p>
        </div>
      ) : (
        <>
          {/* Cards lado a lado */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {filtered.map((p) => {
              const isCheapest = minPriceCents !== null && Number(p.total_price_cents) === minPriceCents;
              const isLowestDed =
                minDeductibleCents !== null &&
                p.deductible_cents !== null &&
                Number(p.deductible_cents) === minDeductibleCents;
              const totalWithDed = Number(p.total_price_cents) + Number(p.deductible_cents || 0);
              const isSelected = selectedIds.includes(p.id);

              return (
                <article
                  key={p.id}
                  className={`protege-card p-6 flex flex-col justify-between gap-5 ${
                    isSelected ? 'ring-2 ring-[#155EEF]/30' : ''
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-[#0D9488]">
                          {p.insurer_name || p.partner_name}
                        </p>
                        <h2 className="text-base font-extrabold text-[#0B1F3A] mt-0.5 leading-snug">
                          {p.title}
                        </h2>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Cód. {p.proposal_code} • {p.susep_registration_code || 'SUSEP'}
                        </p>
                      </div>
                      {p.is_demo && (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold shrink-0">
                          DEMO
                        </span>
                      )}
                    </div>

                    {/* Selos estritamente objetivos (nunca "Melhor Opção") */}
                    <div className="flex flex-wrap gap-1.5">
                      {isCheapest && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          Menor prêmio anual
                        </span>
                      )}
                      {isLowestDed && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800">
                          Menor franquia em sinistro parcial
                        </span>
                      )}
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-[#155EEF]">
                        Válida até {formatDateBR(p.valid_until)}
                      </span>
                    </div>

                    {/* Preço & Franquia */}
                    <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                      <div>
                        <p className="text-[11px] text-slate-500">Prêmio Total</p>
                        <p className="text-xl font-extrabold text-[#0B1F3A] tabular-nums">
                          {formatBRL(p.total_price_cents)}
                        </p>
                        <p className="text-[11px] text-slate-600 tabular-nums">
                          ou 10x {formatBRL(p.monthly_installment_cents)}
                        </p>
                      </div>
                      <div className="border-l border-slate-200 pl-3">
                        <p className="text-[11px] text-slate-500">Franquia</p>
                        <p className="text-lg font-bold text-[#0B1F3A] tabular-nums">
                          {p.deductible_cents !== null ? formatBRL(p.deductible_cents) : 'N/A'}
                        </p>
                        <p className="text-[10px] text-slate-500 tabular-nums">
                          Prêmio+Franquia: {formatBRL(totalWithDed)}
                        </p>
                      </div>
                    </div>

                    {/* Pagamento */}
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-[#0B1F3A]">Formas de pagamento</p>
                      <ul className="text-xs text-slate-600 space-y-0.5">
                        {(p.payment_options || []).map((opt, idx) => (
                          <li key={idx}>• {opt}</li>
                        ))}
                      </ul>
                    </div>

                    {/* Coberturas */}
                    <div className="space-y-1.5">
                      <p className="text-xs font-bold text-[#0B1F3A]">Coberturas incluídas</p>
                      <ul className="space-y-1">
                        {(p.coverages || []).map((c, idx) => (
                          <li key={idx} className="text-xs text-slate-700 flex items-start gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" />
                            <span>{c}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Limites de Indenização */}
                    {p.indemnity_limits && Object.keys(p.indemnity_limits).length > 0 && (
                      <div className="space-y-1">
                        <p className="text-xs font-bold text-[#0B1F3A]">Limites de indenização (LMI)</p>
                        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                          {Object.entries(p.indemnity_limits).map(([k, v]) => (
                            <div key={k} className="bg-slate-50 rounded-lg px-2 py-1 border border-slate-100">
                              <span className="text-slate-500 block capitalize">{k.replace(/_/g, ' ')}</span>
                              <span className="font-semibold text-[#0B1F3A]">{v}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Assistências */}
                    {(p.assistances || []).length > 0 && (
                      <div className="space-y-1">
                        <p className="text-xs font-bold text-[#0B1F3A]">Assistências 24h</p>
                        <ul className="text-xs text-slate-600 space-y-0.5">
                          {p.assistances.map((a, idx) => (
                            <li key={idx}>• {a}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Exclusões relevantes (obrigatório Lei 15.040/2024 & Seção 5) */}
                    <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3 space-y-1">
                      <p className="text-xs font-bold text-amber-900 flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" /> Exclusões relevantes
                      </p>
                      <ul className="text-[11px] text-amber-900/90 space-y-0.5">
                        {(p.relevant_exclusions || []).map((exc, idx) => (
                          <li key={idx}>• {exc}</li>
                        ))}
                      </ul>
                    </div>

                    {p.waiting_periods && p.waiting_periods.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-xs font-bold text-[#0B1F3A]">Carências aplicáveis</p>
                        <ul className="text-[11px] text-slate-600 space-y-0.5">
                          {p.waiting_periods.map((w, idx) => (
                            <li key={idx}>• {w}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {p.special_conditions && (
                      <p className="text-[11px] text-slate-600 bg-slate-50 rounded-lg p-2.5 border border-slate-200">
                        <strong>Condições especiais:</strong> {p.special_conditions}
                      </p>
                    )}

                    <p className="text-[11px] text-slate-500">
                      Origem: <strong>{p.origin_type === 'api_automated' ? 'API Oficial do Parceiro' : p.origin_type === 'partner_portal' ? 'Portal do Parceiro' : 'Atendimento Comercial Assistido'}</strong>
                      {p.updated_from_provider_at ? ` • Atualizada em ${formatDateBR(p.updated_from_provider_at)}` : ''}
                    </p>

                    {p.broker_name && (
                      <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-[#0D9488]" />
                        Corretor responsável: <strong>{p.broker_name}</strong> ({p.broker_susep_code})
                      </p>
                    )}

                    {p.contracting_url && (
                      <a
                        href={p.contracting_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block text-[11px] font-bold text-[#155EEF] hover:underline"
                      >
                        Ver procedimento/ambiente oficial de contratação do parceiro →
                      </a>
                    )}
                  </div>

                  <div className="pt-3 border-t border-slate-200 space-y-2">
                    <button
                      type="button"
                      onClick={() => toggleCompare(p.id)}
                      className={`w-full py-2 rounded-xl text-xs font-semibold border transition-colors inline-flex items-center justify-center gap-1.5 ${
                        isSelected
                          ? 'bg-blue-50 border-[#155EEF] text-[#155EEF]'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5" />}
                      {isSelected ? 'Selecionada na tabela comparativa' : 'Comparar na tabela lado a lado'}
                    </button>

                    {p.status === 'accepted' ? (
                      <div className="w-full py-2.5 rounded-xl bg-emerald-100 text-emerald-900 text-xs font-bold text-center">
                        Proposta já contratada
                      </div>
                    ) : isAuthenticated ? (
                      <button
                        type="button"
                        onClick={() => handleAccept(p.id)}
                        disabled={acceptingId === p.id}
                        className="w-full py-2.5 rounded-xl bg-[#0B1F3A] text-white text-xs font-semibold hover:bg-[#155EEF] disabled:opacity-50 transition-colors"
                      >
                        {acceptingId === p.id ? 'Registrando contratação...' : 'Escolher e Registrar Contratação'}
                      </button>
                    ) : (
                      <Link
                        href="/entrar?next=/comparador"
                        className="block w-full py-2.5 rounded-xl bg-[#155EEF] text-white text-xs font-semibold hover:bg-[#0E4BC7] text-center"
                      >
                        Entrar para Contratar / Falar com Corretor
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {/* Explicação das Diferenças Lado a Lado */}
          {compared.length >= 2 && (
            <section className="protege-card p-6 space-y-4">
              <div className="flex items-start gap-2.5">
                <Info className="w-5 h-5 text-[#155EEF] shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-lg font-extrabold text-[#0B1F3A]">
                    Explicação objetiva das diferenças entre as propostas selecionadas
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Compare o impacto financeiro em cenário sem sinistro (apenas prêmio) vs. cenário com sinistro parcial (prêmio + franquia) e limites de terceiros.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50">
                      <th className="py-3 px-3 font-bold text-[#0B1F3A]">Critério Técnico</th>
                      {compared.map((p) => (
                        <th key={p.id} className="py-3 px-3 font-bold text-[#0B1F3A]">
                          {p.title}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    <tr>
                      <td className="py-2.5 px-3 font-semibold text-slate-700">Seguradora</td>
                      {compared.map((p) => (
                        <td key={p.id} className="py-2.5 px-3">{p.insurer_name || p.partner_name}</td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-semibold text-slate-700">Prêmio Anual</td>
                      {compared.map((p) => (
                        <td key={p.id} className="py-2.5 px-3 font-bold tabular-nums">{formatBRL(p.total_price_cents)}</td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-semibold text-slate-700">Franquia (Sinistro Parcial)</td>
                      {compared.map((p) => (
                        <td key={p.id} className="py-2.5 px-3 tabular-nums">
                          {p.deductible_cents !== null ? formatBRL(p.deductible_cents) : 'N/A'}
                        </td>
                      ))}
                    </tr>
                    <tr className="bg-blue-50/40">
                      <td className="py-2.5 px-3 font-semibold text-[#0B1F3A]">Custo Total se houver 1 Sinistro Parcial (Prêmio + Franquia)</td>
                      {compared.map((p) => (
                        <td key={p.id} className="py-2.5 px-3 font-extrabold text-[#155EEF] tabular-nums">
                          {formatBRL(Number(p.total_price_cents) + Number(p.deductible_cents || 0))}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-semibold text-slate-700">Danos Materiais a Terceiros</td>
                      {compared.map((p) => (
                        <td key={p.id} className="py-2.5 px-3">{p.indemnity_limits?.danos_materiais || 'Consulte proposta'}</td>
                      ))}
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-semibold text-slate-700">Validade</td>
                      {compared.map((p) => (
                        <td key={p.id} className="py-2.5 px-3 inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          {formatDateBR(p.valid_until)}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
