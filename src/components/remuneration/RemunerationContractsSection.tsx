'use client';

import { useState } from 'react';
import { FileSignature, FileDown, CheckCircle2, XCircle, RefreshCw, ShieldAlert, Plus } from 'lucide-react';
import { formatDateBR, formatDateTimeBR } from '@/lib/format';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;

export function RemunerationContractsSection({
  mode,
  participants,
  contractsData,
  rules,
  partners,
  onNotify,
  onReload,
}: {
  mode: 'contracts' | 'acceptances';
  participants: AnyRow[];
  contractsData: {
    templates: AnyRow[];
    versions: AnyRow[];
    contracts: AnyRow[];
    acceptances: AnyRow[];
  };
  rules: AnyRow[];
  partners: AnyRow[];
  onNotify: (type: 'ok' | 'err', text: string) => void;
  onReload: () => Promise<void>;
}) {
  // Etapa 1: Cadastro de participante comercial
  const [pCat, setPCat] = useState('parceiro_comercial');
  const [pPartnerId, setPPartnerId] = useState('');
  const [pLegal, setPLegal] = useState('');
  const [pDoc, setPDoc] = useState('');
  const [pResp, setPResp] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pReg, setPReg] = useState('');

  // Etapa 3: Gerar contrato dinâmico
  const [genParticipantId, setGenParticipantId] = useState('');
  const [genTemplateId, setGenTemplateId] = useState('');
  const [genRuleId, setGenRuleId] = useState('');
  const [genDays, setGenDays] = useState('365');

  // Editor de nova versão / novo modelo
  const [tplCode, setTplCode] = useState('');
  const [tplTitle, setTplTitle] = useState('');
  const [tplCat, setTplCat] = useState('parceiro_comercial');
  const [tplClause1, setTplClause1] = useState(
    'CONTRATADA: PROTEGE+ Tecnologia. PARTICIPANTE: {{participant_name}} (CPF/CNPJ {{cpf_cnpj}}), responsável {{responsible_name}}.'
  );
  const [tplClause2, setTplClause2] = useState(
    'Remuneração contratual: {{remuneration_model_name}} — {{remuneration_summary}} sobre {{calculation_base_label}}.'
  );
  const [tplClause3, setTplClause3] = useState(
    'Vigência de {{valid_from}} a {{valid_until}}. Alterações exigem nova versão e novo aceite sem retroatividade.'
  );

  // Publicar nova versão de modelo existente
  const [verTemplateId, setVerTemplateId] = useState('');
  const [verChangeSummary, setVerChangeSummary] = useState('');
  const [verRemSummary, setVerRemSummary] = useState('');
  const [verFlagActive, setVerFlagActive] = useState(true);

  async function handleRegisterParticipant(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/participants', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        participantCategory: pCat,
        partnerId: pPartnerId || null,
        legalName: pLegal,
        cpfCnpj: pDoc,
        responsibleName: pResp,
        email: pEmail,
        professionalRegistry: pReg || null,
      }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Falha ao cadastrar participante.');
    onNotify('ok', 'Participante cadastrado na Etapa 1 (aguardando análise administrativa).');
    setPLegal('');
    setPDoc('');
    setPResp('');
    setPEmail('');
    setPReg('');
    await onReload();
  }

  async function handleReviewParticipant(participantId: string, decision: 'approve' | 'reject' | 'suspend') {
    const notes = window.prompt(
      `Parecer administrativo para ${decision === 'approve' ? 'APROVAR' : decision === 'reject' ? 'RECUSAR' : 'SUSPENDER'}:`,
      decision === 'approve' ? 'Cadastro, CNPJ e regularidade verificados; liberado para contrato de adesão.' : ''
    );
    if (!notes || notes.trim().length < 3) return;
    const res = await fetch('/api/remuneration/participants', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId, decision, reviewNotes: notes.trim() }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Erro ao analisar participante.');
    onNotify('ok', `Participante atualizado para "${j.onboardingStatus}".`);
    await onReload();
  }

  async function handleGenerateContract(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/contracts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'generate_contract',
        participantId: genParticipantId,
        templateId: genTemplateId,
        linkedRuleId: genRuleId || null,
        validityDays: Number(genDays),
      }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Falha ao gerar contrato.');
    onNotify('ok', `Contrato ${j.contractCode} gerado com PDF e SHA-256 (pendente de leitura e aceite eletrônico).`);
    await onReload();
  }

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/remuneration/contracts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_template',
        code: tplCode.toLowerCase(),
        title: tplTitle,
        participantCategory: tplCat,
        clauses: [
          { number: '1', title: 'Identificação das Partes e Objeto', body: tplClause1 },
          { number: '2', title: 'Modelo, Base de Cálculo e Remuneração', body: tplClause2 },
          { number: '3', title: 'Vigência, LGPD, Estornos e Alterações', body: tplClause3 },
        ],
        publishNow: true,
      }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Falha ao criar modelo contratual.');
    onNotify('ok', 'Modelo contratual criado e publicado na versão 1.');
    setTplCode('');
    setTplTitle('');
    await onReload();
  }

  async function handlePublishVersion(e: React.FormEvent) {
    e.preventDefault();
    const tpl = contractsData.templates.find((t) => t.id === verTemplateId);
    if (!tpl) return onNotify('err', 'Selecione um modelo.');
    const res = await fetch('/api/remuneration/contracts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'publish_version',
        templateId: verTemplateId,
        clauses: tpl.clauses || [],
        remunerationTermsSummary: verRemSummary || 'Condições atualizadas conforme nova versão publicada',
        changeSummary: verChangeSummary,
        requiresReacceptance: true,
        flagActiveContractsForReacceptance: verFlagActive,
      }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Falha ao publicar nova versão.');
    onNotify(
      'ok',
      `Versão v${j.versionNumber} publicada. ${j.flaggedForReacceptance || 0} contrato(s) marcado(s) para novo aceite sem retroatividade.`
    );
    setVerChangeSummary('');
    setVerRemSummary('');
    await onReload();
  }

  async function handleContractLifecycle(
    partnerContractId: string,
    action: 'request_reacceptance' | 'expire_contract' | 'revoke_contract'
  ) {
    const reason = window.prompt('Informe o motivo formal para trilha de auditoria financeira:');
    if (!reason || reason.trim().length < 5) return;
    const res = await fetch('/api/remuneration/contracts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, partnerContractId, reason: reason.trim() }),
    });
    const j = await res.json();
    if (!res.ok) return onNotify('err', j.error || 'Falha na operação contratual.');
    onNotify('ok', `Contrato atualizado para status "${j.contractStatus}".`);
    await onReload();
  }

  if (mode === 'acceptances') {
    return (
      <div className="protege-card p-6 space-y-4 text-xs">
        <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
          <FileSignature className="w-4 h-4 text-[#0D9488]" /> 15. Histórico Probatório de Aceites e Recusas Eletrônicas ({contractsData.acceptances.length})
        </h2>
        <p className="text-slate-600">
          Cada registro preserva participante, versão contratual, hash SHA-256 do documento lido, método de reautenticação, IP e data/hora exata.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Contrato / Versão</th>
                <th className="py-2 pr-3">Participante / Signatário</th>
                <th className="py-2 pr-3">Decisão</th>
                <th className="py-2 pr-3">Evidência (SHA-256 / Auth)</th>
                <th className="py-2 pr-3">IP & Data/Hora</th>
                <th className="py-2 text-right">PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {contractsData.acceptances.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400">
                    Nenhum aceite ou recusa registrado até o momento.
                  </td>
                </tr>
              ) : (
                contractsData.acceptances.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2.5 pr-3 font-mono font-bold text-[#0B1F3A]">
                      {a.contract_code} <span className="text-slate-500">v{a.version_number}</span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <p className="font-bold">{a.participant_name}</p>
                      <p className="text-[11px] text-slate-500">{a.accepted_by_name} ({a.accepted_by_email})</p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          a.decision === 'accepted' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {a.decision === 'accepted' ? 'ACEITO' : 'RECUSADO'}
                      </span>
                      {a.rejection_reason && <p className="text-[11px] text-rose-700 mt-0.5">{a.rejection_reason}</p>}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[10px] text-slate-600">
                      <p>Doc: {String(a.document_sha256).slice(0, 18)}...</p>
                      <p>Auth: {a.auth_method}</p>
                    </td>
                    <td className="py-2.5 pr-3 text-[11px] text-slate-600">
                      <p>{formatDateTimeBR(a.decided_at)}</p>
                      <p className="font-mono text-[10px] text-slate-400">{a.ip_address || 'IP interno'}</p>
                    </td>
                    <td className="py-2.5 text-right">
                      <a
                        href={`/api/remuneration/contracts/${a.partner_contract_id}/pdf`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 font-semibold text-[#0B1F3A] hover:bg-slate-50"
                      >
                        <FileDown className="w-3 h-3" /> PDF
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-xs">
      {/* Aviso jurídico obrigatório */}
      <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
        <p>
          <strong>Conformidade Jurídica (Seção 14):</strong> Todas as minutas dinâmicas possuem 18 cláusulas estruturadas e devem passar por validação de advogado especialista em Direito Securitário, Consórcios (BCB) e LGPD antes da operação comercial aberta. Nenhuma alteração contratual retroage sobre operações já concluídas.
        </p>
      </div>

      {/* Etapas 1 e 2: Participantes em Onboarding + Análise Administrativa */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 protege-card p-6 space-y-3">
          <h2 className="text-base font-extrabold text-[#0B1F3A]">
            Etapas 1 e 2 — Participantes Comerciais e Análise Administrativa ({participants.length})
          </h2>
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {participants.length === 0 ? (
              <p className="text-slate-400 py-4 text-center">Nenhum participante comercial cadastrado ainda.</p>
            ) : (
              participants.map((p) => (
                <div key={p.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#0B1F3A]">
                      {p.legal_name} <span className="font-normal text-slate-500">({p.participant_category})</span>
                    </p>
                    <p className="text-[11px] text-slate-500">
                      CPF/CNPJ: {p.cpf_cnpj} • Resp.: {p.responsible_name} ({p.email})
                      {p.professional_registry ? ` • Reg.: ${p.professional_registry}` : ''}
                    </p>
                    {p.latest_contract_code && (
                      <p className="text-[11px] text-[#155EEF] font-semibold mt-0.5">
                        Contrato: {p.latest_contract_code} ({p.latest_contract_status})
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        p.onboarding_status === 'active'
                          ? 'bg-emerald-100 text-emerald-800'
                          : p.onboarding_status === 'approved_awaiting_contract'
                            ? 'bg-blue-100 text-blue-800'
                            : p.onboarding_status === 'rejected'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {p.onboarding_status}
                    </span>
                    {p.onboarding_status === 'pending_review' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleReviewParticipant(p.id, 'approve')}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-700 text-white font-semibold"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Aprovar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReviewParticipant(p.id, 'reject')}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-700 text-white font-semibold"
                        >
                          <XCircle className="w-3 h-3" /> Recusar
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Form Cadastro Etapa 1 */}
        <form onSubmit={handleRegisterParticipant} className="lg:col-span-5 protege-card p-6 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-[#155EEF]" /> Cadastrar Participante (Etapa 1)
          </h3>
          <select value={pCat} onChange={(e) => setPCat(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
            <option value="parceiro_comercial">Parceiro Comercial</option>
            <option value="seguradora">Seguradora</option>
            <option value="administradora_consorcio">Administradora de Consórcio</option>
            <option value="corretora">Corretora</option>
            <option value="corretor">Corretor Habilitado SUSEP</option>
            <option value="fornecedor">Fornecedor</option>
            <option value="representante">Representante</option>
            <option value="correspondente">Correspondente</option>
          </select>
          <select value={pPartnerId} onChange={(e) => setPPartnerId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
            <option value="">Vincular a Parceiro já cadastrado (opcional)</option>
            {partners.map((pt) => (
              <option key={pt.id} value={pt.id}>{pt.name}</option>
            ))}
          </select>
          <input required value={pLegal} onChange={(e) => setPLegal(e.target.value)} placeholder="Razão social / Nome completo *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <div className="grid grid-cols-2 gap-2">
            <input required value={pDoc} onChange={(e) => setPDoc(e.target.value)} placeholder="CPF ou CNPJ *" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input value={pReg} onChange={(e) => setPReg(e.target.value)} placeholder="Registro SUSEP/BCB (se aplic.)" className="px-3 py-2 rounded-xl border border-slate-300" />
          </div>
          <input required value={pResp} onChange={(e) => setPResp(e.target.value)} placeholder="Responsável legal *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <input required type="email" value={pEmail} onChange={(e) => setPEmail(e.target.value)} placeholder="E-mail oficial *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <button type="submit" className="w-full py-2.5 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]">
            Submeter para Análise (Etapa 1)
          </button>
        </form>
      </div>

      {/* Etapa 3: Contratos Emitidos + Emissão de Novo Contrato */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 protege-card p-6 space-y-3">
          <h2 className="text-base font-extrabold text-[#0B1F3A]">
            14. Contratos de Adesão Emitidos ({contractsData.contracts.length})
          </h2>
          <div className="space-y-2.5 max-h-96 overflow-y-auto">
            {contractsData.contracts.length === 0 ? (
              <p className="text-slate-400 py-4 text-center">Nenhum contrato de adesão emitido ainda.</p>
            ) : (
              contractsData.contracts.map((c) => (
                <div key={c.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-extrabold text-[#0B1F3A]">{c.contract_code}</span>{' '}
                      <span className="text-slate-500">v{c.version_number}</span> — <strong>{c.participant_name}</strong>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        c.status === 'active'
                          ? 'bg-emerald-100 text-emerald-800'
                          : ['rejected', 'expired', 'revoked'].includes(c.status)
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {c.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Modelo: {c.template_title} • Regra: <strong>{c.rule_name || 'Anexo comercial'}</strong> • Vigência: {formatDateBR(c.valid_from)} até {formatDateBR(c.valid_until)}
                  </p>
                  <p className="font-mono text-[10px] text-slate-400">SHA-256: {c.document_sha256}</p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <a
                      href={`/api/remuneration/contracts/${c.id}/pdf`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0B1F3A] text-white font-semibold"
                    >
                      <FileDown className="w-3 h-3" /> Baixar PDF
                    </a>
                    <button
                      type="button"
                      onClick={() => handleContractLifecycle(c.id, 'request_reacceptance')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#155EEF] text-white font-semibold"
                    >
                      <RefreshCw className="w-3 h-3" /> Solicitar Novo Aceite
                    </button>
                    {c.status !== 'expired' && (
                      <button
                        type="button"
                        onClick={() => handleContractLifecycle(c.id, 'expire_contract')}
                        className="px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 font-semibold"
                      >
                        Expirar
                      </button>
                    )}
                    {c.status !== 'revoked' && (
                      <button
                        type="button"
                        onClick={() => handleContractLifecycle(c.id, 'revoke_contract')}
                        className="px-2.5 py-1 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 font-semibold"
                      >
                        Rescindir
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <form onSubmit={handleGenerateContract} className="lg:col-span-5 protege-card p-6 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#0B1F3A]">Emitir Contrato de Adesão (Etapa 3)</h3>
          <select required value={genParticipantId} onChange={(e) => setGenParticipantId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
            <option value="">Selecione participante aprovado *</option>
            {participants
              .filter((p) => ['approved_awaiting_contract', 'active'].includes(p.onboarding_status))
              .map((p) => (
                <option key={p.id} value={p.id}>{p.legal_name} ({p.onboarding_status})</option>
              ))}
          </select>
          <select required value={genTemplateId} onChange={(e) => setGenTemplateId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
            <option value="">Selecione modelo dinâmico publicado *</option>
            {contractsData.templates
              .filter((t) => t.status === 'published')
              .map((t) => (
                <option key={t.id} value={t.id}>{t.title} (v{t.current_version})</option>
              ))}
          </select>
          <select value={genRuleId} onChange={(e) => setGenRuleId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
            <option value="">Vincular regra de remuneração específica</option>
            {rules.map((r) => (
              <option key={r.id} value={r.id}>{r.name} [{r.rule_scope} • v{r.current_version}]</option>
            ))}
          </select>
          <input type="number" min={1} max={3650} value={genDays} onChange={(e) => setGenDays(e.target.value)} placeholder="Vigência em dias (ex.: 365)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <button type="submit" className="w-full py-2.5 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
            Gerar Contrato Dinâmico + PDF (SHA-256)
          </button>
        </form>
      </div>

      {/* Editor Dinâmico de Modelos & Publicação de Novas Versões (Seção 8) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleCreateTemplate} className="protege-card p-6 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#0B1F3A]">Editor de Modelos Contratuais — Criar Novo Modelo</h3>
          <div className="grid grid-cols-2 gap-2">
            <input required value={tplCode} onChange={(e) => setTplCode(e.target.value)} placeholder="Código único (ex.: acordo-vip-v1)" className="px-3 py-2 rounded-xl border border-slate-300" />
            <select value={tplCat} onChange={(e) => setTplCat(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
              <option value="parceiro_comercial">Parceiro Comercial</option>
              <option value="seguradora">Seguradora</option>
              <option value="administradora_consorcio">Administradora</option>
              <option value="corretor">Corretor</option>
              <option value="geral">Geral</option>
            </select>
          </div>
          <input required value={tplTitle} onChange={(e) => setTplTitle(e.target.value)} placeholder="Título formal do contrato *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <textarea rows={2} value={tplClause1} onChange={(e) => setTplClause1(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <textarea rows={2} value={tplClause2} onChange={(e) => setTplClause2(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <textarea rows={2} value={tplClause3} onChange={(e) => setTplClause3(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <button type="submit" className="w-full py-2 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]">
            Criar e Publicar Modelo Dinâmico
          </button>
        </form>

        <form onSubmit={handlePublishVersion} className="protege-card p-6 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#0B1F3A]">Publicar Nova Versão (Sem Alteração Silenciosa)</h3>
          <select required value={verTemplateId} onChange={(e) => setVerTemplateId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
            <option value="">Selecione o modelo existente *</option>
            {contractsData.templates.map((t) => (
              <option key={t.id} value={t.id}>{t.title} (atual: v{t.current_version})</option>
            ))}
          </select>
          <input required value={verChangeSummary} onChange={(e) => setVerChangeSummary(e.target.value)} placeholder="Resumo explícito das alterações materiais *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <input required value={verRemSummary} onChange={(e) => setVerRemSummary(e.target.value)} placeholder="Resumo atualizado das condições de remuneração *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
            <input type="checkbox" checked={verFlagActive} onChange={(e) => setVerFlagActive(e.target.checked)} />
            <span>Solicitar novo aceite nos contratos ativos vinculados (nunca retroage)</span>
          </label>
          <button type="submit" className="w-full py-2 rounded-xl bg-[#0D9488] text-white font-semibold hover:bg-teal-700">
            Publicar Nova Versão Auditada
          </button>
        </form>
      </div>
    </div>
  );
}
