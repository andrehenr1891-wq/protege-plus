'use client';

import { useState } from 'react';
import { Landmark, CheckCircle2, XCircle, Layers, Copy, Lock, CreditCard } from 'lucide-react';
import { formatBRL, formatDateBR, formatDateTimeBR } from '@/lib/format';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;

export function RemunerationPayoutsSaasSection({
  mode,
  payoutsData,
  saasData,
  onNotify,
  onReload,
}: {
  mode: 'payouts' | 'saas';
  payoutsData: {
    accounts: AnyRow[];
    requests: AnyRow[];
    transactions: AnyRow[];
    reconciliations: AnyRow[];
  };
  saasData: AnyRow | null;
  onNotify: (type: 'ok' | 'err', text: string) => void;
  onReload: () => Promise<void>;
}) {
  // Conta financeira + solicitação de repasse
  const [holderName, setHolderName] = useState('');
  const [holderDoc, setHolderDoc] = useState('');
  const [accType, setAccType] = useState<'pix' | 'corrente' | 'poupanca' | 'pagamento'>('pix');
  const [pixType, setPixType] = useState<'cpf' | 'cnpj' | 'email' | 'telefone' | 'aleatoria'>('cnpj');
  const [pixKey, setPixKey] = useState('');
  const [bankName, setBankName] = useState('');

  const [reqAccountId, setReqAccountId] = useState('');
  const [reqAmount, setReqAmount] = useState('');
  const [reqMethod, setReqMethod] = useState<'pix' | 'ted' | 'boleto' | 'gateway_transfer'>('pix');

  // Planos SaaS privados
  const [planName, setPlanName] = useState('');
  const [planSlug, setPlanSlug] = useState('');
  const [planDesc, setPlanDesc] = useState('');
  const [planMonthly, setPlanMonthly] = useState('499');
  const [planAnnual, setPlanAnnual] = useState('4990');
  const [planTrial, setPlanTrial] = useState('14');
  const [planUsers, setPlanUsers] = useState('10');
  const [planQuotes, setPlanQuotes] = useState('1000');
  const [planPartners, setPlanPartners] = useState('25');

  // Cupom + Novo Assinante
  const [cpnCode, setCpnCode] = useState('');
  const [cpnType, setCpnType] = useState<'percentage' | 'fixed_cents'>('percentage');
  const [cpnVal, setCpnVal] = useState('15');

  const [subOrg, setSubOrg] = useState('');
  const [subEmail, setSubEmail] = useState('');
  const [subPlanId, setSubPlanId] = useState('');
  const [subCycle, setSubCycle] = useState<'monthly' | 'annual'>('monthly');
  const [subCoupon, setSubCoupon] = useState('');

  async function handleSaveAccount(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/payouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_account',
        holderName,
        holderCpfCnpj: holderDoc,
        accountType: accType,
        pixKeyType: accType === 'pix' ? pixType : null,
        pixKey: pixKey || null,
        bankName: bankName || null,
      }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Erro ao salvar conta.');
    onNotify('ok', 'Conta cadastrada com criptografia AES-256-GCM (pendente de validação de titularidade).');
    setHolderName('');
    setHolderDoc('');
    setPixKey('');
    await onReload();
  }

  async function handleVerifyTitularity(accountId: string, status: 'verified' | 'rejected') {
    const notes = window.prompt(`Observação da verificação de titularidade (${status}):`, 'CPF/CNPJ do titular validado contra dossiê.');
    if (!notes) return;
    const res = await fetch('/api/remuneration/payouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verify_titularity', accountId, status, notes }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Erro ao validar titularidade.');
    onNotify('ok', `Titularidade atualizada para ${status}.`);
    await onReload();
  }

  async function handleRequestPayout(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/payouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'request_payout',
        financialAccountId: reqAccountId,
        amountReais: Number(reqAmount),
        paymentMethod: reqMethod,
      }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Falha ao solicitar repasse.');
    onNotify('ok', `Solicitação de repasse ${j.requestCode} criada (somente será marcada como paga após conciliação verificável).`);
    setReqAmount('');
    await onReload();
  }

  async function handlePayoutAction(
    payoutRequestId: string,
    action: 'approve' | 'schedule' | 'reject' | 'mark_failed' | 'reconcile_payment' | 'reverse'
  ) {
    let bankReference: string | undefined;
    if (action === 'reconcile_payment') {
      const ref = window.prompt('Informe o comprovante/EndToEndId bancário ou ID verificável do provedor:');
      if (!ref || ref.trim().length < 4) return;
      bankReference = ref.trim();
    }
    const reason = window.prompt('Informe a justificativa ou referência para auditoria:', `Ação ${action} executada pela tesouraria`);
    if (!reason || reason.trim().length < 3) return;
    const res = await fetch('/api/remuneration/payouts', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payoutRequestId, action, bankReference, reason: reason.trim() }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Erro ao movimentar repasse.');
    onNotify('ok', `Repasse atualizado para "${j.status}".`);
    await onReload();
  }

  if (mode === 'payouts') {
    return (
      <div className="space-y-6 text-xs">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 protege-card p-6 space-y-3">
            <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
              <Landmark className="w-4 h-4 text-[#155EEF]" /> 9. Repasses, Aprovação e Conciliação Bancária ({payoutsData.requests.length})
            </h2>
            <p className="text-slate-600">
              Nenhum pagamento é simulado como concluído: o status <strong>paid</strong> só é gravado mediante código bancário/comprovante verificável em <code>payout_reconciliations</code>.
            </p>
            <div className="space-y-2.5 max-h-96 overflow-y-auto">
              {payoutsData.requests.length === 0 ? (
                <p className="text-slate-400 py-4 text-center">Nenhuma solicitação de repasse registrada.</p>
              ) : (
                payoutsData.requests.map((r) => (
                  <div key={r.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-extrabold text-[#0B1F3A]">{r.request_code}</span> —{' '}
                        <strong className="text-[#155EEF] tabular-nums">{formatBRL(r.requested_amount_cents)}</strong> ({r.payment_method.toUpperCase()})
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          r.status === 'paid'
                            ? 'bg-emerald-100 text-emerald-800'
                            : ['failed', 'rejected', 'reversed'].includes(r.status)
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Titular: <strong>{r.holder_name}</strong> ({r.account_type} {r.pix_key_masked || r.bank_name || ''}) • Titularidade: <strong>{r.titularity_status}</strong>
                      {r.receipt_reference ? ` • Comprovante: ${r.receipt_reference}` : ''}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {r.status === 'requested' && (
                        <button type="button" onClick={() => handlePayoutAction(r.id, 'approve')} className="px-2.5 py-1 rounded-lg bg-[#155EEF] text-white font-semibold">
                          Aprovar
                        </button>
                      )}
                      {['requested', 'approved'].includes(r.status) && (
                        <button type="button" onClick={() => handlePayoutAction(r.id, 'schedule')} className="px-2.5 py-1 rounded-lg bg-slate-700 text-white font-semibold">
                          Agendar
                        </button>
                      )}
                      {['approved', 'scheduled', 'processing'].includes(r.status) && (
                        <button type="button" onClick={() => handlePayoutAction(r.id, 'reconcile_payment')} className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-semibold">
                          Conciliar & Confirmar Pago
                        </button>
                      )}
                      {r.status !== 'paid' && r.status !== 'rejected' && (
                        <button type="button" onClick={() => handlePayoutAction(r.id, 'mark_failed')} className="px-2.5 py-1 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 font-semibold">
                          Registrar Falha
                        </button>
                      )}
                      {r.status === 'paid' && (
                        <button type="button" onClick={() => handlePayoutAction(r.id, 'reverse')} className="px-2.5 py-1 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 font-semibold">
                          Estornar
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <form onSubmit={handleSaveAccount} className="protege-card p-5 space-y-2">
              <h3 className="text-sm font-extrabold text-[#0B1F3A]">Cadastrar Conta Bancária / PIX (AES-256-GCM)</h3>
              <input required value={holderName} onChange={(e) => setHolderName(e.target.value)} placeholder="Titular da conta *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              <div className="grid grid-cols-2 gap-2">
                <input required value={holderDoc} onChange={(e) => setHolderDoc(e.target.value)} placeholder="CPF/CNPJ titular *" className="px-3 py-2 rounded-xl border border-slate-300" />
                <select value={accType} onChange={(e) => setAccType(e.target.value as typeof accType)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                  <option value="pix">Chave PIX</option>
                  <option value="corrente">Conta Corrente</option>
                  <option value="pagamento">Conta Pagamento</option>
                </select>
              </div>
              {accType === 'pix' ? (
                <div className="grid grid-cols-2 gap-2">
                  <select value={pixType} onChange={(e) => setPixType(e.target.value as typeof pixType)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                    <option value="cnpj">CNPJ</option>
                    <option value="cpf">CPF</option>
                    <option value="email">E-mail</option>
                    <option value="telefone">Telefone</option>
                    <option value="aleatoria">Aleatória</option>
                  </select>
                  <input value={pixKey} onChange={(e) => setPixKey(e.target.value)} placeholder="Chave PIX" className="px-3 py-2 rounded-xl border border-slate-300" />
                </div>
              ) : (
                <input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="Instituição bancária" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              )}
              <button type="submit" className="w-full py-2 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]">
                Salvar Conta Criptografada
              </button>
            </form>

            <form onSubmit={handleRequestPayout} className="protege-card p-5 space-y-2">
              <h3 className="text-sm font-extrabold text-[#0B1F3A]">Nova Solicitação de Repasse</h3>
              <select required value={reqAccountId} onChange={(e) => setReqAccountId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="">Selecione conta cadastrada *</option>
                {payoutsData.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.holder_name} ({a.titularity_status})
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input required type="number" step="0.01" value={reqAmount} onChange={(e) => setReqAmount(e.target.value)} placeholder="Valor (R$) *" className="px-3 py-2 rounded-xl border border-slate-300" />
                <select value={reqMethod} onChange={(e) => setReqMethod(e.target.value as typeof reqMethod)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                  <option value="pix">PIX</option>
                  <option value="ted">TED</option>
                  <option value="gateway_transfer">Gateway Oficial</option>
                </select>
              </div>
              <button type="submit" className="w-full py-2 rounded-xl bg-[#0D9488] text-white font-semibold hover:bg-teal-700">
                Solicitar Repasse
              </button>
            </form>
          </div>
        </div>

        {/* Contas & Validação de Titularidade + Conciliações */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="protege-card p-5 space-y-2">
            <h3 className="text-sm font-extrabold text-[#0B1F3A]">Contas Cadastradas e Validação de Titularidade ({payoutsData.accounts.length})</h3>
            {payoutsData.accounts.map((a) => (
              <div key={a.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-[#0B1F3A]">{a.holder_name} ({a.holder_cpf_cnpj})</p>
                  <p className="text-[11px] text-slate-500">
                    {a.account_type.toUpperCase()} {a.pix_key_masked || a.bank_name || ''} • Status: <strong>{a.titularity_status}</strong>
                  </p>
                </div>
                {a.titularity_status === 'pending' && (
                  <div className="flex gap-1">
                    <button type="button" onClick={() => handleVerifyTitularity(a.id, 'verified')} className="px-2 py-1 rounded bg-emerald-700 text-white font-semibold inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Validar
                    </button>
                    <button type="button" onClick={() => handleVerifyTitularity(a.id, 'rejected')} className="px-2 py-1 rounded bg-rose-700 text-white font-semibold inline-flex items-center gap-1">
                      <XCircle className="w-3 h-3" /> Rejeitar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="protege-card p-5 space-y-2">
            <h3 className="text-sm font-extrabold text-[#0B1F3A]">Conciliações Bancárias Registradas ({payoutsData.reconciliations.length})</h3>
            {payoutsData.reconciliations.length === 0 ? (
              <p className="text-slate-400">Nenhuma conciliação registrada ainda.</p>
            ) : (
              payoutsData.reconciliations.map((rec) => (
                <div key={rec.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#0B1F3A]">{rec.request_code} — Ref: {rec.bank_reference}</p>
                    <p className="text-[11px] text-slate-500">
                      Conciliado: {formatBRL(rec.reconciled_amount_cents)} • Divergência: {formatBRL(rec.divergence_cents)} • {formatDateBR(rec.statement_date)}
                    </p>
                  </div>
                  <span className={`px-2 py-0.5 h-fit rounded-full text-[10px] font-bold ${rec.status === 'reconciled' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                    {rec.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    );
  }

  // ===== SUBMENU 18: PLANOS DE ASSINATURA SAAS (ESTRITAMENTE PRIVADO — SEÇÃO 10) =====
  const s = saasData || { publicationMode: 'in_preparation', metrics: {}, gateways: {}, plans: [], coupons: [], subscriptions: [], billingEvents: [] };

  async function handleSetPubMode(publicationMode: string) {
    const res = await fetch('/api/remuneration/saas', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'set_publication_mode',
        publicationMode,
        reason: `Alteração do controle de publicação SaaS para ${publicationMode}`,
      }),
    });
    if (res.ok) {
      onNotify('ok', `Controle de publicação SaaS atualizado para "${publicationMode}".`);
      await onReload();
    }
  }

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/saas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_plan',
        name: planName,
        slug: planSlug.toLowerCase(),
        internalDescription: planDesc,
        monthlyPriceReais: Number(planMonthly),
        annualPriceReais: Number(planAnnual),
        trialDays: Number(planTrial),
        maxUsers: Number(planUsers),
        maxQuotesMonthly: Number(planQuotes),
        maxPartners: Number(planPartners),
        status: 'draft',
      }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Erro ao criar plano SaaS.');
    onNotify('ok', 'Plano SaaS criado em rascunho privado (invisível na landing page pública).');
    setPlanName('');
    setPlanSlug('');
    setPlanDesc('');
    await onReload();
  }

  async function handleDuplicatePlan(sourcePlanId: string, baseName: string) {
    const newName = window.prompt('Nome do plano duplicado:', `${baseName} Cópia`);
    if (!newName) return;
    const newSlug = newName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const res = await fetch('/api/remuneration/saas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'duplicate_plan', sourcePlanId, newName, newSlug }),
    });
    if (res.ok) {
      onNotify('ok', 'Plano duplicado com sucesso em modo rascunho.');
      await onReload();
    }
  }

  async function handlePlanStatus(planId: string, status: 'draft' | 'active' | 'archived') {
    const res = await fetch('/api/remuneration/saas', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_plan', planId, status }),
    });
    if (res.ok) {
      onNotify('ok', `Status interno do plano atualizado para ${status}.`);
      await onReload();
    }
  }

  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/saas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_coupon',
        code: cpnCode.toUpperCase(),
        discountType: cpnType,
        discountValue: Number(cpnVal),
      }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Erro ao criar cupom.');
    onNotify('ok', `Cupom ${cpnCode.toUpperCase()} criado.`);
    setCpnCode('');
    await onReload();
  }

  async function handleCreateSub(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/saas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_subscription',
        subscriberOrganizationName: subOrg,
        subscriberEmail: subEmail,
        planId: subPlanId,
        billingCycle: subCycle,
        couponCode: subCoupon || null,
        gatewayProvider: 'none',
        startTrial: true,
      }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Erro ao criar assinatura.');
    onNotify('ok', `Assinatura criada (${j.status}) — cobrança externa marcada como awaiting_gateway até credenciamento Stripe/Mercado Pago.`);
    setSubOrg('');
    setSubEmail('');
    setSubCoupon('');
    await onReload();
  }

  async function handleSubStatus(subscriptionId: string, status: 'active' | 'suspended' | 'cancelled' | 'past_due') {
    const reason = window.prompt('Motivo da alteração da assinatura:', `Atualização administrativa para ${status}`);
    if (!reason) return;
    const res = await fetch('/api/remuneration/saas', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_subscription', subscriptionId, status, reason }),
    });
    if (res.ok) {
      onNotify('ok', `Assinatura atualizada para ${status}.`);
      await onReload();
    }
  }

  return (
    <div className="space-y-6 text-xs">
      {/* Banner Privacidade Absoluta SaaS */}
      <div className="p-4 rounded-xl bg-[#0B1F3A] text-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Lock className="w-4 h-4 text-[#14B8A6] shrink-0 mt-0.5" />
          <div>
            <p className="font-extrabold text-sm">18. PLANOS E ASSINATURAS SAAS — AMBIENTE ESTRITAMENTE PRIVADO</p>
            <p className="text-slate-300 text-[11px]">
              Invisível na landing page pública. Gateways preparados (<code>/api/webhooks/billing/stripe</code> e <code>/mercado_pago</code>):{' '}
              Stripe <strong>{s.gateways?.stripeConfigured ? 'Configurado' : 'Aguard. credenciais'}</strong> • Mercado Pago{' '}
              <strong>{s.gateways?.mercadoPagoConfigured ? 'Configurado' : 'Aguard. credenciais'}</strong>.
            </p>
          </div>
        </div>
        <select
          aria-label="Controle de publicação SaaS"
          value={s.publicationMode}
          onChange={(e) => handleSetPubMode(e.target.value)}
          className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-white font-semibold"
        >
          <option value="in_preparation">Publicação: Em preparação (Padrão)</option>
          <option value="admin_only">Somente administradores</option>
          <option value="invited_clients">Clientes convidados</option>
          <option value="published">Publicado comercialmente</option>
        </select>
      </div>

      {/* KPIs MRR / ARR */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          { label: 'MRR Ativo', val: formatBRL(s.metrics?.mrrCents || 0), tone: 'text-emerald-700' },
          { label: 'ARR Projetado', val: formatBRL(s.metrics?.arrCents || 0), tone: 'text-[#0B1F3A]' },
          { label: 'Assinaturas Ativas', val: s.metrics?.activeSubs || 0, tone: 'text-[#155EEF]' },
          { label: 'Em Avaliação (Trial)', val: s.metrics?.trialingSubs || 0, tone: 'text-amber-700' },
          { label: 'Inadimplentes (Past Due)', val: s.metrics?.pastDueSubs || 0, tone: 'text-rose-700' },
        ].map((k) => (
          <div key={k.label} className="protege-card p-4">
            <p className="text-[11px] text-slate-500 font-semibold">{k.label}</p>
            <p className={`text-xl font-extrabold tabular-nums mt-1 ${k.tone}`}>{k.val}</p>
          </div>
        ))}
      </div>

      {/* Catálogo Interno de Planos + Criar Plano */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 protege-card p-6 space-y-3">
          <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-[#155EEF]" /> Planos Configurados ({(s.plans || []).length})
          </h3>
          <div className="space-y-2.5">
            {(s.plans || []).map((pl: AnyRow) => (
              <div key={pl.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-extrabold text-[#0B1F3A]">
                    {pl.name} <span className="font-mono text-[11px] text-slate-400">({pl.slug})</span>
                  </p>
                  <p className="text-[11px] text-slate-600">{pl.internal_description}</p>
                  <p className="text-[11px] text-slate-700 mt-1">
                    Mensal: <strong>{formatBRL(pl.monthly_price_cents)}</strong> • Anual: <strong>{formatBRL(pl.annual_price_cents)}</strong> • Trial: {pl.trial_days}d • Limites: {pl.max_users} usu. / {pl.max_quotes_monthly} cot./mês / {pl.max_partners} parc. / {pl.max_storage_mb}MB
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${pl.status === 'active' ? 'bg-emerald-100 text-emerald-800' : pl.status === 'archived' ? 'bg-slate-200 text-slate-600' : 'bg-amber-100 text-amber-900'}`}>
                    {pl.status}
                  </span>
                  <button type="button" onClick={() => handleDuplicatePlan(pl.id, pl.name)} className="px-2 py-1 rounded border border-slate-300 bg-white font-semibold inline-flex items-center gap-1">
                    <Copy className="w-3 h-3" /> Duplicar
                  </button>
                  {pl.status !== 'active' && (
                    <button type="button" onClick={() => handlePlanStatus(pl.id, 'active')} className="px-2 py-1 rounded bg-emerald-700 text-white font-semibold">
                      Ativar
                    </button>
                  )}
                  {pl.status !== 'archived' && (
                    <button type="button" onClick={() => handlePlanStatus(pl.id, 'archived')} className="px-2 py-1 rounded border border-slate-300 text-slate-600 font-semibold">
                      Arquivar
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <form onSubmit={handleCreatePlan} className="lg:col-span-5 protege-card p-6 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#0B1F3A]">Criar Plano SaaS Personalizado</h3>
          <div className="grid grid-cols-2 gap-2">
            <input required value={planName} onChange={(e) => setPlanName(e.target.value)} placeholder="Nome do plano *" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input required value={planSlug} onChange={(e) => setPlanSlug(e.target.value)} placeholder="Slug (ex.: scale-pro) *" className="px-3 py-2 rounded-xl border border-slate-300" />
          </div>
          <input value={planDesc} onChange={(e) => setPlanDesc(e.target.value)} placeholder="Descrição interna (privada)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <div className="grid grid-cols-3 gap-2">
            <input type="number" value={planMonthly} onChange={(e) => setPlanMonthly(e.target.value)} placeholder="Mensal R$" className="px-2.5 py-2 rounded-xl border border-slate-300" />
            <input type="number" value={planAnnual} onChange={(e) => setPlanAnnual(e.target.value)} placeholder="Anual R$" className="px-2.5 py-2 rounded-xl border border-slate-300" />
            <input type="number" value={planTrial} onChange={(e) => setPlanTrial(e.target.value)} placeholder="Trial dias" className="px-2.5 py-2 rounded-xl border border-slate-300" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <input type="number" value={planUsers} onChange={(e) => setPlanUsers(e.target.value)} placeholder="Max usu." className="px-2.5 py-2 rounded-xl border border-slate-300" />
            <input type="number" value={planQuotes} onChange={(e) => setPlanQuotes(e.target.value)} placeholder="Max cot." className="px-2.5 py-2 rounded-xl border border-slate-300" />
            <input type="number" value={planPartners} onChange={(e) => setPlanPartners(e.target.value)} placeholder="Max parc." className="px-2.5 py-2 rounded-xl border border-slate-300" />
          </div>
          <button type="submit" className="w-full py-2.5 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]">
            Criar Plano Privado (Rascunho)
          </button>
        </form>
      </div>

      {/* Assinantes + Cupons + Webhooks */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 protege-card p-6 space-y-3">
          <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
            <CreditCard className="w-4 h-4 text-[#0D9488]" /> Assinantes & Controle de Limites ({(s.subscriptions || []).length})
          </h3>
          {(s.subscriptions || []).length === 0 ? (
            <p className="text-slate-400">Nenhum assinante SaaS cadastrado ainda.</p>
          ) : (
            (s.subscriptions || []).map((sub: AnyRow) => (
              <div key={sub.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap justify-between gap-2">
                <div>
                  <p className="font-bold text-[#0B1F3A]">
                    {sub.subscriber_organization_name} — <span className="text-[#155EEF]">{sub.plan_name}</span> ({sub.billing_cycle})
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {sub.subscriber_email} • Valor efetivo: <strong>{formatBRL(sub.effective_amount_cents)}</strong> • Uso: {sub.usage_users}/{sub.max_users} usu., {sub.usage_quotes_month}/{sub.max_quotes_monthly} cot.
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${sub.status === 'active' ? 'bg-emerald-100 text-emerald-800' : sub.status === 'past_due' || sub.status === 'cancelled' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>
                    {sub.status}
                  </span>
                  {sub.status !== 'suspended' && sub.status !== 'cancelled' && (
                    <button type="button" onClick={() => handleSubStatus(sub.id, 'suspended')} className="px-2 py-1 rounded bg-amber-100 text-amber-900 font-semibold">
                      Suspender
                    </button>
                  )}
                  {sub.status !== 'cancelled' && (
                    <button type="button" onClick={() => handleSubStatus(sub.id, 'cancelled')} className="px-2 py-1 rounded bg-rose-100 text-rose-800 font-semibold">
                      Cancelar
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
          {(s.billingEvents || []).length > 0 && (
            <div className="pt-3 border-t border-slate-200 space-y-1">
              <p className="font-bold text-slate-600">Webhooks de Cobrança Recebidos:</p>
              {(s.billingEvents || []).slice(0, 6).map((ev: AnyRow) => (
                <p key={ev.id} className="text-[11px] font-mono text-slate-500">
                  [{ev.gateway_provider}] {ev.event_type} ({ev.external_event_id}) — {formatDateTimeBR(ev.received_at)}
                </p>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-4">
          <form onSubmit={handleCreateSub} className="protege-card p-5 space-y-2">
            <h3 className="text-sm font-extrabold text-[#0B1F3A]">Cadastrar Assinante SaaS</h3>
            <input required value={subOrg} onChange={(e) => setSubOrg(e.target.value)} placeholder="Organização / Corretora assinante *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <input required type="email" value={subEmail} onChange={(e) => setSubEmail(e.target.value)} placeholder="E-mail financeiro *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <select required value={subPlanId} onChange={(e) => setSubPlanId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
              <option value="">Selecione plano *</option>
              {(s.plans || []).map((pl: AnyRow) => (
                <option key={pl.id} value={pl.id}>{pl.name} ({formatBRL(pl.monthly_price_cents)}/mês)</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select value={subCycle} onChange={(e) => setSubCycle(e.target.value as 'monthly' | 'annual')} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="monthly">Ciclo Mensal</option>
                <option value="annual">Ciclo Anual</option>
              </select>
              <input value={subCoupon} onChange={(e) => setSubCoupon(e.target.value)} placeholder="Cupom (opcional)" className="px-3 py-2 rounded-xl border border-slate-300" />
            </div>
            <button type="submit" className="w-full py-2 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
              Criar Assinatura Privada
            </button>
          </form>

          <form onSubmit={handleCreateCoupon} className="protege-card p-5 space-y-2">
            <h3 className="text-sm font-extrabold text-[#0B1F3A]">Criar Cupom / Desconto SaaS</h3>
            <div className="grid grid-cols-3 gap-2">
              <input required value={cpnCode} onChange={(e) => setCpnCode(e.target.value)} placeholder="CÓDIGO *" className="px-2.5 py-2 rounded-xl border border-slate-300 uppercase" />
              <select value={cpnType} onChange={(e) => setCpnType(e.target.value as 'percentage' | 'fixed_cents')} className="px-2 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="percentage">% Desc.</option>
                <option value="fixed_cents">Centavos</option>
              </select>
              <input required type="number" value={cpnVal} onChange={(e) => setCpnVal(e.target.value)} placeholder="Valor" className="px-2.5 py-2 rounded-xl border border-slate-300" />
            </div>
            <button type="submit" className="w-full py-2 rounded-xl bg-[#0D9488] text-white font-semibold">
              Salvar Cupom
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
