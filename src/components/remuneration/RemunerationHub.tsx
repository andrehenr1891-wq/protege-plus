'use client';

import { useEffect, useState } from 'react';
import {
  DollarSign,
  Sliders,
  Cpu,
  FileSignature,
  ShieldCheck,
  BarChart3,
  Layers,
  Settings,
  FileDown,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Landmark,
  Clock,
  RotateCcw,
  Lock,
} from 'lucide-react';
import { formatBRL, formatDateBR, formatDateTimeBR } from '@/lib/format';
import { RemunerationContractsSection } from './RemunerationContractsSection';
import { RemunerationPayoutsSaasSection } from './RemunerationPayoutsSaasSection';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;

export type RemunerationSubmenu =
  | 'visao_geral'
  | 'config_modelos'
  | 'regras_produto'
  | 'regras_parceiro'
  | 'regras_corretor'
  | 'regras_fornecedor'
  | 'regras_canal'
  | 'motor_comissionamento'
  | 'repasses_pagamentos'
  | 'comissoes_pendentes'
  | 'comissoes_aprovadas'
  | 'comissoes_recebidas'
  | 'estornos_ajustes'
  | 'contratos_adesao'
  | 'historico_aceites'
  | 'auditoria_financeira'
  | 'relatorios_rentabilidade'
  | 'planos_saas'
  | 'configuracoes_gerais';

const SUBMENUS: Array<{ key: RemunerationSubmenu; num: number; label: string; icon: typeof DollarSign }> = [
  { key: 'visao_geral', num: 1, label: 'Visão geral financeira', icon: DollarSign },
  { key: 'config_modelos', num: 2, label: 'Configuração de remuneração', icon: Sliders },
  { key: 'regras_produto', num: 3, label: 'Regras por produto', icon: Sliders },
  { key: 'regras_parceiro', num: 4, label: 'Regras por parceiro', icon: Sliders },
  { key: 'regras_corretor', num: 5, label: 'Regras por corretor', icon: Sliders },
  { key: 'regras_fornecedor', num: 6, label: 'Regras por fornecedor', icon: Sliders },
  { key: 'regras_canal', num: 7, label: 'Regras por canal de aquisição', icon: Sliders },
  { key: 'motor_comissionamento', num: 8, label: 'Motor de comissionamento', icon: Cpu },
  { key: 'repasses_pagamentos', num: 9, label: 'Repasses e pagamentos', icon: Landmark },
  { key: 'comissoes_pendentes', num: 10, label: 'Comissões pendentes', icon: Clock },
  { key: 'comissoes_aprovadas', num: 11, label: 'Comissões aprovadas', icon: CheckCircle2 },
  { key: 'comissoes_recebidas', num: 12, label: 'Comissões recebidas', icon: DollarSign },
  { key: 'estornos_ajustes', num: 13, label: 'Estornos e ajustes', icon: RotateCcw },
  { key: 'contratos_adesao', num: 14, label: 'Contratos de adesão', icon: FileSignature },
  { key: 'historico_aceites', num: 15, label: 'Histórico de aceites', icon: FileSignature },
  { key: 'auditoria_financeira', num: 16, label: 'Auditoria financeira', icon: ShieldCheck },
  { key: 'relatorios_rentabilidade', num: 17, label: 'Relatórios de rentabilidade', icon: BarChart3 },
  { key: 'planos_saas', num: 18, label: 'Planos de assinatura SaaS', icon: Layers },
  { key: 'configuracoes_gerais', num: 19, label: 'Configurações gerais', icon: Settings },
];

