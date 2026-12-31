'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ShieldCheck,
  FileText,
  Upload,
  MessageSquare,
  Bell,
  Gift,
  Lock,
  Calendar,
  Download,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Send,
  Copy,
  KeyRound,
  LifeBuoy,
} from 'lucide-react';
import { formatBRL, formatDateBR, formatDateTimeBR, formatPercentBR } from '@/lib/format';

interface ClientData {
  profile: {
    id: string;
    full_name: string;
    email: string;
    cpf_cnpj: string | null;
    phone: string | null;
    cep: string | null;
    city: string | null;
    state: string | null;
    address_line: string | null;
    referral_code: string | null;
    communication_preferences: {
      email: boolean;
      whatsapp: boolean;
      sms: boolean;
      renewal_alerts: boolean;
      marketing: boolean;
    };
    lgpd_deletion_requested_at: string | null;
    is_demo: boolean;
  } | null;
  quotes: Array<{
    id: string;
    protocol_number: string;
    category_name: string;
    segment: string;
    product_name: string | null;
    partner_name: string | null;
    quoting_modality: string;
    status: string;
    created_at: string;
    is_demo: boolean;
  }>;
  proposals: Array<{
    id: string;
    proposal_code: string;
    title: string;
    total_price_cents: string;
    monthly_installment_cents: string;
    valid_until: string;
    status: string;
    partner_name: string;
    insurer_name: string | null;
    consortium_admin_name: string | null;
    broker_name: string | null;
    broker_susep_code: string | null;
    is_demo: boolean;
  }>;
  policies: Array<{
    id: string;
    policy_number: string;
    insurer_name: string;
    insured_asset_description: string;
    premium_cents: string;
    deductible_cents: string;
    starts_at: string;
    ends_at: string;
    renewal_status: string;
    assistance_phone: string | null;
    is_demo: boolean;
  }>;
  consortiums: Array<{
    id: string;
    administrator_name: string;
    bcb_authorization_code: string;
    credit_value_cents: string;
    term_months: number;
    monthly_installment_cents: string;
    admin_fee_pct: string;
    reserve_fund_pct: string;
    adjustment_index: string;
    group_code: string | null;
    quota_number: string | null;
    contemplation_status: string;
    is_demo: boolean;
  }>;
  documents: Array<{
    id: string;
    document_type: string;
    file_name: string;
    file_size_bytes: string;
    verification_status: string;
    created_at: string;
    is_demo: boolean;
  }>;
  reminders: Array<{
    id: string;
    policy_number: string | null;
    insured_asset_description: string | null;
    policy_end_date: string;
    days_before_expiry: number;
    status: string;
  }>;
  tickets: Array<{
    id: string;
    protocol_number: string;
    category: string;
    subject: string;
    status: string;
    created_at: string;
  }>;
  conversations: Array<{
    id: string;
    subject: string;
    channel: string;
    status: string;
    messages: Array<{ id: string; sender_type: string; content: string; created_at: string }>;
  }>;
  notifications: Array<{
    id: string;
    title: string;
    body: string;
    channel: string;
    read_at: string | null;
    created_at: string;
  }>;
  referrals: Array<{
    id: string;
    referred_name: string | null;
    referred_email: string | null;
    legal_validation_status: string;
    legal_validation_notes: string | null;
    status: string;
    created_at: string;
  }>;
  consents: Array<{
    id: string;
    consent_type: string;
    policy_version: string;
    granted: boolean;
    granted_at: string;
  }>;
}

type TabKey = 'protecao' | 'cotacoes' | 'documentos' | 'atendimento' | 'indicacoes' | 'lgpd';

