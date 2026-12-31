'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Calculator,
  AlertTriangle,
  BookOpen,
  ArrowRight,
  Building2,
  CheckCircle2,
} from 'lucide-react';
import { formatBRL, formatPercentBR } from '@/lib/format';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

interface SimComparison {
  administratorId: string;
  partnerId: string;
  administratorName: string;
  bcbAuthorizationCode: string;
  adjustmentIndex: string;
  adminFeePct: number;
  reserveFundPct: number;
  insuranceMonthlyPct: number;
  termMonthsApplied: number;
  bidRulesSummary: string;
  supportsRequestedSegment: boolean;
  isDemo: boolean;
  simulation: {
    classification: string;
    creditValueCents: number;
    termMonths: number;
    commonFundMonthlyCents: number;
    adminFeeTotalCents: number;
    adminFeeMonthlyCents: number;
    reserveFundTotalCents: number;
    reserveFundMonthlyCents: number;
    insuranceMonthlyCents: number;
    insuranceTotalCents: number;
    monthlyInstallmentCents: number;
    totalPayableCents: number;
    effectiveCostOverCreditPct: number;
    bidAmountCents: number;
    embeddedBidAmountCents: number;
    netCreditAfterEmbeddedBidCents: number;
    disclaimer: string;
  };
}

const SEGMENTS = [
  { key: 'imoveis', label: 'Imóveis', defaultCredit: 350000, defaultTerm: 180, catSlug: 'consorcio-imoveis' },
  { key: 'automoveis', label: 'Automóveis', defaultCredit: 95000, defaultTerm: 72, catSlug: 'consorcio-automoveis' },
  { key: 'motocicletas', label: 'Motocicletas', defaultCredit: 30000, defaultTerm: 48, catSlug: 'consorcio-motocicletas' },
  { key: 'caminhoes', label: 'Caminhões', defaultCredit: 450000, defaultTerm: 100, catSlug: 'consorcio-caminhoes' },
  { key: 'maquinas', label: 'Máquinas', defaultCredit: 250000, defaultTerm: 80, catSlug: 'consorcio-maquinas' },
  { key: 'servicos', label: 'Serviços', defaultCredit: 35000, defaultTerm: 36, catSlug: 'consorcio-servicos' },
] as const;

