'use client';

import { useEffect, useState } from 'react';
import { FileSignature, FileDown, Landmark, CheckCircle2, XCircle, ShieldCheck, DollarSign } from 'lucide-react';
import { formatBRL, formatDateBR } from '@/lib/format';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;

/**
 * Painel Financeiro e Contratual Individual (Seção 7):
 * Embutido no Portal do Corretor (/vendedor) e no Portal do Parceiro (/parceiro).
 * Exibe estritamente os dados do próprio participante sob PostgreSQL FORCE RLS.
 */
export function ParticipantFinancialPanel({
  roleTitle,
  onNotify,
}: {
  roleTitle: 'Parceiro' | 'Corretor / Consultor';
  onNotify: (type: 'ok' | 'err', text: string) => void;
}) {
  const [data, setData] = useState<AnyRow | null>(null);
  const [loading, setLoading] = useState(true);

  // Aceite eletrônico de contrato (caixas NUNCA pré-marcadas — Seção 5 Etapa 4)
  const [openContractId, setOpenContractId] = useState<string | null>(null);
  const [readConfirmed, setReadConfirmed] = useState(false);
  const [agreementDeclared, setAgreementDeclared] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [submittingContract, setSubmittingContract] = useState(false);

  // Conta bancária/PIX + solicitação de repasse
  const [holderName, setHolderName] = useState('');
  const [holderDoc, setHolderDoc] = useState('');
  const [pixKey, setPixKey] = useState('');
  const [payoutAccId, setPayoutAccId] = useState('');
  const [payoutVal, setPayoutVal] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await fetch('/api/remuneration/portal-summary');
      if (res.ok) {
        const j = await res.json();
        setData(j);
        if (j.accounts?.[0]) setPayoutAccId((prev) => prev || j.accounts[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/remuneration/portal-summary');
        if (res.ok && active) {
          const j = await res.json();
          setData(j);
          if (j.accounts?.[0]) setPayoutAccId((prev) => prev || j.accounts[0].id);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleContractDecision(contractId: string, decision: 'accepted' | 'rejected') {
    setSubmittingContract(true);
    try {
      const res = await fetch(`/api/remuneration/contracts/${contractId}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          readConfirmed: decision === 'accepted' ? readConfirmed : false,
          agreementDeclared: decision === 'accepted' ? agreementDeclared : false,
          password: reauthPassword,
          rejectionReason: decision === 'rejected' ? rejectionReason : null,
        }),
      });
      const j = await res.json();
      if (!res.ok) {
        onNotify('err', j.error || 'Falha ao registrar decisão contratual.');
        return;
      }
      onNotify(
        'ok',
        decision === 'accepted'
          ? 'Contrato aceito eletronicamente com evidência criptográfica e PDF assinado disponível!'
          : 'Recusa contratual registrada e auditada.'
      );
      setOpenContractId(null);
      setReadConfirmed(false);
      setAgreementDeclared(false);
      setReauthPassword('');
      setRejectionReason('');
      await load();
    } finally {
      setSubmittingContract(false);
    }
  }

  async function handleSaveAccount(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/payouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_account',
        holderName,
        holderCpfCnpj: holderDoc,
        accountType: 'pix',
        pixKeyType: 'cnpj',
        pixKey,
      }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Erro ao salvar conta.');
    onNotify('ok', 'Dados de recebimento salvos com criptografia AES-256-GCM (aguardando validação de titularidade).');
    setHolderName('');
    setHolderDoc('');
    setPixKey('');
    await load();
  }

  async function handleRequestPayout(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/payouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'request_payout',
        financialAccountId: payoutAccId,
        amountReais: Number(payoutVal),
        paymentMethod: 'pix',
      }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Falha ao solicitar repasse.');
    onNotify('ok', `Solicitação de repasse ${j.requestCode} protocolada.`);
    setPayoutVal('');
    await load();
  }

  if (loading && !data) {
    return (
      <div className="protege-card p-8 text-center text-xs text-slate-500">
        Carregando seu Painel Financeiro e Contratos de Adesão...
      </div>
    );
  }

  const s = data?.summary || {};
  const contracts: AnyRow[] = data?.contracts || [];
  const rules: AnyRow[] = data?.rules || [];
  const calculations: AnyRow[] = data?.calculations || [];
  const accounts: AnyRow[] = data?.accounts || [];
  const payouts: AnyRow[] = data?.payouts || [];

  return (
    <div className="space-y-6 text-xs">
      {/* KPIs Individuais (Isolados por RLS) */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {[
          { label: 'Prevista / Calculada', val: formatBRL(s.previstaCents || 0), tone: 'text-amber-700' },
          { label: 'Aprovada / Faturada', val: formatBRL(s.aprovadaCents || 0), tone: 'text-[#155EEF]' },
          { label: 'Recebida', val: formatBRL(s.recebidaCents || 0), tone: 'text-teal-700' },
          { label: 'Disponível p/ Repasse', val: formatBRL(s.disponivelCents || 0), tone: 'text-emerald-700' },
          { label: 'Paga / Liquidada', val: formatBRL(s.pagaCents || 0), tone: 'text-[#0B1F3A]' },
          { label: 'Estornada', val: formatBRL(s.estornadaCents || 0), tone: 'text-rose-700' },
        ].map((k) => (
          <div key={k.label} className="protege-card p-4">
            <p className="text-[11px] text-slate-500 font-semibold">{k.label}</p>
            <p className={`text-lg font-extrabold tabular-nums mt-1 ${k.tone}`}>{k.val}</p>
          </div>
        ))}
      </div>

      {/* Contratos de Adesão e Aceite Eletrônico (Etapas 4 e 5) */}
      <div className="protege-card p-6 space-y-3">
        <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
          <FileSignature className="w-4 h-4 text-[#155EEF]" /> Contratos de Adesão e Aceite Eletrônico ({roleTitle})
        </h2>
        {contracts.length === 0 ? (
          <p className="text-slate-500">
            Nenhum contrato comercial dinâmico vinculado ainda. Assim que a administração concluir a análise cadastral, seu contrato aparecerá aqui para leitura, download em PDF e aceite eletrônico.
          </p>
        ) : (
          contracts.map((c) => {
            const needsAction = ['pending_acceptance', 'reacceptance_required'].includes(c.status);
            const isOpen = openContractId === c.id;
            return (
              <div key={c.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-extrabold text-[#0B1F3A]">
                      {c.contract_code} (v{c.version_number}) — {c.template_title}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Vigência: {formatDateBR(c.valid_from)} até {formatDateBR(c.valid_until)} • SHA-256: <span className="font-mono">{String(c.document_sha256).slice(0, 16)}...</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                        c.status === 'active'
                          ? 'bg-emerald-100 text-emerald-800'
                          : needsAction
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {c.status}
                    </span>
                    <a
                      href={`/api/remuneration/contracts/${c.id}/pdf`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-semibold text-[#0B1F3A]"
                    >
                      <FileDown className="w-3 h-3" /> Baixar PDF
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenContractId(isOpen ? null : c.id);
                        setReadConfirmed(false);
                        setAgreementDeclared(false);
                        setReauthPassword('');
                      }}
                      className="px-3 py-1 rounded-lg bg-[#155EEF] text-white font-semibold"
                    >
                      {isOpen ? 'Fechar' : needsAction ? 'Ler e Aceitar Contrato' : 'Visualizar Contrato'}
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="space-y-3 pt-2 border-t border-slate-200">
                    <pre className="whitespace-pre-wrap font-sans text-[11px] bg-white border border-slate-200 rounded-xl p-4 max-h-64 overflow-y-auto leading-relaxed text-slate-700">
                      {c.rendered_body}
                    </pre>
                    {needsAction && (
                      <div className="p-4 rounded-xl bg-white border border-[#155EEF]/30 space-y-2.5">
                        <p className="font-bold text-[#0B1F3A] flex items-center gap-1.5">
                          <ShieldCheck className="w-4 h-4 text-[#0D9488]" /> Assinatura Eletrônica Autenticada (Caixas desmarcadas por padrão)
                        </p>
                        <label className="flex items-start gap-2 cursor-pointer">
                          <input type="checkbox" checked={readConfirmed} onChange={(e) => setReadConfirmed(e.target.checked)} className="mt-0.5" />
                          <span>Confirmo que realizei a leitura integral deste contrato de adesão e de suas condições comerciais.</span>
                        </label>
                        <label className="flex items-start gap-2 cursor-pointer">
                          <input type="checkbox" checked={agreementDeclared} onChange={(e) => setAgreementDeclared(e.target.checked)} className="mt-0.5" />
                          <span>Declaro minha concordância expressa com todas as cláusulas, base de cálculo, prazos e regras de estorno.</span>
                        </label>
                        <input
                          type="password"
                          value={reauthPassword}
                          onChange={(e) => setReauthPassword(e.target.value)}
                          placeholder="Confirme sua senha atual para validar sua identidade *"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300"
                        />
                        <input
                          value={rejectionReason}
                          onChange={(e) => setRejectionReason(e.target.value)}
                          placeholder="Se desejar recusar, informe o motivo (mín. 5 caracteres)"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={submittingContract || !readConfirmed || !agreementDeclared || reauthPassword.length < 6}
                            onClick={() => handleContractDecision(c.id, 'accepted')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 text-white font-semibold disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Aceitar Eletronicamente
                          </button>
                          <button
                            type="button"
                            disabled={submittingContract || reauthPassword.length < 6 || rejectionReason.trim().length < 5}
                            onClick={() => handleContractDecision(c.id, 'rejected')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-700 text-white font-semibold disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Recusar Contrato
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Regras Aplicáveis & Extrato de Cálculos do Revenue Engine */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="protege-card p-6 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
            <DollarSign className="w-4 h-4 text-[#0D9488]" /> Condições Comerciais Aplicáveis ({rules.length})
          </h3>
          {rules.length === 0 ? (
            <p className="text-slate-400">Regras individuais vinculadas ao seu perfil aparecerão aqui após publicação.</p>
          ) : (
            rules.map((r) => (
              <div key={r.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <p className="font-bold text-[#0B1F3A]">{r.name} (v{r.current_version})</p>
                <p className="text-[11px] text-slate-600">
                  Modelo: {r.model_code} • Base: {r.calculation_base} • {r.percentage_rate ? `${r.percentage_rate}%` : ''} {r.fixed_amount_cents ? formatBRL(r.fixed_amount_cents) : ''}
                </p>
              </div>
            ))
          )}
        </div>

        <div className="protege-card p-6 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#0B1F3A]">Demonstrativo de Operações ({calculations.length})</h3>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {calculations.length === 0 ? (
              <p className="text-slate-400">Nenhum lançamento apurado pelo Revenue Engine no seu escopo.</p>
            ) : (
              calculations.map((c) => (
                <div key={c.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#0B1F3A]">{c.operation_key}</p>
                    <p className="text-[11px] text-slate-500">
                      Seu valor: <strong>{formatBRL(c.participant_amount_cents)}</strong> • Plataforma: {formatBRL(c.platform_amount_cents)}
                    </p>
                  </div>
                  <span className="px-2 py-0.5 h-fit rounded-full text-[10px] font-bold bg-slate-200 text-slate-800">{c.status}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Dados de Recebimento & Solicitação de Repasse */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleSaveAccount} className="protege-card p-6 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
            <Landmark className="w-4 h-4 text-[#155EEF]" /> Cadastrar Dados de Recebimento (PIX)
          </h3>
          <input required value={holderName} onChange={(e) => setHolderName(e.target.value)} placeholder="Titular da conta *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <div className="grid grid-cols-2 gap-2">
            <input required value={holderDoc} onChange={(e) => setHolderDoc(e.target.value)} placeholder="CPF/CNPJ do titular *" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input required value={pixKey} onChange={(e) => setPixKey(e.target.value)} placeholder="Chave PIX *" className="px-3 py-2 rounded-xl border border-slate-300" />
          </div>
          <button type="submit" className="w-full py-2 rounded-xl bg-[#0B1F3A] text-white font-semibold">
            Salvar Conta de Recebimento
          </button>
          {accounts.length > 0 && (
            <div className="pt-2 space-y-1">
              {accounts.map((a) => (
                <p key={a.id} className="text-[11px] text-slate-600">
                  • {a.holder_name} ({a.pix_key_masked}) — Titularidade: <strong>{a.titularity_status}</strong>
                </p>
              ))}
            </div>
          )}
        </form>

        <div className="protege-card p-6 space-y-3">
          <form onSubmit={handleRequestPayout} className="space-y-2">
            <h3 className="text-sm font-extrabold text-[#0B1F3A]">Solicitar Repasse de Saldo Disponível</h3>
            <div className="grid grid-cols-2 gap-2">
              <select required value={payoutAccId} onChange={(e) => setPayoutAccId(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="">Conta validada *</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.holder_name} ({a.titularity_status})</option>
                ))}
              </select>
              <input required type="number" step="0.01" value={payoutVal} onChange={(e) => setPayoutVal(e.target.value)} placeholder="Valor R$ *" className="px-3 py-2 rounded-xl border border-slate-300" />
            </div>
            <button type="submit" className="w-full py-2 rounded-xl bg-[#0D9488] text-white font-semibold">
              Protocolar Solicitação de Repasse
            </button>
          </form>
          <div className="space-y-1.5 pt-2 border-t border-slate-200 max-h-40 overflow-y-auto">
            {payouts.map((p) => (
              <div key={p.id} className="flex justify-between text-[11px]">
                <span>{p.request_code} — <strong>{formatBRL(p.requested_amount_cents)}</strong></span>
                <span className="font-bold text-slate-700">{p.status}{p.receipt_reference ? ` (${p.receipt_reference})` : ''}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