export function ClientPortal() {
  const [tab, setTab] = useState<TabKey>('protecao');
  const [data, setData] = useState<ClientData | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Forms state
  const [ticketCategory, setTicketCategory] = useState('suporte_geral');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketDesc, setTicketDesc] = useState('');
  const [chatText, setChatText] = useState('');
  const [docType, setDocType] = useState('identidade');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [lgpdReason, setLgpdReason] = useState('');
  const [prefs, setPrefs] = useState({
    email: true,
    whatsapp: false,
    sms: false,
    renewal_alerts: true,
    marketing: false,
  });
  const [profilePhone, setProfilePhone] = useState('');
  const [profileCity, setProfileCity] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await fetch('/api/client/overview');
      const json = await res.json();
      if (res.ok) {
        setData(json);
        if (json.profile?.communication_preferences) {
          setPrefs(json.profile.communication_preferences);
        }
        setProfilePhone(json.profile?.phone || '');
        setProfileCity(json.profile?.city || '');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/client/overview');
        const json = await res.json();
        if (res.ok && active) {
          setData(json);
          if (json.profile?.communication_preferences) {
            setPrefs(json.profile.communication_preferences);
          }
          setProfilePhone(json.profile?.phone || '');
          setProfileCity(json.profile?.city || '');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function acceptProposal(proposalId: string) {
    setToast(null);
    const res = await fetch(`/api/proposals/${proposalId}/accept`, { method: 'POST' });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao contratar proposta.' });
      return;
    }
    setToast({
      type: 'ok',
      text:
        json.partnerConfirmationStatus === 'confirmed_by_partner'
          ? `Proposta contratada e confirmada! Contrato ${json.contractNumber} ativo no Meu Painel.`
          : `Solicitação de contratação ${json.contractNumber} registrada! Aguardando confirmação verificável de emissão pelo parceiro.`,
    });
    await load();
  }

  async function handleTicketSubmit(e: React.FormEvent) {
    e.preventDefault();
    setToast(null);
    const res = await fetch('/api/client/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: ticketCategory,
        subject: ticketSubject,
        description: ticketDesc,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao abrir chamado.' });
      return;
    }
    setTicketSubject('');
    setTicketDesc('');
    setToast({ type: 'ok', text: `Solicitação aberta com protocolo ${json.protocol}.` });
    await load();
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!chatText.trim()) return;
    const convId = data?.conversations?.[0]?.id ?? null;
    const res = await fetch('/api/client/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: convId, content: chatText }),
    });
    if (res.ok) {
      setChatText('');
      await load();
    }
  }

  async function handleDocumentUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!docFile) return;
    setToast(null);
    const fd = new FormData();
    fd.append('file', docFile);
    fd.append('documentType', docType);
    const res = await fetch('/api/client/documents', { method: 'POST', body: fd });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Falha no envio do arquivo.' });
      return;
    }
    setDocFile(null);
    setToast({ type: 'ok', text: `Documento "${json.fileName}" enviado com integridade SHA-256 verificada.` });
    await load();
  }

  async function handleSavePrefs(e: React.FormEvent) {
    e.preventDefault();
    setToast(null);
    const res = await fetch('/api/client/overview', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: profilePhone,
        city: profileCity,
        communicationPreferences: prefs,
      }),
    });
    if (res.ok) {
      setToast({ type: 'ok', text: 'Preferências e consentimentos LGPD atualizados com sucesso.' });
      await load();
    }
  }

  async function handleLgpdExport() {
    const res = await fetch('/api/client/lgpd');
    const json = await res.json();
    const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meus-dados-protege-lgpd-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setToast({ type: 'ok', text: 'Exportação LGPD concluída e registrada no histórico de consentimentos.' });
    await load();
  }

  async function handleLgpdDelete(e: React.FormEvent) {
    e.preventDefault();
    setToast(null);
    const res = await fetch('/api/client/lgpd', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: lgpdReason }),
    });
    const json = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: json.error || 'Erro ao registrar solicitação LGPD.' });
      return;
    }
    setLgpdReason('');
    setToast({ type: 'ok', text: `${json.message} (Protocolo: ${json.protocol})` });
    await load();
  }

  async function markNotificationsRead() {
    await fetch('/api/admin/manage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark_notifications_read' }),
    });
    await load();
  }

  if (loading) {
    return <div className="p-12 text-center text-sm text-slate-500">Carregando Meu Painel de Proteção...</div>;
  }

  if (!data) {
    return <div className="p-12 text-center text-sm text-rose-600">Não foi possível carregar os dados do cliente.</div>;
  }

  const unreadNotifs = data.notifications.filter((n) => !n.read_at).length;
  const referralUrl =
    typeof window !== 'undefined' && data.profile?.referral_code
      ? `${window.location.origin}/cadastro?ref=${data.profile.referral_code}`
      : `https://protegemais.com.br/cadastro?ref=${data.profile?.referral_code || ''}`;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Cabeçalho MEU PAINEL DE PROTEÇÃO */}
      <div className="rounded-2xl bg-[#0B1F3A] text-white p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#14B8A6]">
              <ShieldCheck className="w-4 h-4" /> MEU PAINEL DE PROTEÇÃO
            </span>
            {data.profile?.is_demo && (
              <span className="px-2 py-0.5 rounded bg-amber-400/20 text-amber-200 text-[10px] font-bold">
                CONTA DEMO
              </span>
            )}
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">
            Olá, {data.profile?.full_name || 'Cliente'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-300">
            Centralize suas apólices, datas de renovação, cotas de consórcio, propostas, documentos e controles de privacidade LGPD.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-3 shrink-0">
          <div className="bg-white/10 rounded-xl px-4 py-3">
            <p className="text-[11px] text-slate-300">Apólices Ativas</p>
            <p className="text-2xl font-extrabold tabular-nums">{data.policies.length}</p>
          </div>
          <div className="bg-white/10 rounded-xl px-4 py-3">
            <p className="text-[11px] text-slate-300">Consórcios</p>
            <p className="text-2xl font-extrabold tabular-nums">{data.consortiums.length}</p>
          </div>
          <div className="bg-white/10 rounded-xl px-4 py-3">
            <p className="text-[11px] text-slate-300">Propostas</p>
            <p className="text-2xl font-extrabold text-[#14B8A6] tabular-nums">
              {data.proposals.filter((p) => p.status === 'sent').length}
            </p>
          </div>
        </div>
      </div>

      {/* Abas */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { key: 'protecao', label: 'Meu Painel de Proteção', icon: ShieldCheck },
          { key: 'cotacoes', label: `Cotações & Propostas (${data.proposals.length})`, icon: FileText },
          { key: 'documentos', label: `Documentos (${data.documents.length})`, icon: Upload },
          { key: 'atendimento', label: `Atendimento & Chat (${data.tickets.length})`, icon: MessageSquare },
          { key: 'indicacoes', label: 'Programa de Indicação', icon: Gift },
          { key: 'lgpd', label: 'Perfil, Canais & LGPD', icon: Lock },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            id={`client-tab-${t.key}`}
            onClick={() => setTab(t.key as TabKey)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
              tab === t.key
                ? 'bg-[#155EEF] text-white shadow-sm'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <t.icon className="w-3.5 h-3.5" />
            {t.label}
          </button>
        ))}
      </div>

      {toast && (
        <div
          className={`p-4 rounded-xl border text-sm flex items-center gap-2 ${
            toast.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {toast.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* ABA 1: MEU PAINEL DE PROTEÇÃO */}
      {tab === 'protecao' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-6">
            {/* Apólices & Vencimentos */}
            <section className="protege-card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-[#155EEF]" /> Seguros e Vencimentos
                </h2>
                <Link href="/cotacao?segment=seguros" className="text-xs font-semibold text-[#155EEF] hover:underline">
                  + Cotar novo seguro
                </Link>
              </div>
              {data.policies.length === 0 ? (
                <p className="text-sm text-slate-500">Você ainda não possui apólices cadastradas.</p>
              ) : (
                <div className="space-y-3">
                  {data.policies.map((pol) => (
                    <div key={pol.id} className="rounded-xl border border-slate-200 p-4 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-[#0D9488]">{pol.insurer_name}</span>
                          <span className="text-[11px] font-mono text-slate-500">{pol.policy_number}</span>
                          {pol.renewal_status === 'upcoming_renewal' && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                              Renovação Próxima
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-bold text-[#0B1F3A]">{pol.insured_asset_description}</p>
                        <p className="text-xs text-slate-600 flex flex-wrap gap-3">
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5" /> Vigência: {formatDateBR(pol.starts_at)} a {formatDateBR(pol.ends_at)}
                          </span>
                          <span>Prêmio: <strong className="tabular-nums">{formatBRL(pol.premium_cents)}</strong></span>
                          {pol.assistance_phone && <span>Assistência 24h: <strong>{pol.assistance_phone}</strong></span>}
                        </p>
                      </div>
                      <Link
                        href="/comparador"
                        className="shrink-0 px-3.5 py-2 rounded-xl bg-[#0B1F3A] text-white text-xs font-semibold hover:bg-[#155EEF] text-center"
                      >
                        Comparar Renovação
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Consórcios */}
            <section className="protege-card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-[#0D9488]" /> Minhas Cotas de Consórcio
                </h2>
                <Link href="/consorcios/simulador" className="text-xs font-semibold text-[#0D9488] hover:underline">
                  Simular nova carta
                </Link>
              </div>
              {data.consortiums.length === 0 ? (
                <p className="text-sm text-slate-500">Nenhuma cota de consórcio ativa.</p>
              ) : (
                <div className="space-y-3">
                  {data.consortiums.map((c) => (
                    <div key={c.id} className="rounded-xl border border-slate-200 p-4 bg-white space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-[#0D9488]">
                            {c.administrator_name} • {c.bcb_authorization_code}
                          </p>
                          <p className="text-sm font-extrabold text-[#0B1F3A]">
                            Carta de Crédito {formatBRL(c.credit_value_cents)} • Grupo {c.group_code || '—'} / Cota {c.quota_number || '—'}
                          </p>
                        </div>
                        <span className="px-2.5 py-1 rounded-full bg-blue-50 text-[#155EEF] text-[11px] font-bold">
                          {c.contemplation_status === 'participating' ? 'Participando das Assembleias' : c.contemplation_status}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-slate-600 pt-1">
                        <span>Parcela: <strong className="text-[#0B1F3A] tabular-nums">{formatBRL(c.monthly_installment_cents)}</strong></span>
                        <span>Prazo: <strong>{c.term_months}x</strong></span>
                        <span>Taxa Adm.: <strong>{formatPercentBR(c.admin_fee_pct)}</strong></span>
                        <span>Reajuste: <strong>{c.adjustment_index}</strong></span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Notificações & Lembretes de Renovação */}
          <div className="lg:col-span-4 space-y-6">
            <section className="protege-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
                  <Bell className="w-4 h-4 text-[#155EEF]" /> Notificações ({unreadNotifs} novas)
                </h2>
                {unreadNotifs > 0 && (
                  <button type="button" onClick={markNotificationsRead} className="text-[11px] font-semibold text-[#155EEF] hover:underline">
                    Marcar lidas
                  </button>
                )}
              </div>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {data.notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`p-3 rounded-xl border text-xs ${
                      n.read_at ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-blue-50/60 border-blue-200 text-[#0B1F3A]'
                    }`}
                  >
                    <p className="font-bold">{n.title}</p>
                    <p className="mt-0.5 text-[11px]">{n.body}</p>
                    <p className="mt-1 text-[10px] text-slate-400">{formatDateTimeBR(n.created_at)}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="protege-card p-5 space-y-3">
              <h2 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-amber-600" /> Datas Importantes e Renovações
              </h2>
              {data.reminders.length === 0 ? (
                <p className="text-xs text-slate-500">Nenhum alerta de renovação agendado.</p>
              ) : (
                <div className="space-y-2">
                  {data.reminders.map((r) => (
                    <div key={r.id} className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs">
                      <p className="font-bold text-amber-900">{r.insured_asset_description || r.policy_number}</p>
                      <p className="text-amber-800 mt-0.5">
                        Vencimento: <strong>{formatDateBR(r.policy_end_date)}</strong> (alerta {r.days_before_expiry}d antes)
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ABA 2: COTAÇÕES E PROPOSTAS */}
      {tab === 'cotacoes' && (
        <div className="space-y-6">
          <div className="protege-card p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-[#0B1F3A]">Propostas Recebidas</h2>
              <Link href="/comparador" className="text-xs font-semibold text-[#155EEF] hover:underline">
                Abrir Comparador Lado a Lado
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 pr-3">Código / Proposta</th>
                    <th className="py-2.5 pr-3">Parceiro</th>
                    <th className="py-2.5 pr-3">Valor Total</th>
                    <th className="py-2.5 pr-3">Validade</th>
                    <th className="py-2.5 pr-3">Status</th>
                    <th className="py-2.5 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.proposals.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 pr-3">
                        <p className="font-bold text-[#0B1F3A]">{p.title}</p>
                        <p className="text-[11px] text-slate-500">{p.proposal_code} {p.broker_susep_code ? `• ${p.broker_susep_code}` : ''}</p>
                      </td>
                      <td className="py-3 pr-3">{p.insurer_name || p.consortium_admin_name || p.partner_name}</td>
                      <td className="py-3 pr-3 font-bold tabular-nums">{formatBRL(p.total_price_cents)}</td>
                      <td className="py-3 pr-3">{formatDateBR(p.valid_until)}</td>
                      <td className="py-3 pr-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${p.status === 'accepted' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'}`}>
                          {p.status}
                        </span>
                      </td>
                      <td className="py-3 text-right">
                        {p.status === 'sent' ? (
                          <button
                            type="button"
                            onClick={() => acceptProposal(p.id)}
                            className="px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]"
                          >
                            Contratar
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="protege-card p-6 space-y-3">
            <h2 className="text-base font-extrabold text-[#0B1F3A]">Histórico de Solicitações de Cotação</h2>
            <div className="space-y-2">
              {data.quotes.map((q) => (
                <div key={q.id} className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold text-[#0B1F3A]">{q.protocol_number} — {q.category_name}</p>
                    <p className="text-slate-500">Modalidade: {q.quoting_modality} • Criada em {formatDateTimeBR(q.created_at)}</p>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-800 font-semibold">{q.status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ABA 3: DOCUMENTOS */}
      {tab === 'documentos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleDocumentUpload} className="lg:col-span-5 protege-card p-6 space-y-4">
            <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
              <Upload className="w-4 h-4 text-[#155EEF]" /> Enviar Novo Documento
            </h2>
            <div className="space-y-1.5">
              <label htmlFor="doc-type" className="text-xs font-semibold text-slate-700">Tipo de documento</label>
              <select
                id="doc-type"
                value={docType}
                onChange={(e) => setDocType(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              >
                <option value="identidade">RG / CNH</option>
                <option value="crlv">CRLV do Veículo</option>
                <option value="comprovante_residencia">Comprovante de Residência</option>
                <option value="apolice">Apólice Anterior</option>
                <option value="outro">Outro Documento</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="doc-file" className="text-xs font-semibold text-slate-700">Arquivo (PDF, JPG, PNG até 4 MB)</label>
              <input
                id="doc-file"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.webp,.txt"
                onChange={(e) => setDocFile(e.target.files?.[0] || null)}
                required
                className="w-full text-xs border border-slate-300 rounded-xl p-2 bg-white"
              />
            </div>
            <button
              type="submit"
              disabled={!docFile}
              className="w-full py-2.5 rounded-xl bg-[#155EEF] text-white text-xs font-semibold hover:bg-[#0E4BC7] disabled:opacity-50"
            >
              Enviar com Registro SHA-256
            </button>
          </form>

          <div className="lg:col-span-7 protege-card p-6 space-y-3">
            <h2 className="text-base font-extrabold text-[#0B1F3A]">Documentos Armazenados</h2>
            {data.documents.map((doc) => (
              <div key={doc.id} className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between gap-3 text-xs">
                <div>
                  <p className="font-bold text-[#0B1F3A]">{doc.file_name}</p>
                  <p className="text-slate-500">
                    Tipo: {doc.document_type} • {(Number(doc.file_size_bytes) / 1024).toFixed(1)} KB • {formatDateBR(doc.created_at)}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${doc.verification_status === 'verified' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                    {doc.verification_status}
                  </span>
                  <a
                    href={`/api/documents/${doc.id}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 text-[#0B1F3A] font-semibold hover:bg-slate-100"
                  >
                    <Download className="w-3 h-3" /> Baixar
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ABA 4: ATENDIMENTO & CHAT */}
      {tab === 'atendimento' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 protege-card p-6 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#0D9488]" /> Chat com Consultor / Corretor
              </h2>
              <div className="space-y-2.5 max-h-80 overflow-y-auto p-3 rounded-xl bg-slate-50 border border-slate-200">
                {(data.conversations[0]?.messages || []).map((m) => (
                  <div key={m.id} className={`flex flex-col ${m.sender_type === 'customer' ? 'items-end' : 'items-start'}`}>
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs ${
                        m.sender_type === 'customer'
                          ? 'bg-[#155EEF] text-white'
                          : 'bg-white border border-slate-200 text-slate-700'
                      }`}
                    >
                      {m.content}
                    </div>
                    <span className="text-[10px] text-slate-400 mt-0.5">{formatDateTimeBR(m.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>
            <form onSubmit={handleSendChat} className="flex gap-2">
              <input
                type="text"
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                placeholder="Escreva sua mensagem ao consultor..."
                className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 text-xs"
              />
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#0B1F3A] text-white text-xs font-semibold inline-flex items-center gap-1">
                <Send className="w-3.5 h-3.5" /> Enviar
              </button>
            </form>
          </div>

          <div className="lg:col-span-6 space-y-5">
            <form onSubmit={handleTicketSubmit} className="protege-card p-6 space-y-3">
              <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                <LifeBuoy className="w-4 h-4 text-[#155EEF]" /> Abrir Solicitação de Atendimento
              </h2>
              <select
                value={ticketCategory}
                onChange={(e) => setTicketCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
              >
                <option value="suporte_geral">Suporte Geral</option>
                <option value="sinistro">Orientação de Sinistro</option>
                <option value="renovacao">Renovação de Apólice</option>
                <option value="consorcio_lance">Dúvida sobre Lance / Assembleia</option>
                <option value="cobranca">Financeiro / Cobrança</option>
              </select>
              <input
                type="text"
                required
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                placeholder="Assunto da solicitação"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
              />
              <textarea
                required
                rows={3}
                value={ticketDesc}
                onChange={(e) => setTicketDesc(e.target.value)}
                placeholder="Descreva sua necessidade..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
              />
              <button type="submit" className="px-4 py-2 rounded-xl bg-[#155EEF] text-white text-xs font-semibold">
                Registrar Chamado
              </button>
            </form>

            <div className="protege-card p-5 space-y-2">
              <h3 className="text-sm font-bold text-[#0B1F3A]">Meus Chamados</h3>
              {data.tickets.map((tk) => (
                <div key={tk.id} className="p-3 rounded-xl border border-slate-200 text-xs flex justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#0B1F3A]">{tk.protocol_number} — {tk.subject}</p>
                    <p className="text-slate-500">{tk.category} • {formatDateBR(tk.created_at)}</p>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold h-fit">{tk.status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ABA 5: PROGRAMA DE INDICAÇÃO */}
      {tab === 'indicacoes' && (
        <div className="protege-card p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-lg font-extrabold text-[#0B1F3A]">Seu Link e Código de Indicação</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Qualquer benefício ou premiação está sujeito à validação jurídica e contratual prévia conforme normas da SUSEP e de cada parceiro.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <code className="px-4 py-2 rounded-xl bg-slate-100 border border-slate-200 font-mono text-sm font-bold text-[#0B1F3A]">
                {data.profile?.referral_code || '—'}
              </code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(referralUrl);
                  setToast({ type: 'ok', text: 'Link de indicação copiado!' });
                }}
                className="px-3.5 py-2 rounded-xl bg-[#0D9488] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" /> Copiar Link
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-bold text-[#0B1F3A]">Indicações Rastreadas ({data.referrals.length})</h3>
            {data.referrals.length === 0 ? (
              <p className="text-xs text-slate-500">Nenhuma indicação registrada ainda.</p>
            ) : (
              data.referrals.map((r) => (
                <div key={r.id} className="p-3.5 rounded-xl border border-slate-200 text-xs flex flex-wrap justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#0B1F3A]">{r.referred_name || r.referred_email || 'Indicado'}</p>
                    <p className="text-slate-500">Validação jurídica: <strong>{r.legal_validation_status}</strong></p>
                    {r.legal_validation_notes && <p className="text-[11px] text-slate-600 mt-0.5">{r.legal_validation_notes}</p>}
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-semibold h-fit">{r.status}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ABA 6: PERFIL, PREFERÊNCIAS & LGPD */}
      {tab === 'lgpd' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleSavePrefs} className="lg:col-span-6 protege-card p-6 space-y-4">
            <h2 className="text-base font-extrabold text-[#0B1F3A]">Perfil e Preferências de Comunicação</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">Telefone / WhatsApp</label>
                <input
                  type="text"
                  value={profilePhone}
                  onChange={(e) => setProfilePhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">Cidade</label>
                <input
                  type="text"
                  value={profileCity}
                  onChange={(e) => setProfileCity(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>
            </div>
            <div className="space-y-2 pt-2 text-xs text-slate-700">
              {[
                { key: 'email', label: 'Receber confirmações e propostas por e-mail' },
                { key: 'whatsapp', label: 'Receber avisos de propostas e vencimentos via WhatsApp' },
                { key: 'renewal_alerts', label: 'Receber lembretes automáticos de renovação de apólices' },
                { key: 'marketing', label: 'Receber conteúdos educativos e campanhas promocionais' },
              ].map((item) => (
                <label key={item.key} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(prefs[item.key as keyof typeof prefs])}
                    onChange={(e) => setPrefs((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
            <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#155EEF] text-white text-xs font-semibold">
              Salvar Preferências (Registrado na LGPD)
            </button>
          </form>

          <div className="lg:col-span-6 space-y-5">
            <div className="protege-card p-6 space-y-4">
              <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#0D9488]" /> Direitos do Titular — LGPD (Lei nº 13.709/2018)
              </h2>
              <button
                type="button"
                id="lgpd-export-btn"
                onClick={handleLgpdExport}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0B1F3A] text-white text-xs font-semibold hover:bg-[#155EEF]"
              >
                <Download className="w-4 h-4" /> Baixar Cópia Completa dos Meus Dados (JSON)
              </button>

              <form onSubmit={handleLgpdDelete} className="pt-4 border-t border-slate-200 space-y-3">
                <p className="text-xs font-bold text-rose-800 flex items-center gap-1.5">
                  <Trash2 className="w-4 h-4" /> Solicitar Exclusão / Anonimização de Dados (Art. 18, VI)
                </p>
                <textarea
                  required
                  minLength={5}
                  rows={2}
                  value={lgpdReason}
                  onChange={(e) => setLgpdReason(e.target.value)}
                  placeholder="Informe o escopo ou motivo da sua solicitação de eliminação..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl border border-rose-300 bg-rose-50 text-rose-800 text-xs font-semibold hover:bg-rose-100"
                >
                  Protocolar Solicitação de Exclusão LGPD
                </button>
              </form>
            </div>

            <div className="protege-card p-5 space-y-2">
              <h3 className="text-xs font-bold text-[#0B1F3A] uppercase">Histórico de Consentimentos Auditados</h3>
              <div className="space-y-1.5 max-h-48 overflow-y-auto text-[11px]">
                {data.consents.map((c) => (
                  <div key={c.id} className="flex justify-between py-1 border-b border-slate-100">
                    <span>{c.consent_type} (v{c.policy_version})</span>
                    <span className={c.granted ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                      {c.granted ? 'Concedido' : 'Revogado'} • {formatDateBR(c.granted_at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