export function RemunerationHub({
  onNotify,
  initialSubmenu = 'visao_geral',
}: {
  onNotify?: (type: 'ok' | 'err', text: string) => void;
  initialSubmenu?: RemunerationSubmenu;
}) {
  const [submenu, setSubmenu] = useState<RemunerationSubmenu>(initialSubmenu);
  const [loading, setLoading] = useState(true);
  const [localToast, setLocalToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [overview, setOverview] = useState<AnyRow | null>(null);
  const [rulesData, setRulesData] = useState<{ rules: AnyRow[]; versions: AnyRow[] }>({ rules: [], versions: [] });
  const [participants, setParticipants] = useState<AnyRow[]>([]);
  const [contractsData, setContractsData] = useState<{
    templates: AnyRow[];
    versions: AnyRow[];
    contracts: AnyRow[];
    acceptances: AnyRow[];
  }>({ templates: [], versions: [], contracts: [], acceptances: [] });
  const [engineData, setEngineData] = useState<{
    calculations: AnyRow[];
    transactions: AnyRow[];
    adjustments: AnyRow[];
  }>({ calculations: [], transactions: [], adjustments: [] });
  const [payoutsData, setPayoutsData] = useState<{
    accounts: AnyRow[];
    requests: AnyRow[];
    transactions: AnyRow[];
    reconciliations: AnyRow[];
  }>({ accounts: [], requests: [], transactions: [], reconciliations: [] });
  const [saasData, setSaasData] = useState<AnyRow | null>(null);
  const [auditData, setAuditData] = useState<{ logs: AnyRow[]; chain: AnyRow } | null>(null);

  // Construtor de Regras (Submenus 3-7)
  const [rName, setRName] = useState('');
  const [rScope, setRScope] = useState<'participant' | 'partner' | 'product' | 'category'>('partner');
  const [rPartCat, setRPartCat] = useState('seguradora');
  const [rPartnerId, setRPartnerId] = useState('');
  const [rSellerId, setRSellerId] = useState('');
  const [rProductId, setRProductId] = useState('');
  const [rCatId, setRCatId] = useState('');
  const [rOpType, setROpType] = useState('all');
  const [rChannel, setRChannel] = useState('all');
  const [rModel, setRModel] = useState<
    'percent_received_remuneration' | 'fixed_per_operation' | 'percent_on_sale' | 'monthly_license' | 'hybrid' | 'custom_agreement'
  >('percent_received_remuneration');
  const [rBase, setRBase] = useState<
    'distributor_remuneration' | 'authorized_contract_base' | 'insurance_premium' | 'consortium_credit' | 'sale_total' | 'fixed_fee'
  >('distributor_remuneration');
  const [rPct, setRPct] = useState('20');
  const [rFixed, setRFixed] = useState('');
  const [rHybridFixed, setRHybridFixed] = useState('');
  const [rHybridPct, setRHybridPct] = useState('');
  const [rPriority, setRPriority] = useState('100');
  const [rPaymentTerms, setRPaymentTerms] = useState('Repasse em D+5 após confirmação verificável do recebimento');
  const [rClawback, setRClawback] = useState('Estorno proporcional em caso de cancelamento até 90 dias');

  // Acionamento manual/teste real do Revenue Engine (Submenu 8)
  const [engOpKey, setEngOpKey] = useState('');
  const [engPartnerId, setEngPartnerId] = useState('');
  const [engSellerId, setEngSellerId] = useState('');
  const [engProductId, setEngProductId] = useState('');
  const [engChannel, setEngChannel] = useState('organico');
  const [engSaleVal, setEngSaleVal] = useState('3500');
  const [engDistRem, setEngDistRem] = useState('500');
  const [engRequireContract, setEngRequireContract] = useState(false);
  const [engPreview, setEngPreview] = useState<AnyRow | null>(null);

  // Configurações Gerais (Submenu 19)
  const [cfgCalendar, setCfgCalendar] = useState('');
  const [cfgMinReais, setCfgMinReais] = useState('100');
  const [cfgDays, setCfgDays] = useState('3');
  const [cfgPubMode, setCfgPubMode] = useState('in_preparation');
  const [cfgGateway, setCfgGateway] = useState('none');

  function notify(type: 'ok' | 'err', text: string) {
    setLocalToast({ type, text });
    if (onNotify) onNotify(type, text);
  }

  async function loadAll() {
    setLoading(true);
    try {
      const [ovR, ruR, paR, coR, enR, pyR, saR, auR] = await Promise.all([
        fetch('/api/remuneration/overview'),
        fetch('/api/remuneration/rules'),
        fetch('/api/remuneration/participants'),
        fetch('/api/remuneration/contracts'),
        fetch('/api/remuneration/engine'),
        fetch('/api/remuneration/payouts'),
        fetch('/api/remuneration/saas'),
        fetch('/api/remuneration/audit'),
      ]);
      if (ovR.ok) {
        const j = await ovR.json();
        setOverview(j);
        if (j.settings) {
          setCfgCalendar(j.settings.payout_calendar || '');
          setCfgMinReais(String(Number(j.settings.min_payout_cents || 0) / 100));
          setCfgDays(String(j.settings.processing_days ?? 3));
          setCfgPubMode(j.settings.saas_publication_mode || 'in_preparation');
          setCfgGateway(j.settings.payment_gateway_provider || 'none');
        }
      }
      if (ruR.ok) setRulesData(await ruR.json());
      if (paR.ok) {
        const j = await paR.json();
        setParticipants(j.participants || []);
      }
      if (coR.ok) setContractsData(await coR.json());
      if (enR.ok) setEngineData(await enR.json());
      if (pyR.ok) setPayoutsData(await pyR.json());
      if (saR.ok) setSaasData(await saR.json());
      if (auR.ok) setAuditData(await auR.json());
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [ovR, ruR, paR, coR, enR, pyR, saR, auR] = await Promise.all([
          fetch('/api/remuneration/overview'),
          fetch('/api/remuneration/rules'),
          fetch('/api/remuneration/participants'),
          fetch('/api/remuneration/contracts'),
          fetch('/api/remuneration/engine'),
          fetch('/api/remuneration/payouts'),
          fetch('/api/remuneration/saas'),
          fetch('/api/remuneration/audit'),
        ]);
        if (!active) return;
        if (ovR.ok) {
          const j = await ovR.json();
          setOverview(j);
          if (j.settings) {
            setCfgCalendar(j.settings.payout_calendar || '');
            setCfgMinReais(String(Number(j.settings.min_payout_cents || 0) / 100));
            setCfgDays(String(j.settings.processing_days ?? 3));
            setCfgPubMode(j.settings.saas_publication_mode || 'in_preparation');
            setCfgGateway(j.settings.payment_gateway_provider || 'none');
          }
        }
        if (ruR.ok) setRulesData(await ruR.json());
        if (paR.ok) {
          const j = await paR.json();
          setParticipants(j.participants || []);
        }
        if (coR.ok) setContractsData(await coR.json());
        if (enR.ok) setEngineData(await enR.json());
        if (pyR.ok) setPayoutsData(await pyR.json());
        if (saR.ok) setSaasData(await saR.json());
        if (auR.ok) setAuditData(await auR.json());
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  function selectSubmenu(k: RemunerationSubmenu) {
    setSubmenu(k);
    if (k === 'regras_produto') setRScope('product');
    else if (k === 'regras_parceiro') setRScope('partner');
    else if (k === 'regras_corretor') {
      setRScope('participant');
      setRPartCat('corretor');
    } else if (k === 'regras_fornecedor') {
      setRScope('category');
      setRPartCat('fornecedor');
    } else if (k === 'regras_canal') {
      setRScope('category');
    }
  }

  async function handleToggleModel(modelCode: string, nextEnabled: boolean) {
    const reason = window.prompt('Motivo auditado para alteração do modelo de remuneração:', `Alteração de status do modelo ${modelCode}`);
    if (!reason || reason.trim().length < 3) return;
    const res = await fetch('/api/remuneration/overview', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_model', modelCode, isEnabled: nextEnabled, reason: reason.trim() }),
    });
    if (!res.ok) return notify('err', 'Falha ao atualizar modelo de remuneração.');
    notify('ok', `Modelo ${modelCode} ${nextEnabled ? 'ativado' : 'desativado'} na auditoria financeira.`);
    await loadAll();
  }

  async function handleCreateRule(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: rName,
        ruleScope: rScope,
        participantCategory: rPartCat || null,
        partnerId: rPartnerId || null,
        sellerId: rSellerId || null,
        productId: rProductId || null,
        productCategoryId: rCatId || null,
        operationType: rOpType,
        acquisitionChannel: rChannel || 'all',
        modelCode: rModel,
        calculationBase: rBase,
        percentageRate: rPct ? Number(rPct) : null,
        fixedAmountReais: rFixed ? Number(rFixed) : null,
        hybridFixedReais: rHybridFixed ? Number(rHybridFixed) : null,
        hybridPercentageRate: rHybridPct ? Number(rHybridPct) : null,
        priorityOrder: Number(rPriority) || 100,
        paymentTerms: rPaymentTerms,
        clawbackRules: rClawback,
        status: 'active',
      }),
    });
    const j = await res.json();
    if (!res.ok) return notify('err', j.error || 'Erro ao criar regra.');
    notify('ok', `Regra criada e versionada (v${j.versionNumber}) com trilha imutável SHA-256.`);
    setRName('');
    await loadAll();
  }

  async function handleVersionRule(ruleId: string, currentPct: number | null) {
    const newPctStr = window.prompt('Novo percentual (%) — gerará nova versão sem alterar histórico passado:', String(currentPct ?? 15));
    if (newPctStr === null) return;
    const reason = window.prompt('Motivo obrigatório da nova versão da regra:');
    if (!reason || reason.trim().length < 5) return;
    const res = await fetch('/api/remuneration/rules', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ruleId, percentageRate: Number(newPctStr), changeReason: reason.trim() }),
    });
    const j = await res.json();
    if (!res.ok) return notify('err', j.error || 'Falha ao versionar regra.');
    notify('ok', `Regra atualizada para v${j.versionNumber}. ${j.note || ''}`);
    await loadAll();
  }

  async function handleRunEngine(dryRun: boolean) {
    const res = await fetch('/api/remuneration/engine', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: dryRun ? 'preview' : 'calculate',
        operationKey: engOpKey || undefined,
        partnerId: engPartnerId || null,
        sellerId: engSellerId || null,
        productId: engProductId || null,
        acquisitionChannel: engChannel || 'organico',
        saleTotalReais: Number(engSaleVal) || 0,
        premiumReais: Number(engSaleVal) || 0,
        distributorRemunerationReais: Number(engDistRem) || 0,
        requireActiveContract: engRequireContract,
      }),
    });
    const j = await res.json();
    if (dryRun) {
      setEngPreview(j);
      return;
    }
    if (!res.ok) {
      notify('err', j.message || j.error || 'Cálculo bloqueado pelo Revenue Engine.');
      await loadAll();
      return;
    }
    notify(
      'ok',
      j.idempotentReplay
        ? `Idempotência preservada: operação já possuía cálculo (${j.calculationId}).`
        : `Revenue Engine apurou Plataforma ${formatBRL(j.platformAmountCents)} / Participante ${formatBRL(j.participantAmountCents)}.`
    );
    setEngOpKey('');
    await loadAll();
  }

  async function handleResolveConflict(conflictCalculationId: string, explicitRuleId: string) {
    const res = await fetch('/api/remuneration/engine', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'resolve_conflict',
        conflictCalculationId,
        explicitRuleId,
        reason: 'Intervenção administrativa definindo regra vencedora no conflito',
      }),
    });
    const j = await res.json();
    if (!res.ok) return notify('err', j.error || 'Falha ao resolver conflito.');
    notify('ok', 'Conflito resolvido e lançamento calculado com auditoria.');
    await loadAll();
  }

  async function handleCalcLifecycle(
    calculationId: string,
    action: 'approve' | 'invoice' | 'record_receipt' | 'mark_available' | 'mark_paid' | 'clawback' | 'cancel' | 'manual_adjustment'
  ) {
    let amountReais: number | undefined;
    if (['record_receipt', 'clawback', 'manual_adjustment'].includes(action)) {
      const val = window.prompt(
        action === 'record_receipt'
          ? 'Valor recebido em R$ (deixe vazio para quitação integral ou informe valor parcial):'
          : action === 'clawback'
            ? 'Valor do estorno em R$ (deixe vazio para estorno integral):'
            : 'Delta de ajuste na receita da plataforma em R$ (pode ser negativo ou positivo):'
      );
      if (val === null) return;
      if (val.trim()) amountReais = Number(val.trim());
    }
    const reason = window.prompt('Justificativa obrigatória para trilha de auditoria financeira:', `Movimentação ${action}`);
    if (!reason || reason.trim().length < 3) return;
    const res = await fetch('/api/remuneration/engine', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ calculationId, action, amountReais, reason: reason.trim() }),
    });
    const j = await res.json();
    if (!res.ok) return notify('err', j.error || 'Falha na transição financeira.');
    notify('ok', `Lançamento atualizado para status "${j.status}".`);
    await loadAll();
  }

  async function handleSaveGeneralSettings(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/overview', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_settings',
        payoutCalendar: cfgCalendar,
        minPayoutReais: Number(cfgMinReais),
        processingDays: Number(cfgDays),
        saasPublicationMode: cfgPubMode,
        paymentGatewayProvider: cfgGateway,
        reason: 'Atualização das configurações gerais de remuneração e pagamentos',
      }),
    });
    if (!res.ok) return notify('err', 'Falha ao salvar configurações gerais.');
    notify('ok', 'Configurações gerais de remuneração, repasses e publicação SaaS salvas e auditadas.');
    await loadAll();
  }

  if (loading && !overview) {
    return (
      <div className="protege-card p-10 text-center text-xs text-slate-500">
        Carregando módulo privado REMUNERAÇÃO E MONETIZAÇÃO (19 submenus)...
      </div>
    );
  }

  const k = overview?.kpis || {};
  const cs = overview?.contractsSummary || {};
  const ps = overview?.payoutsSummary || {};
  const refs = overview?.refs || { partners: [], products: [], categories: [], sellers: [] };

  const isRulesSubmenu = [
    'regras_produto',
    'regras_parceiro',
    'regras_corretor',
    'regras_fornecedor',
    'regras_canal',
  ].includes(submenu);

  const filteredRules = rulesData.rules.filter((r) => {
    if (submenu === 'regras_produto') return r.rule_scope === 'product' || Boolean(r.product_id || r.product_category_id);
    if (submenu === 'regras_parceiro') return r.rule_scope === 'partner' || Boolean(r.partner_id);
    if (submenu === 'regras_corretor') return r.rule_scope === 'participant' || r.participant_category === 'corretor' || Boolean(r.seller_id);
    if (submenu === 'regras_fornecedor') return ['seguradora', 'administradora_consorcio', 'fornecedor'].includes(r.participant_category);
    if (submenu === 'regras_canal') return r.acquisition_channel !== 'all' || r.rule_scope === 'category';
    return true;
  });

  const isCalcFilterSubmenu = [
    'comissoes_pendentes',
    'comissoes_aprovadas',
    'comissoes_recebidas',
    'estornos_ajustes',
  ].includes(submenu);

  const filteredCalcs = engineData.calculations.filter((c) => {
    if (submenu === 'comissoes_pendentes') return ['prevista', 'calculada', 'conflict_blocked'].includes(c.status);
    if (submenu === 'comissoes_aprovadas') return ['aprovada', 'faturada'].includes(c.status);
    if (submenu === 'comissoes_recebidas') return ['recebida', 'disponivel', 'paga'].includes(c.status);
    if (submenu === 'estornos_ajustes') return c.status === 'estornada';
    return true;
  });

  return (
    <div className="space-y-4">
      {/* Cabeçalho Privado do Módulo */}
      <div className="rounded-2xl bg-gradient-to-r from-[#0B1F3A] to-[#132F56] text-white p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#14B8A6] flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" /> MÓDULO PRIVADO • SUPERADMINISTRADOR & FINANCEIRO
          </p>
          <h2 className="text-xl font-extrabold mt-0.5">REMUNERAÇÃO E MONETIZAÇÃO — Revenue Engine, Contratos & Planos SaaS</h2>
          <p className="text-xs text-slate-300 mt-0.5">
            Todas as configurações de remuneração, repasses e planos SaaS são estritamente privadas (nunca expostas na landing page pública).
          </p>
        </div>
        <button
          type="button"
          onClick={loadAll}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Atualizar Módulo
        </button>
      </div>

      {localToast && (
        <div
          className={`p-3 rounded-xl text-xs font-semibold border ${
            localToast.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {localToast.text}
        </div>
      )}

      {/* Layout Principal: Sidebar 19 Submenus + Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-3 protege-card p-3 space-y-1" aria-label="Submenus de Remuneração e Monetização">
          <p className="px-2.5 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            19 Submenus Operacionais
          </p>
          {SUBMENUS.map((item) => {
            const active = submenu === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => selectSubmenu(item.key)}
                className={`w-full text-left flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#155EEF] text-white shadow-sm'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className={`text-[10px] font-mono w-5 shrink-0 ${active ? 'text-blue-100' : 'text-slate-400'}`}>
                  {String(item.num).padStart(2, '0')}
                </span>
                <item.icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </aside>

        <section className="lg:col-span-9 space-y-6">
          {/* 1. VISÃO GERAL FINANCEIRA */}
          {submenu === 'visao_geral' && (
            <div className="space-y-5 text-xs">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  { label: 'Receita Plataforma (Apurada)', val: formatBRL(k.total_platform_revenue_cents || 0), tone: 'text-[#0B1F3A]' },
                  { label: 'Devido a Terceiros / Participantes', val: formatBRL(k.total_due_participants_cents || 0), tone: 'text-[#155EEF]' },
                  { label: 'Recebida (Caixa Confirmado)', val: formatBRL(k.recebida_cents || 0), tone: 'text-emerald-700' },
                  { label: 'Disponível p/ Repasse', val: formatBRL(k.disponivel_cents || 0), tone: 'text-teal-700' },
                  { label: 'Prevista + Calculada', val: formatBRL(Number(k.prevista_cents || 0) + Number(k.calculada_cents || 0)), tone: 'text-amber-700' },
                  { label: 'Aprovada + Faturada', val: formatBRL(Number(k.aprovada_cents || 0) + Number(k.faturada_cents || 0)), tone: 'text-indigo-700' },
                  { label: 'Paga / Repassada', val: formatBRL(k.paga_cents || 0), tone: 'text-emerald-900' },
                  { label: 'Estornada', val: formatBRL(k.estornada_cents || 0), tone: 'text-rose-700' },
                ].map((card) => (
                  <div key={card.label} className="protege-card p-4">
                    <p className="text-[11px] text-slate-500 font-semibold">{card.label}</p>
                    <p className={`text-xl font-extrabold tabular-nums mt-1 ${card.tone}`}>{card.val}</p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="protege-card p-4">
                  <p className="text-[11px] text-slate-500 font-semibold">Contratos Vigentes</p>
                  <p className="text-xl font-extrabold text-emerald-700 mt-1">{cs.active_contracts ?? 0}</p>
                </div>
                <div className="protege-card p-4">
                  <p className="text-[11px] text-slate-500 font-semibold">Contratos Pendentes Aceite</p>
                  <p className="text-xl font-extrabold text-amber-700 mt-1">{cs.pending_contracts ?? 0}</p>
                </div>
                <div className="protege-card p-4">
                  <p className="text-[11px] text-slate-500 font-semibold">Conflitos de Regra Bloqueados</p>
                  <p className="text-xl font-extrabold text-rose-700 mt-1">{k.conflict_blocked_count ?? 0}</p>
                </div>
                <div className="protege-card p-4">
                  <p className="text-[11px] text-slate-500 font-semibold">Divergências Conciliação</p>
                  <p className="text-xl font-extrabold text-rose-700 mt-1">{ps.divergent_reconciliations ?? 0}</p>
                </div>
              </div>

              <div className="protege-card p-6 space-y-2">
                <h3 className="text-sm font-extrabold text-[#0B1F3A]">Fluxo Financeiro Consolidado & Repasses</h3>
                <p className="text-slate-600">
                  Operações apuradas pelo Revenue Engine: <strong>{k.total_calculations ?? 0}</strong> • Repasses em aberto:{' '}
                  <strong>{ps.open_payouts ?? 0}</strong> ({formatBRL(ps.open_payouts_cents || 0)}) • Repasses liquidados via conciliação:{' '}
                  <strong>{formatBRL(ps.paid_payouts_cents || 0)}</strong> • Cadeia de Auditoria SHA-256:{' '}
                  <strong className={auditData?.chain?.chainIntact ? 'text-emerald-700' : 'text-rose-700'}>
                    {auditData?.chain?.chainIntact ? 'ÍNTEGRA' : 'VERIFICAR'} ({auditData?.chain?.totalEntries ?? 0} eventos)
                  </strong>
                  .
                </p>
              </div>
            </div>
          )}

          {/* 2. CONFIGURAÇÃO DE REMUNERAÇÃO (MODELOS A..F) */}
          {submenu === 'config_modelos' && (
            <div className="protege-card p-6 space-y-4 text-xs">
              <h2 className="text-base font-extrabold text-[#0B1F3A]">
                2. Modelos de Remuneração Configuráveis (Modelos A a F)
              </h2>
              <p className="text-slate-600">
                Habilite ou desabilite livremente os modelos aplicáveis às operações futuras. Nenhuma base de cálculo utiliza automaticamente o valor integral de apólice ou carta de crédito sem autorização explícita em contrato.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(overview?.models || []).map((m: AnyRow) => (
                  <div key={m.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="inline-block px-2 py-0.5 rounded bg-[#0B1F3A] text-white text-[10px] font-bold">
                          MODELO {m.model_letter}
                        </span>
                        <h3 className="font-extrabold text-[#0B1F3A] mt-1">{m.name}</h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleModel(m.code, !m.is_enabled)}
                        className={`px-3 py-1 rounded-lg text-[11px] font-bold ${
                          m.is_enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {m.is_enabled ? 'Ativo' : 'Desativado'}
                      </button>
                    </div>
                    <p className="text-slate-600">{m.description}</p>
                    <p className="text-[11px] text-slate-500">
                      Bases permitidas: <strong>{(m.allowed_calculation_bases || []).join(', ')}</strong> • Exige recebimento prévio:{' '}
                      <strong>{m.requires_receipt_before_available ? 'Sim' : 'Não'}</strong>
                    </p>
                    {m.legal_compliance_notes && (
                      <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2">
                        {m.legal_compliance_notes}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3..7 CONSTRUTOR DE REGRAS COMERCIAIS E HIERARQUIA */}
          {isRulesSubmenu && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
              <div className="lg:col-span-7 protege-card p-6 space-y-3">
                <h2 className="text-base font-extrabold text-[#0B1F3A]">
                  {SUBMENUS.find((s) => s.key === submenu)?.num}. {SUBMENUS.find((s) => s.key === submenu)?.label} ({filteredRules.length})
                </h2>
                <p className="text-slate-600">
                  Hierarquia automática: <strong>1. Participante &gt; 2. Parceiro &gt; 3. Produto &gt; 4. Categoria</strong>. Regras empatadas no mesmo nível e prioridade bloqueiam o cálculo até intervenção administrativa.
                </p>
                <div className="space-y-2.5 max-h-[540px] overflow-y-auto">
                  {filteredRules.length === 0 ? (
                    <p className="text-slate-400 py-6 text-center">Nenhuma regra cadastrada neste recorte ainda.</p>
                  ) : (
                    filteredRules.map((r) => (
                      <div key={r.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-extrabold text-[#0B1F3A]">
                            {r.name} <span className="text-slate-400 font-mono text-[10px]">v{r.current_version}</span>
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 text-[10px] font-bold">
                              nível: {r.rule_scope} (prio {r.priority_order})
                            </span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${r.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                              {r.status}
                            </span>
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Modelo: <strong>{r.model_code}</strong> • Base: <strong>{r.calculation_base}</strong> • Canal: <strong>{r.acquisition_channel}</strong> • Op.: <strong>{r.operation_type}</strong>
                        </p>
                        <p className="text-[11px] text-slate-700">
                          {r.percentage_rate ? `Percentual: ${r.percentage_rate}% ` : ''}
                          {r.fixed_amount_cents ? `Fixo: ${formatBRL(r.fixed_amount_cents)} ` : ''}
                          {r.hybrid_fixed_cents ? `Híbrido Fixo: ${formatBRL(r.hybrid_fixed_cents)} ` : ''}
                          {r.hybrid_percentage_rate ? `+ ${r.hybrid_percentage_rate}%` : ''}
                          {r.partner_name ? ` • Parceiro: ${r.partner_name}` : ''}
                          {r.product_name ? ` • Produto: ${r.product_name}` : ''}
                          {r.seller_name ? ` • Corretor: ${r.seller_name}` : ''}
                        </p>
                        <div className="flex items-center justify-between pt-1 text-[10px] text-slate-500">
                          <span>Vigência: {formatDateBR(r.valid_from)} até {r.valid_until ? formatDateBR(r.valid_until) : 'Indeterminada'}</span>
                          <button
                            type="button"
                            onClick={() => handleVersionRule(r.id, r.percentage_rate ? Number(r.percentage_rate) : null)}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-semibold text-[#0B1F3A] hover:bg-slate-100"
                          >
                            Criar Nova Versão
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Form Construtor de Regras */}
              <form onSubmit={handleCreateRule} className="lg:col-span-5 protege-card p-6 space-y-2.5">
                <h3 className="text-sm font-extrabold text-[#0B1F3A]">Construtor Inteligente de Regra</h3>
                <input required value={rName} onChange={(e) => setRName(e.target.value)} placeholder="Nome da regra comercial *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
                <div className="grid grid-cols-2 gap-2">
                  <select value={rScope} onChange={(e) => setRScope(e.target.value as typeof rScope)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                    <option value="participant">1. Participante (Máx.)</option>
                    <option value="partner">2. Parceiro</option>
                    <option value="product">3. Produto</option>
                    <option value="category">4. Categoria (Geral)</option>
                  </select>
                  <select value={rPartCat} onChange={(e) => setRPartCat(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                    <option value="seguradora">Seguradora</option>
                    <option value="administradora_consorcio">Administradora</option>
                    <option value="corretora">Corretora</option>
                    <option value="corretor">Corretor</option>
                    <option value="fornecedor">Fornecedor</option>
                    <option value="parceiro_comercial">Parceiro Comercial</option>
                  </select>
                </div>
                <select value={rPartnerId} onChange={(e) => setRPartnerId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
                  <option value="">Parceiro específico (opcional)</option>
                  {refs.partners.map((p: AnyRow) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <select value={rSellerId} onChange={(e) => setRSellerId(e.target.value)} className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white">
                    <option value="">Corretor (opcional)</option>
                    {refs.sellers.map((s: AnyRow) => (
                      <option key={s.id} value={s.id}>{s.display_name}</option>
                    ))}
                  </select>
                  <select value={rProductId} onChange={(e) => setRProductId(e.target.value)} className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white">
                    <option value="">Produto (opcional)</option>
                    {refs.products.map((p: AnyRow) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select value={rCatId} onChange={(e) => setRCatId(e.target.value)} className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white">
                    <option value="">Categoria produto (opc.)</option>
                    {refs.categories.map((c: AnyRow) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                  <input value={rChannel} onChange={(e) => setRChannel(e.target.value)} placeholder="Canal (all, organico, indicacao...)" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select value={rModel} onChange={(e) => setRModel(e.target.value as typeof rModel)} className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white">
                    <option value="percent_received_remuneration">Modelo A — % s/ Recebida</option>
                    <option value="fixed_per_operation">Modelo B — Fixo/Op.</option>
                    <option value="percent_on_sale">Modelo C — % s/ Venda</option>
                    <option value="monthly_license">Modelo D — Licença</option>
                    <option value="hybrid">Modelo E — Híbrido</option>
                    <option value="custom_agreement">Modelo F — Personalizado</option>
                  </select>
                  <select value={rBase} onChange={(e) => setRBase(e.target.value as typeof rBase)} className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white">
                    <option value="distributor_remuneration">Remuneração Distribuidor</option>
                    <option value="authorized_contract_base">Base Contratual Autorizada</option>
                    <option value="insurance_premium">Prêmio Seguro</option>
                    <option value="consortium_credit">Crédito Consórcio</option>
                    <option value="sale_total">Valor Total Venda</option>
                    <option value="fixed_fee">Tarifa Fixa</option>
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input type="number" step="0.01" value={rPct} onChange={(e) => setRPct(e.target.value)} placeholder="% Taxa" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                  <input type="number" step="0.01" value={rFixed} onChange={(e) => setRFixed(e.target.value)} placeholder="Fixo R$" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                  <input type="number" value={rPriority} onChange={(e) => setRPriority(e.target.value)} placeholder="Prioridade" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                </div>
                {rModel === 'hybrid' && (
                  <div className="grid grid-cols-2 gap-2">
                    <input type="number" step="0.01" value={rHybridFixed} onChange={(e) => setRHybridFixed(e.target.value)} placeholder="Híbrido Fixo R$" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                    <input type="number" step="0.01" value={rHybridPct} onChange={(e) => setRHybridPct(e.target.value)} placeholder="Híbrido %" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                  </div>
                )}
                <select value={rOpType} onChange={(e) => setROpType(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
                  <option value="all">Todas as Operações</option>
                  <option value="seguro_novo">Seguro Novo</option>
                  <option value="renovacao_seguro">Renovação Seguro</option>
                  <option value="consorcio">Consórcio</option>
                  <option value="financiamento">Financiamento</option>
                  <option value="credito">Crédito</option>
                  <option value="licenca_tecnologica">Licença Tecnológica</option>
                </select>
                <input value={rPaymentTerms} onChange={(e) => setRPaymentTerms(e.target.value)} placeholder="Condições de pagamento" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
                <input value={rClawback} onChange={(e) => setRClawback(e.target.value)} placeholder="Regras de estorno" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
                <button type="submit" className="w-full py-2.5 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
                  Salvar Regra Versionada (v1)
                </button>
              </form>
            </div>
          )}

          {/* 8. MOTOR DE COMISSIONAMENTO (REVENUE ENGINE) */}
          {submenu === 'motor_comissionamento' && (
            <div className="space-y-6 text-xs">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 protege-card p-6 space-y-2.5">
                  <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-[#155EEF]" /> 8. Revenue Engine — Execução & Simulação
                  </h2>
                  <input value={engOpKey} onChange={(e) => setEngOpKey(e.target.value)} placeholder="Chave única da operação (idempotência)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
                  <select value={engPartnerId} onChange={(e) => setEngPartnerId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
                    <option value="">Parceiro da operação</option>
                    {refs.partners.map((p: AnyRow) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={engSellerId} onChange={(e) => setEngSellerId(e.target.value)} className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white">
                      <option value="">Corretor</option>
                      {refs.sellers.map((s: AnyRow) => (
                        <option key={s.id} value={s.id}>{s.display_name}</option>
                      ))}
                    </select>
                    <select value={engProductId} onChange={(e) => setEngProductId(e.target.value)} className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white">
                      <option value="">Produto</option>
                      {refs.products.map((p: AnyRow) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="number" step="0.01" value={engSaleVal} onChange={(e) => setEngSaleVal(e.target.value)} placeholder="Prêmio / Venda R$" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                    <input type="number" step="0.01" value={engDistRem} onChange={(e) => setEngDistRem(e.target.value)} placeholder="Remun. Distribuidor R$" className="px-2.5 py-2 rounded-xl border border-slate-300" />
                  </div>
                  <input value={engChannel} onChange={(e) => setEngChannel(e.target.value)} placeholder="Canal (organico, indicacao...)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
                  <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input type="checkbox" checked={engRequireContract} onChange={(e) => setEngRequireContract(e.target.checked)} />
                    <span>Exigir contrato de adesão ativo e aceito</span>
                  </label>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button type="button" onClick={() => handleRunEngine(true)} className="py-2 rounded-xl border border-slate-300 font-semibold text-[#0B1F3A] hover:bg-slate-50">
                      Testar Precedência
                    </button>
                    <button type="button" onClick={() => handleRunEngine(false)} className="py-2 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
                      Calcular & Gravar
                    </button>
                  </div>
                  {engPreview && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] space-y-1">
                      <p className="font-bold text-[#0B1F3A]">Resultado da Prévia: {engPreview.resolution?.status}</p>
                      {engPreview.computed ? (
                        <>
                          <p>Regra: <strong>{engPreview.resolution.rule?.name}</strong> (nível {engPreview.resolution.matchedScope})</p>
                          <p>Plataforma: <strong className="text-emerald-700">{formatBRL(engPreview.computed.platformAmountCents)}</strong> • Participante: <strong>{formatBRL(engPreview.computed.participantAmountCents)}</strong></p>
                          <p className="font-mono text-[10px] text-slate-500">{engPreview.computed.formulaExpression}</p>
                        </>
                      ) : (
                        <p className="text-rose-700">{engPreview.resolution?.message}</p>
                      )}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-7 protege-card p-6 space-y-3">
                  <h3 className="text-sm font-extrabold text-[#0B1F3A]">
                    Lançamentos Apurados pelo Revenue Engine ({engineData.calculations.length})
                  </h3>
                  <div className="space-y-2.5 max-h-[500px] overflow-y-auto">
                    {engineData.calculations.length === 0 ? (
                      <p className="text-slate-400 py-6 text-center">Nenhum lançamento apurado ainda.</p>
                    ) : (
                      engineData.calculations.map((c) => (
                        <div key={c.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-bold text-[#0B1F3A]">{c.operation_key}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                c.status === 'conflict_blocked' || c.status === 'estornada'
                                  ? 'bg-rose-100 text-rose-800'
                                  : ['recebida', 'disponivel', 'paga'].includes(c.status)
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {c.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700">
                            Plataforma: <strong>{formatBRL(c.platform_amount_cents)}</strong> • Participante:{' '}
                            <strong>{formatBRL(c.participant_amount_cents)}</strong> • Recebido: <strong>{formatBRL(c.received_amount_cents)}</strong> • Regra: {c.rule_name || 'Conflito'}
                          </p>
                          <p className="font-mono text-[10px] text-slate-500">{c.formula_expression}</p>
                          {c.status === 'conflict_blocked' && c.conflict_details?.conflictingRules && (
                            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 space-y-1">
                              <p className="font-bold text-rose-800 flex items-center gap-1">
                                <AlertTriangle className="w-3.5 h-3.5" /> Conflito bloqueado — escolha a regra vencedora:
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {c.conflict_details.conflictingRules.map((cr: AnyRow) => (
                                  <button
                                    key={cr.id}
                                    type="button"
                                    onClick={() => handleResolveConflict(c.id, cr.id)}
                                    className="px-2.5 py-1 rounded bg-rose-700 text-white font-semibold"
                                  >
                                    Aplicar: {cr.name}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 9. REPASSES E PAGAMENTOS */}
          {submenu === 'repasses_pagamentos' && (
            <RemunerationPayoutsSaasSection
              mode="payouts"
              payoutsData={payoutsData}
              saasData={saasData}
              onNotify={notify}
              onReload={loadAll}
            />
          )}

          {/* 10..13 COMISSÕES PENDENTES / APROVADAS / RECEBIDAS / ESTORNOS & AJUSTES */}
          {isCalcFilterSubmenu && (
            <div className="protege-card p-6 space-y-4 text-xs">
              <h2 className="text-base font-extrabold text-[#0B1F3A]">
                {SUBMENUS.find((s) => s.key === submenu)?.num}. {SUBMENUS.find((s) => s.key === submenu)?.label} ({filteredCalcs.length})
              </h2>
              <div className="space-y-2.5">
                {filteredCalcs.length === 0 ? (
                  <p className="text-slate-400 py-6 text-center">Nenhum lançamento neste estágio financeiro.</p>
                ) : (
                  filteredCalcs.map((c) => (
                    <div key={c.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-extrabold text-[#0B1F3A]">{c.operation_key}</span> — {c.partner_name || 'Direto'} ({c.model_code})
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-800">{c.status}</span>
                      </div>
                      <p className="text-[11px] text-slate-700">
                        Plataforma: <strong>{formatBRL(c.platform_amount_cents)}</strong> • Participante: <strong>{formatBRL(c.participant_amount_cents)}</strong> • Recebido:{' '}
                        <strong>{formatBRL(c.received_amount_cents)}</strong> • Estornado: <strong className="text-rose-700">{formatBRL(c.reversed_amount_cents)}</strong>
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {['prevista', 'calculada'].includes(c.status) && (
                          <button type="button" onClick={() => handleCalcLifecycle(c.id, 'approve')} className="px-2.5 py-1 rounded-lg bg-[#155EEF] text-white font-semibold">
                            Aprovar
                          </button>
                        )}
                        {['aprovada', 'calculada'].includes(c.status) && (
                          <button type="button" onClick={() => handleCalcLifecycle(c.id, 'invoice')} className="px-2.5 py-1 rounded-lg bg-indigo-700 text-white font-semibold">
                            Faturar
                          </button>
                        )}
                        {['aprovada', 'faturada', 'calculada'].includes(c.status) && (
                          <button type="button" onClick={() => handleCalcLifecycle(c.id, 'record_receipt')} className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-semibold">
                            Registrar Recebimento (Parcial/Integral)
                          </button>
                        )}
                        {c.status === 'recebida' && (
                          <button type="button" onClick={() => handleCalcLifecycle(c.id, 'mark_available')} className="px-2.5 py-1 rounded-lg bg-[#0D9488] text-white font-semibold">
                            Liberar Disponível
                          </button>
                        )}
                        {c.status !== 'estornada' && (
                          <>
                            <button type="button" onClick={() => handleCalcLifecycle(c.id, 'manual_adjustment')} className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold">
                              Ajuste Manual
                            </button>
                            <button type="button" onClick={() => handleCalcLifecycle(c.id, 'clawback')} className="px-2.5 py-1 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 font-semibold">
                              Estornar / Cancelar
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {submenu === 'estornos_ajustes' && engineData.adjustments.length > 0 && (
                <div className="pt-4 border-t border-slate-200 space-y-2">
                  <h3 className="font-bold text-[#0B1F3A]">Histórico de Estornos, Cancelamentos e Ajustes ({engineData.adjustments.length})</h3>
                  {engineData.adjustments.map((adj) => (
                    <div key={adj.id} className="p-3 rounded-xl bg-rose-50/60 border border-rose-200 flex justify-between gap-2">
                      <div>
                        <p className="font-bold text-rose-900">[{adj.adjustment_type}] {adj.operation_key}</p>
                        <p className="text-[11px] text-rose-800">Motivo: {adj.reason}</p>
                      </div>
                      <span className="font-mono font-bold text-rose-800">{formatBRL(adj.delta_platform_cents)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 14 & 15. CONTRATOS DE ADESÃO & HISTÓRICO DE ACEITES */}
          {(submenu === 'contratos_adesao' || submenu === 'historico_aceites') && (
            <RemunerationContractsSection
              mode={submenu === 'contratos_adesao' ? 'contracts' : 'acceptances'}
              participants={participants}
              contractsData={contractsData}
              rules={rulesData.rules}
              partners={refs.partners}
              onNotify={notify}
              onReload={loadAll}
            />
          )}

          {/* 16. AUDITORIA FINANCEIRA IMUTÁVEL */}
          {submenu === 'auditoria_financeira' && (
            <div className="protege-card p-6 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#0D9488]" /> 16. Trilha de Auditoria Financeira Imutável (SHA-256)
                  </h2>
                  <p className="text-slate-600 mt-0.5">
                    Cadeia criptográfica verificada:{' '}
                    <strong className={auditData?.chain?.chainIntact ? 'text-emerald-700' : 'text-rose-700'}>
                      {auditData?.chain?.chainIntact ? 'ÍNTEGRA (0 adulterações)' : 'ALERTA'}
                    </strong>{' '}
                    • Total: <strong>{auditData?.chain?.totalEntries ?? 0}</strong> registros protegidos por trigger contra UPDATE/DELETE.
                  </p>
                </div>
                <div className="flex gap-2">
                  <a href="/api/remuneration/audit?format=csv" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-700 text-white font-semibold">
                    <FileDown className="w-3.5 h-3.5" /> Exportar CSV
                  </a>
                  <a href="/api/remuneration/audit?format=pdf" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#0B1F3A] text-white font-semibold">
                    <FileDown className="w-3.5 h-3.5" /> Exportar PDF
                  </a>
                </div>
              </div>
              <div className="space-y-1.5 max-h-[520px] overflow-y-auto">
                {(auditData?.logs || []).map((l) => (
                  <div key={l.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap justify-between gap-2">
                    <div>
                      <p className="font-bold text-[#0B1F3A]">
                        {l.action} <span className="font-normal text-slate-500">({l.entity_type})</span>
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Responsável: <strong>{l.actor_name || 'Sistema'}</strong> ({l.actor_role}) • Motivo: {l.reason || '—'}
                      </p>
                      <p className="font-mono text-[10px] text-slate-400">
                        Hash: {String(l.entry_hash).slice(0, 28)}... ← Prev: {String(l.previous_hash).slice(0, 16)}...
                      </p>
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0">{formatDateTimeBR(l.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 17. RELATÓRIOS DE RENTABILIDADE */}
          {submenu === 'relatorios_rentabilidade' && (
            <div className="protege-card p-6 space-y-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-[#155EEF]" /> 17. Relatórios de Rentabilidade e Margem (Privado)
                  </h2>
                  <p className="text-slate-600">Rentabilidade real por modelo de remuneração, parceiro, produto e canal de aquisição.</p>
                </div>
                <div className="flex gap-2">
                  <a href="/api/remuneration/audit?kind=profitability&format=csv" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-700 text-white font-semibold">
                    <FileDown className="w-3.5 h-3.5" /> CSV
                  </a>
                  <a href="/api/remuneration/audit?kind=profitability&format=pdf" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#0B1F3A] text-white font-semibold">
                    <FileDown className="w-3.5 h-3.5" /> PDF
                  </a>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  { title: 'Por Modelo (A–F)', rows: overview?.profitability?.byModel || [], keyCol: 'model_code' },
                  { title: 'Por Parceiro', rows: overview?.profitability?.byPartner || [], keyCol: 'partner_name' },
                  { title: 'Por Produto', rows: overview?.profitability?.byProduct || [], keyCol: 'product_name' },
                  { title: 'Por Canal de Aquisição', rows: overview?.profitability?.byChannel || [], keyCol: 'acquisition_channel' },
                ].map((blk) => (
                  <div key={blk.title} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <h3 className="font-bold text-[#0B1F3A]">{blk.title}</h3>
                    {blk.rows.length === 0 ? (
                      <p className="text-slate-400">Sem operações registradas ainda.</p>
                    ) : (
                      blk.rows.map((r: AnyRow, idx: number) => (
                        <div key={idx} className="flex justify-between gap-2 text-[11px]">
                          <span className="truncate">{r[blk.keyCol]} ({r.ops_count} ops)</span>
                          <strong className="text-emerald-700 tabular-nums shrink-0">{formatBRL(r.platform_cents)}</strong>
                        </div>
                      ))
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 18. PLANOS DE ASSINATURA SAAS */}
          {submenu === 'planos_saas' && (
            <RemunerationPayoutsSaasSection
              mode="saas"
              payoutsData={payoutsData}
              saasData={saasData}
              onNotify={notify}
              onReload={loadAll}
            />
          )}

          {/* 19. CONFIGURAÇÕES GERAIS */}
          {submenu === 'configuracoes_gerais' && (
            <form onSubmit={handleSaveGeneralSettings} className="protege-card p-6 space-y-3 text-xs max-w-2xl">
              <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                <Settings className="w-4 h-4 text-[#155EEF]" /> 19. Configurações Gerais de Remuneração, Repasses e SaaS
              </h2>
              <div className="space-y-2.5">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Calendário de Pagamentos / Repasses</label>
                  <input value={cfgCalendar} onChange={(e) => setCfgCalendar(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Valor Mínimo p/ Repasse (R$)</label>
                    <input type="number" step="0.01" value={cfgMinReais} onChange={(e) => setCfgMinReais(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Prazo de Processamento (dias)</label>
                    <input type="number" value={cfgDays} onChange={(e) => setCfgDays(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Publicação do Módulo SaaS</label>
                    <select value={cfgPubMode} onChange={(e) => setCfgPubMode(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
                      <option value="in_preparation">Em preparação (Invisível)</option>
                      <option value="admin_only">Somente administradores</option>
                      <option value="invited_clients">Clientes convidados</option>
                      <option value="published">Publicado comercialmente</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Provedor de Pagamentos / Cobrança</label>
                    <select value={cfgGateway} onChange={(e) => setCfgGateway(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
                      <option value="none">Nenhum (Conciliação Bancária Manual)</option>
                      <option value="stripe">Stripe (Requer credenciais)</option>
                      <option value="mercado_pago">Mercado Pago (Requer credenciais)</option>
                      <option value="asaas">Asaas (Requer credenciais)</option>
                    </select>
                  </div>
                </div>
                <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]">
                  Salvar Configurações Gerais Auditadas
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