export function ConsortiumSimulator() {
  const [segment, setSegment] = useState<(typeof SEGMENTS)[number]['key']>('imoveis');
  const [creditValueReais, setCreditValueReais] = useState(350000);
  const [termMonths, setTermMonths] = useState(180);
  const [includeInsurance, setIncludeInsurance] = useState(true);
  const [bidPercent, setBidPercent] = useState(20);
  const [embeddedBidPercent, setEmbeddedBidPercent] = useState(0);
  const [loading, setLoading] = useState(false);
  const [comparisons, setComparisons] = useState<SimComparison[]>([]);
  const [legalNotice, setLegalNotice] = useState('');
  const [databaseConnected, setDatabaseConnected] = useState(true);
  const [simError, setSimError] = useState<string | null>(null);

  async function runSimulation(overrides?: { seg?: string; credit?: number; term?: number }) {
    setLoading(true);
    setSimError(null);
    try {
      const res = await fetch('/api/consortium/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          segment: overrides?.seg ?? segment,
          creditValueReais: overrides?.credit ?? creditValueReais,
          termMonths: overrides?.term ?? termMonths,
          includeInsurance,
          bidPercent,
          embeddedBidPercent,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setComparisons(data.comparisons || []);
        setLegalNotice(data.legalNotice || '');
        setDatabaseConnected(data.databaseConnected !== false);
      } else {
        setSimError(data?.error || 'Não foi possível calcular a simulação.');
      }
    } catch {
      setSimError('Erro de conexão ao recalcular simulação.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/consortium/simulate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            segment,
            creditValueReais,
            termMonths,
            includeInsurance,
            bidPercent,
            embeddedBidPercent,
          }),
        });
        const data = await res.json();
        if (!active) return;
        if (res.ok) {
          setComparisons(data.comparisons || []);
          setLegalNotice(data.legalNotice || '');
          setDatabaseConnected(data.databaseConnected !== false);
        } else {
          setSimError(data?.error || 'Não foi possível calcular a simulação.');
        }
      } catch {
        if (active) setSimError('Erro de conexão ao recalcular simulação.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectSegment(seg: (typeof SEGMENTS)[number]) {
    setSegment(seg.key);
    setCreditValueReais(seg.defaultCredit);
    setTermMonths(seg.defaultTerm);
    runSimulation({ seg: seg.key, credit: seg.defaultCredit, term: seg.defaultTerm });
  }

  const activeSegObj = SEGMENTS.find((s) => s.key === segment) || SEGMENTS[0];

  return (
    <div className="space-y-8">
      {!databaseConnected && (
        <DatabaseSetupNotice
          compact
          title="Modo de Simulação Matemática Educacional (PostgreSQL ainda não vinculado)"
          description="Você já pode calcular parcelas, fundo comum, taxa de administração, fundo de reserva e projeção de lances abaixo. Para comparar administradoras cadastradas no Banco Central e solicitar propostas oficiais com grupo e cota, conecte Neon Postgres ou Supabase em Vercel Dashboard → Storage e clique em Redeploy."
        />
      )}
      {simError && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{simError}</span>
        </div>
      )}
      {/* Formulário do Simulador */}
      <div className="protege-card p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calculator className="w-5 h-5 text-[#0D9488]" />
            <h2 className="text-lg font-bold text-[#0B1F3A]">Configure os parâmetros da simulação</h2>
          </div>
          <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-amber-100 text-amber-900">
            ESTIMATIVA EDUCATIVA (NÃO É PROPOSTA OFICIAL)
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {SEGMENTS.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => selectSegment(s)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                segment === s.key
                  ? 'bg-[#0B1F3A] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="sim-credit" className="text-xs font-semibold text-slate-700 flex justify-between">
              <span>Crédito desejado</span>
              <span className="font-bold text-[#0B1F3A] tabular-nums">{formatBRL(creditValueReais * 100)}</span>
            </label>
            <input
              id="sim-credit"
              type="number"
              min={10000}
              max={5000000}
              step={5000}
              value={creditValueReais}
              onChange={(e) => setCreditValueReais(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm tabular-nums"
            />
            <input
              type="range"
              min={15000}
              max={1500000}
              step={5000}
              value={Math.min(1500000, creditValueReais)}
              onChange={(e) => setCreditValueReais(Number(e.target.value))}
              className="w-full accent-[#0D9488]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sim-term" className="text-xs font-semibold text-slate-700 flex justify-between">
              <span>Prazo (meses)</span>
              <span className="font-bold text-[#0B1F3A] tabular-nums">{termMonths}x</span>
            </label>
            <input
              id="sim-term"
              type="number"
              min={12}
              max={240}
              value={termMonths}
              onChange={(e) => setTermMonths(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm tabular-nums"
            />
            <input
              type="range"
              min={24}
              max={200}
              step={6}
              value={Math.min(200, termMonths)}
              onChange={(e) => setTermMonths(Number(e.target.value))}
              className="w-full accent-[#155EEF]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sim-bid" className="text-xs font-semibold text-slate-700 flex justify-between">
              <span>Simulação de Lance Livre (%)</span>
              <span className="font-bold text-[#0B1F3A] tabular-nums">{bidPercent}%</span>
            </label>
            <input
              id="sim-bid"
              type="number"
              min={0}
              max={80}
              value={bidPercent}
              onChange={(e) => setBidPercent(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm tabular-nums"
            />
            <p className="text-[11px] text-slate-500">Pago somente se contemplado.</p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sim-embedded" className="text-xs font-semibold text-slate-700 flex justify-between">
              <span>Lance Embutido (%)</span>
              <span className="font-bold text-[#0B1F3A] tabular-nums">{embeddedBidPercent}%</span>
            </label>
            <input
              id="sim-embedded"
              type="number"
              min={0}
              max={30}
              value={embeddedBidPercent}
              onChange={(e) => setEmbeddedBidPercent(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm tabular-nums"
            />
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={includeInsurance}
                onChange={(e) => setIncludeInsurance(e.target.checked)}
              />
              Incluir seguro prestamista estimado
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
          <p className="text-xs text-slate-500">
            Custos 100% discriminados: fundo comum + taxa de administração + fundo de reserva + seguro.
          </p>
          <button
            type="button"
            id="sim-run-btn"
            onClick={() => runSimulation()}
            disabled={loading}
            className="px-6 py-2.5 rounded-xl bg-[#0D9488] text-white text-sm font-semibold hover:bg-teal-700 disabled:opacity-50"
          >
            {loading ? 'Recalculando...' : 'Atualizar Comparação entre Administradoras'}
          </button>
        </div>
      </div>

      {/* Comparador entre Administradoras */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {comparisons.map((item) => {
          const s = item.simulation;
          return (
            <div key={item.administratorId} className="protege-card p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D9488]">
                    <Building2 className="w-3.5 h-3.5" /> {item.bcbAuthorizationCode}
                  </span>
                  <h3 className="text-lg font-extrabold text-[#0B1F3A] mt-0.5">
                    {item.administratorName}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Índice de reajuste: <strong>{item.adjustmentIndex}</strong> • Prazo aplicado: <strong>{item.termMonthsApplied} meses</strong>
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                    ESTIMATIVA
                  </span>
                  {item.isDemo && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                      DEMO
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 p-4 rounded-xl bg-[#0B1F3A] text-white">
                <div>
                  <p className="text-[11px] text-slate-300">Parcela Mensal Estimada</p>
                  <p className="text-2xl font-extrabold text-[#14B8A6] tabular-nums">
                    {formatBRL(s.monthlyInstallmentCents)}
                  </p>
                  <p className="text-[11px] text-slate-300 tabular-nums">
                    em {s.termMonths}x (antes de reajuste anual)
                  </p>
                </div>
                <div className="border-l border-slate-700 pl-3">
                  <p className="text-[11px] text-slate-300">Custo Total Estimado</p>
                  <p className="text-lg font-bold tabular-nums">{formatBRL(s.totalPayableCents)}</p>
                  <p className="text-[11px] text-slate-300 tabular-nums">
                    Custo sobre crédito: +{formatPercentBR(s.effectiveCostOverCreditPct)}
                  </p>
                </div>
              </div>

              {/* Discriminação obrigatória dos custos */}
              <div className="space-y-2 text-xs">
                <p className="font-bold text-[#0B1F3A]">Discriminação transparente dos custos:</p>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  <div className="flex justify-between px-3.5 py-2 bg-white">
                    <span className="text-slate-600">Fundo Comum (mensal / total crédito)</span>
                    <span className="font-semibold tabular-nums">
                      {formatBRL(s.commonFundMonthlyCents)}/mês • {formatBRL(s.creditValueCents)}
                    </span>
                  </div>
                  <div className="flex justify-between px-3.5 py-2 bg-slate-50/50">
                    <span className="text-slate-600">Taxa de Administração ({formatPercentBR(item.adminFeePct)} total)</span>
                    <span className="font-semibold tabular-nums">
                      {formatBRL(s.adminFeeMonthlyCents)}/mês • {formatBRL(s.adminFeeTotalCents)}
                    </span>
                  </div>
                  <div className="flex justify-between px-3.5 py-2 bg-white">
                    <span className="text-slate-600">Fundo de Reserva ({formatPercentBR(item.reserveFundPct)} total)</span>
                    <span className="font-semibold tabular-nums">
                      {formatBRL(s.reserveFundMonthlyCents)}/mês • {formatBRL(s.reserveFundTotalCents)}
                    </span>
                  </div>
                  <div className="flex justify-between px-3.5 py-2 bg-slate-50/50">
                    <span className="text-slate-600">Seguro Prestamista ({formatPercentBR(item.insuranceMonthlyPct, 3)}/mês)</span>
                    <span className="font-semibold tabular-nums">
                      {formatBRL(s.insuranceMonthlyCents)}/mês • {formatBRL(s.insuranceTotalCents)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Simulação de Lances */}
              {(bidPercent > 0 || embeddedBidPercent > 0) && (
                <div className="rounded-xl bg-teal-50/60 border border-teal-200 p-3.5 text-xs space-y-1">
                  <p className="font-bold text-teal-900">Projeção educativa de lance</p>
                  {bidPercent > 0 && (
                    <p className="text-teal-900 tabular-nums">
                      • Lance livre de {bidPercent}% sobre o plano: <strong>{formatBRL(s.bidAmountCents)}</strong> (desembolsado somente se contemplado)
                    </p>
                  )}
                  {embeddedBidPercent > 0 && (
                    <p className="text-teal-900 tabular-nums">
                      • Lance embutido de {embeddedBidPercent}%: <strong>{formatBRL(s.embeddedBidAmountCents)}</strong> → Crédito líquido disponível: <strong>{formatBRL(s.netCreditAfterEmbeddedBidCents)}</strong>
                    </p>
                  )}
                </div>
              )}

              <p className="text-xs text-slate-600 leading-relaxed">
                <strong>Regras de contemplação e lance:</strong> {item.bidRulesSummary}
              </p>

              <Link
                href={`/cotacao?categoria=${activeSegObj.catSlug}`}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#155EEF] text-white text-xs font-semibold hover:bg-[#0E4BC7] transition-colors"
              >
                Solicitar Proposta Oficial com Grupo e Cota <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          );
        })}
      </div>

      {/* Aviso Legal BCB 285/2023 + Guia Educativo */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-2xl bg-amber-50 border border-amber-200 p-6 space-y-3">
          <div className="flex items-center gap-2 text-amber-900 font-bold text-sm">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            Transparência Obrigatória — Banco Central (Res. BCB nº 285/2023)
          </div>
          <p className="text-xs text-amber-900/90 leading-relaxed">
            {legalNotice ||
              'Todas as cifras exibidas são estimativas educativas. Nunca existe garantia de contemplação imediata. Grupos e cotas oficiais são emitidos exclusivamente por administradoras autorizadas pelo Banco Central.'}
          </p>
        </div>

        <div className="lg:col-span-7 protege-card p-6 space-y-3">
          <div className="flex items-center gap-2 text-[#0B1F3A] font-bold text-sm">
            <BookOpen className="w-5 h-5 text-[#0D9488]" />
            Guia Educativo Rápido: Sorteio, Lance e Contemplação
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-600">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <p className="font-bold text-[#0B1F3A] flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0D9488]" /> 1. Sorteio
              </p>
              <p>Obrigatório antes dos lances em toda assembleia mensal. Todos os consorciados adimplentes concorrem em igualdade.</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <p className="font-bold text-[#0B1F3A] flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0D9488]" /> 2. Lance
              </p>
              <p>Antecipação opcional de parcelas (livre, fixo, embutido ou FGTS em imóveis). Você só paga o lance se for contemplado.</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <p className="font-bold text-[#0B1F3A] flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0D9488]" /> 3. Contemplação
              </p>
              <p>Libera a carta de crédito após aprovação cadastral/garantia, com total liberdade de escolha do fornecedor do bem.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
