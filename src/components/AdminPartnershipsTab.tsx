'use client';

import { useEffect, useState } from 'react';
import {
  Building2,
  Mail,
  CheckSquare,
  Calendar,
  Upload,
  Download,
  PlusCircle,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { formatDateBR, formatDateTimeBR } from '@/lib/format';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;

const STAGE_OPTIONS = [
  { code: 'prospectado', label: '1. Prospectado' },
  { code: 'primeiro_contato', label: '2. Primeiro contato' },
  { code: 'aguardando_retorno', label: '3. Aguardando retorno' },
  { code: 'em_negociacao', label: '4. Em negociação' },
  { code: 'documentacao_pendente', label: '5. Documentação pendente' },
  { code: 'em_homologacao', label: '6. Em homologação' },
  { code: 'ativo', label: '7. Ativo' },
  { code: 'suspenso', label: '8. Suspenso' },
  { code: 'encerrado', label: '9. Encerrado' },
] as const;

const CHECKLIST_LABELS: Array<{ key: string; label: string }> = [
  { key: 'cnpj_regular', label: 'CNPJ e dados cadastrais validados' },
  { key: 'registro_regulatorio_validado', label: 'Registro SUSEP / Banco Central confirmado' },
  { key: 'contato_comercial_definido', label: 'Contato comercial e responsável interno definidos' },
  { key: 'contrato_assinado', label: 'Contrato comercial assinado e anexado' },
  { key: 'regras_comissao_cadastradas', label: 'Regras comerciais de comissão cadastradas' },
  { key: 'credenciais_api_ou_fluxo_definido', label: 'Credenciais de API ou fluxo assistido definido' },
  { key: 'teste_integracao_aprovado', label: 'Teste de conectividade/homologação aprovado' },
];

export function AdminPartnershipsTab({ onNotify }: { onNotify: (type: 'ok' | 'err', text: string) => void }) {
  const [data, setData] = useState<{
    partners: AnyRow[];
    activities: AnyRow[];
    documents: AnyRow[];
    internalOwners: AnyRow[];
    stageCounts: Record<string, number>;
    emailProviderConfigured: boolean;
  } | null>(null);
  const [stageFilter, setStageFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);

  // Novo prospecto
  const [name, setName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [partnerType, setPartnerType] = useState('insurer');
  const [regulatoryCode, setRegulatoryCode] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [address, setAddress] = useState('');
  const [productsNotes, setProductsNotes] = useState('');
  const [commissionPct, setCommissionPct] = useState('');
  const [contractStart, setContractStart] = useState('');
  const [contractRenewal, setContractRenewal] = useState('');

  // Nova atividade / reunião
  const [actPartnerId, setActPartnerId] = useState('');
  const [actType, setActType] = useState<'reuniao' | 'negociacao' | 'resposta_parceiro' | 'tarefa'>('reuniao');
  const [actSubject, setActSubject] = useState('');
  const [actBody, setActBody] = useState('');
  const [actScheduledAt, setActScheduledAt] = useState('');

  // Upload de contrato do parceiro
  const [docPartnerId, setDocPartnerId] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/partnerships');
      if (res.ok) {
        const json = await res.json();
        setData(json);
        if (json.partners?.[0] && !actPartnerId) {
          setActPartnerId(json.partners[0].id);
          setDocPartnerId(json.partners[0].id);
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
        const res = await fetch('/api/admin/partnerships');
        if (res.ok && active) {
          const json = await res.json();
          setData(json);
          if (json.partners?.[0]) {
            setActPartnerId((prev) => prev || json.partners[0].id);
            setDocPartnerId((prev) => prev || json.partners[0].id);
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

  async function callApi(payload: Record<string, unknown>, okMsg: string) {
    const res = await fetch('/api/admin/partnerships', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      onNotify('err', json.error || 'Falha na operação da Central de Parcerias.');
      return false;
    }
    onNotify('ok', json.note ? `${okMsg}: ${json.note}` : okMsg);
    await load();
    return true;
  }

  async function handleCreateProspect(e: React.FormEvent) {
    e.preventDefault();
    const ok = await callApi(
      {
        action: 'create_prospect',
        name,
        legalName,
        cnpj,
        partnerType,
        regulatoryAuthority: partnerType === 'consortium_admin' || partnerType === 'financial_partner' ? 'bcb' : 'susep',
        regulatoryCode: regulatoryCode || null,
        contactName: contactName || null,
        contactEmail,
        contactPhone: contactPhone || null,
        website: website || null,
        address: address || null,
        productsOfferedNotes: productsNotes || null,
        negotiatedCommissionPct: commissionPct ? Number(commissionPct) : null,
        contractStartDate: contractStart || null,
        contractRenewalDate: contractRenewal || null,
        partnershipStage: 'prospectado',
      },
      'Potencial parceiro cadastrado na Central de Parcerias'
    );
    if (ok) {
      setName('');
      setLegalName('');
      setCnpj('');
      setRegulatoryCode('');
      setContactName('');
      setContactEmail('');
      setContactPhone('');
      setWebsite('');
      setAddress('');
      setProductsNotes('');
      setCommissionPct('');
    }
  }

  async function handleLogActivity(e: React.FormEvent) {
    e.preventDefault();
    if (!actPartnerId || !actSubject.trim()) return;
    const ok = await callApi(
      {
        action: 'log_activity',
        partnerId: actPartnerId,
        activityType: actType,
        subject: actSubject,
        body: actBody || null,
        scheduledAt: actScheduledAt ? new Date(actScheduledAt).toISOString() : null,
      },
      'Atividade registrada na Central de Parcerias'
    );
    if (ok) {
      setActSubject('');
      setActBody('');
      setActScheduledAt('');
    }
  }

  async function handleUploadContract(e: React.FormEvent) {
    e.preventDefault();
    if (!docPartnerId || !docFile) return;
    const fd = new FormData();
    fd.append('file', docFile);
    fd.append('documentType', 'contrato_parceria');
    fd.append('partnerId', docPartnerId);
    const res = await fetch('/api/client/documents', { method: 'POST', body: fd });
    const json = await res.json();
    if (!res.ok) {
      onNotify('err', json.error || 'Erro ao anexar contrato.');
      return;
    }
    setDocFile(null);
    onNotify('ok', `Contrato "${json.fileName}" anexado com armazenamento durável e SHA-256.`);
    await load();
  }

  if (loading && !data) {
    return <div className="p-8 text-center text-xs text-slate-500">Carregando Central de Parcerias...</div>;
  }

  const partners = (data?.partners || []).filter((p) => !stageFilter || p.partnership_stage === stageFilter);

  return (
    <div className="space-y-6">
      {/* Barra de Status do Funil de 9 Etapas */}
      <div className="protege-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#155EEF]" /> Central de Parcerias — Prospecção, Negociação e Homologação
            </h2>
            <p className="text-xs text-slate-600">
              Provedor de e-mail transacional:{' '}
              <strong className={data?.emailProviderConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                {data?.emailProviderConfigured
                  ? 'Conectado (envio real ativo)'
                  : 'Aguardando RESEND_API_KEY / POSTMARK_SERVER_TOKEN (convites ficam registrados na fila sem simulação)'}
              </strong>
            </p>
          </div>
          <a
            href="/seja-parceiro"
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-[#0B1F3A]"
          >
            Abrir Página Pública /seja-parceiro
          </a>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setStageFilter('')}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold ${
              !stageFilter ? 'bg-[#0B1F3A] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Todos ({data?.partners.length ?? 0})
          </button>
          {STAGE_OPTIONS.map((st) => (
            <button
              key={st.code}
              type="button"
              onClick={() => setStageFilter(st.code)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold ${
                stageFilter === st.code ? 'bg-[#155EEF] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {st.label} ({data?.stageCounts?.[st.code] ?? 0})
            </button>
          ))}
        </div>
      </div>

      {/* Lista de Parceiros + Checklist de Homologação + Convite */}
      <div className="space-y-4">
        {partners.map((pt) => {
          const checklist: Record<string, boolean> = pt.homologation_checklist || {};
          const doneCount = CHECKLIST_LABELS.filter((c) => checklist[c.key]).length;
          return (
            <div key={pt.id} className="protege-card p-5 space-y-4 text-xs">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-extrabold text-[#0B1F3A]">{pt.name}</h3>
                    <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#155EEF] text-[10px] font-bold">
                      {pt.partner_type}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${pt.partnership_stage === 'ativo' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>
                      {pt.partnership_stage}
                    </span>
                    {pt.is_demo && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[9px] font-bold">DEMO</span>
                    )}
                  </div>
                  <p className="text-slate-600">
                    {pt.legal_name} • CNPJ: {pt.cnpj} • Regulador: {pt.regulatory_authority?.toUpperCase()} {pt.regulatory_code || 'Pendente'}
                  </p>
                  <p className="text-slate-500">
                    Contato: {pt.commercial_contact_name || pt.contact_name || '—'} ({pt.contact_email} • {pt.contact_phone || '—'}) • Comissão negociada: <strong>{pt.negotiated_commission_pct != null ? `${pt.negotiated_commission_pct}%` : 'Em negociação'}</strong> • Início: {formatDateBR(pt.contract_start_date)} • Renovação: {formatDateBR(pt.contract_renewal_date)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <select
                    aria-label={`Estágio de ${pt.name}`}
                    value={pt.partnership_stage}
                    onChange={(e) =>
                      callApi(
                        { action: 'update_partner', partnerId: pt.id, partnershipStage: e.target.value },
                        `Estágio de ${pt.name} atualizado`
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold"
                  >
                    {STAGE_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>{opt.label}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const note = window.prompt('Observação comercial opcional para o convite por e-mail:', '');
                      if (note === null) return;
                      callApi(
                        { action: 'send_invite', partnerId: pt.id, customNote: note || null },
                        'Convite comercial processado'
                      );
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]"
                  >
                    <Mail className="w-3.5 h-3.5" /> Enviar Convite
                  </button>
                </div>
              </div>

              {/* Checklist interativo de Homologação */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <p className="font-bold text-[#0B1F3A] flex items-center gap-1.5">
                  <CheckSquare className="w-3.5 h-3.5 text-[#0D9488]" /> Checklist de Homologação ({doneCount}/{CHECKLIST_LABELS.length}) • {pt.products_count} produto(s) • {pt.integrations_count} conector(es) • {pt.documents_count} doc(s)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {CHECKLIST_LABELS.map((item) => {
                    const checked = Boolean(checklist[item.key]);
                    return (
                      <label key={item.key} className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-700">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            callApi(
                              {
                                action: 'update_partner',
                                partnerId: pt.id,
                                homologationChecklist: { [item.key]: !checked },
                                ...(item.key === 'contrato_assinado' ? { commercialContractSigned: !checked } : {}),
                              },
                              'Checklist de homologação atualizado'
                            )
                          }
                          className="rounded border-slate-300"
                        />
                        <span className={checked ? 'line-through text-slate-400' : ''}>{item.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Formulários: Novo Prospecto + Reuniões/Negociações + Upload Contrato */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
        <form onSubmit={handleCreateProspect} className="lg:col-span-6 protege-card p-6 space-y-3">
          <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
            <PlusCircle className="w-4 h-4 text-[#155EEF]" /> Cadastrar Potencial Parceiro (Prospecção)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome comercial *" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input required value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Razão social *" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input required value={cnpj} onChange={(e) => setCnpj(e.target.value)} placeholder="CNPJ *" className="px-3 py-2 rounded-xl border border-slate-300" />
            <select value={partnerType} onChange={(e) => setPartnerType(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
              <option value="insurer">Seguradora (SUSEP)</option>
              <option value="consortium_admin">Administradora Consórcio (BCB)</option>
              <option value="brokerage_partner">Corretora Parceira</option>
              <option value="multicalculo_platform">Plataforma de Multicálculo</option>
              <option value="commercial_representative">Representante Comercial</option>
              <option value="authorized_distributor">Correspondente / Distribuidor</option>
              <option value="financial_partner">Parceiro Financeiro</option>
            </select>
            <input value={regulatoryCode} onChange={(e) => setRegulatoryCode(e.target.value)} placeholder="Código SUSEP / BCB" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Contato comercial" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input required type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="E-mail comercial *" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="Telefone comercial" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="Site oficial" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input type="number" step="0.1" value={commissionPct} onChange={(e) => setCommissionPct(e.target.value)} placeholder="% Comissão negociada" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Endereço comercial" className="px-3 py-2 rounded-xl border border-slate-300 sm:col-span-2" />
            <input type="date" value={contractStart} onChange={(e) => setContractStart(e.target.value)} title="Início contrato" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input type="date" value={contractRenewal} onChange={(e) => setContractRenewal(e.target.value)} title="Renovação contrato" className="px-3 py-2 rounded-xl border border-slate-300" />
          </div>
          <textarea rows={2} value={productsNotes} onChange={(e) => setProductsNotes(e.target.value)} placeholder="Produtos oferecidos e condições comerciais negociadas..." className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <button type="submit" className="w-full py-2.5 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
            Salvar na Central de Parcerias
          </button>
        </form>

        <div className="lg:col-span-6 space-y-5">
          <form onSubmit={handleLogActivity} className="protege-card p-5 space-y-2.5">
            <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-[#0D9488]" /> Agendar Reunião / Registrar Negociação ou Resposta
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select value={actPartnerId} onChange={(e) => setActPartnerId(e.target.value)} required className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="">Parceiro...</option>
                {(data?.partners || []).map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <select value={actType} onChange={(e) => setActType(e.target.value as typeof actType)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
                <option value="reuniao">Reunião comercial / técnica</option>
                <option value="negociacao">Registro de negociação</option>
                <option value="resposta_parceiro">Resposta recebida do parceiro</option>
                <option value="tarefa">Tarefa de homologação</option>
              </select>
            </div>
            <input required value={actSubject} onChange={(e) => setActSubject(e.target.value)} placeholder="Assunto / resumo..." className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <input type="datetime-local" value={actScheduledAt} onChange={(e) => setActScheduledAt(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <textarea rows={2} value={actBody} onChange={(e) => setActBody(e.target.value)} placeholder="Detalhes, ata ou próximos passos..." className="w-full px-3 py-2 rounded-xl border border-slate-300" />
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]">
              Registrar no Histórico
            </button>
          </form>

          <form onSubmit={handleUploadContract} className="protege-card p-5 space-y-2.5">
            <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
              <Upload className="w-4 h-4 text-[#155EEF]" /> Upload de Contrato / Controle Documental de Parceiro
            </h3>
            <select value={docPartnerId} onChange={(e) => setDocPartnerId(e.target.value)} required className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
              <option value="">Selecione o parceiro...</option>
              {(data?.partners || []).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <input type="file" accept=".pdf,.png,.jpg,.jpeg,.txt" required onChange={(e) => setDocFile(e.target.files?.[0] || null)} className="w-full border border-slate-300 rounded-xl p-2 bg-white" />
            <button type="submit" disabled={!docFile} className="px-4 py-2 rounded-xl bg-[#0D9488] text-white font-semibold hover:bg-teal-700 disabled:opacity-50">
              Anexar Contrato de Parceria
            </button>
            {(data?.documents || []).length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-1.5 max-h-36 overflow-y-auto">
                {data?.documents.map((doc) => (
                  <div key={doc.id} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-50">
                    <span className="truncate"><strong>{doc.partner_name}</strong>: {doc.file_name}</span>
                    <a href={`/api/documents/${doc.id}`} className="inline-flex items-center gap-1 text-[#155EEF] font-bold shrink-0 hover:underline">
                      <Download className="w-3 h-3" /> Baixar
                    </a>
                  </div>
                ))}
              </div>
            )}
          </form>
        </div>
      </div>

      {/* Histórico de Prospecção & Convites */}
      <div className="protege-card p-5 space-y-2.5 text-xs">
        <h3 className="text-sm font-extrabold text-[#0B1F3A]">Histórico de Prospecção, Convites e Negociações</h3>
        <div className="space-y-1.5 max-h-56 overflow-y-auto">
          {(data?.activities || []).length === 0 ? (
            <p className="text-slate-400 py-4 text-center">Nenhuma atividade registrada ainda.</p>
          ) : (
            data?.activities.map((a) => (
              <div key={a.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-start justify-between gap-2">
                <div>
                  <span className="font-bold text-[#0B1F3A]">[{a.activity_type}] {a.partner_name}:</span> {a.subject}
                  {a.body && <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">{a.body}</p>}
                </div>
                <div className="text-right shrink-0 space-y-0.5">
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${a.delivery_status === 'sent' ? 'bg-emerald-100 text-emerald-800' : a.delivery_status === 'awaiting_provider' ? 'bg-amber-100 text-amber-900' : 'bg-slate-200 text-slate-700'}`}>
                    {a.delivery_status === 'sent' ? <CheckCircle2 className="w-3 h-3" /> : a.delivery_status === 'awaiting_provider' ? <AlertTriangle className="w-3 h-3" /> : null}
                    {a.delivery_status}
                  </span>
                  <p className="text-[10px] text-slate-400">{formatDateTimeBR(a.created_at)}</p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
