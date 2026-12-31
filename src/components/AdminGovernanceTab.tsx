'use client';

import { useEffect, useState } from 'react';
import { Users, ShieldCheck, HelpCircle, Mail, Scale, Trash2 } from 'lucide-react';
import { formatDateTimeBR } from '@/lib/format';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;

export function AdminGovernanceTab({
  partners,
  sellers,
  auditLogs,
  consents,
  onNotify,
  onRefreshMain,
}: {
  partners: AnyRow[];
  sellers: AnyRow[];
  auditLogs: AnyRow[];
  consents: AnyRow[];
  onNotify: (type: 'ok' | 'err', text: string) => void;
  onRefreshMain: () => Promise<void>;
}) {
  const [usersData, setUsersData] = useState<{ users: AnyRow[]; roles: AnyRow[] } | null>(null);
  const [faqItems, setFaqItems] = useState<AnyRow[]>([]);
  const [contacts, setContacts] = useState<AnyRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Novo usuário RBAC (perfis granulares)
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRole, setURole] = useState('commercial_manager');
  const [uPartnerId, setUPartnerId] = useState('');
  const [uSusepCode, setUSusepCode] = useState('');

  // Form real de Habilitação SUSEP (sem código aleatório!)
  const [susepSellerId, setSusepSellerId] = useState('');
  const [susepCodeInput, setSusepCodeInput] = useState('');
  const [susepSegmentsInput, setSusepSegmentsInput] = useState('auto, residencial, vida');
  const [susepValidUntilInput, setSusepValidUntilInput] = useState('2028-12-31');
  const [susepVerifiedInput, setSusepVerifiedInput] = useState(true);

  // Novo FAQ
  const [faqCat, setFaqCat] = useState('seguros');
  const [faqQ, setFaqQ] = useState('');
  const [faqA, setFaqA] = useState('');

  async function loadGov() {
    setLoading(true);
    try {
      const [uRes, fRes, cRes] = await Promise.all([
        fetch('/api/admin/users'),
        fetch('/api/faq?all=1'),
        fetch('/api/contact'),
      ]);
      if (uRes.ok) setUsersData(await uRes.json());
      if (fRes.ok) {
        const fj = await fRes.json();
        setFaqItems(fj.items || []);
      }
      if (cRes.ok) {
        const cj = await cRes.json();
        setContacts(cj.messages || []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [uRes, fRes, cRes] = await Promise.all([
          fetch('/api/admin/users'),
          fetch('/api/faq?all=1'),
          fetch('/api/contact'),
        ]);
        if (!active) return;
        if (uRes.ok) setUsersData(await uRes.json());
        if (fRes.ok) {
          const fj = await fRes.json();
          setFaqItems(fj.items || []);
        }
        if (cRes.ok) {
          const cj = await cRes.json();
          setContacts(cj.messages || []);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: uName,
        email: uEmail,
        password: uPassword,
        roleCode: uRole,
        partnerId: uPartnerId || null,
        susepCode: uSusepCode || null,
        susepVerified: Boolean(uSusepCode && uRole === 'broker_susep'),
        susepSegments: uSusepCode ? ['auto', 'residencial', 'vida', 'empresarial'] : [],
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      onNotify('err', json.error || 'Erro ao criar usuário.');
      return;
    }
    setUName('');
    setUEmail('');
    setUPassword('');
    setUSusepCode('');
    onNotify('ok', 'Usuário criado com perfil RBAC e auditado.');
    await loadGov();
    await onRefreshMain();
  }

  async function handleUpdateSusep(e: React.FormEvent) {
    e.preventDefault();
    if (!susepSellerId) return;
    const res = await fetch('/api/admin/manage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_seller_susep',
        sellerId: susepSellerId,
        susepCode: susepVerifiedInput ? susepCodeInput.trim() : null,
        susepVerified: susepVerifiedInput && susepCodeInput.trim().length > 0,
        susepSegments: susepSegmentsInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        susepValidUntil: susepVerifiedInput ? susepValidUntilInput || null : null,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      onNotify('err', json.error || 'Erro ao atualizar habilitação SUSEP.');
      return;
    }
    onNotify('ok', 'Registro SUSEP real atualizado e gravado na trilha de auditoria.');
    await loadGov();
    await onRefreshMain();
  }

  async function handleCreateFaq(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/faq', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: faqCat, question: faqQ, answer: faqA, isPublished: true }),
    });
    if (!res.ok) {
      onNotify('err', 'Falha ao salvar pergunta no FAQ.');
      return;
    }
    setFaqQ('');
    setFaqA('');
    onNotify('ok', 'Item publicado no FAQ público (/faq).');
    await loadGov();
  }

  async function handleDeleteFaq(id: string) {
    const res = await fetch(`/api/faq?id=${id}`, { method: 'DELETE' });
    if (res.ok) {
      onNotify('ok', 'Pergunta removida do FAQ.');
      await loadGov();
    }
  }

  async function handleContactStatus(id: string, status: string) {
    const res = await fetch('/api/contact', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status }),
    });
    if (res.ok) {
      onNotify('ok', `Status da mensagem atualizado para ${status}.`);
      await loadGov();
    }
  }

  if (loading && !usersData) {
    return (
      <div className="protege-card p-10 text-center text-xs text-slate-500">
        Carregando Gestão de Usuários RBAC, FAQ e Conformidade SUSEP 2026...
      </div>
    );
  }

  return (
    <div className="space-y-6 text-xs">
      {/* Gestão de Usuários e 9 Perfis RBAC */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 protege-card p-6 space-y-3">
          <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
            <Users className="w-4 h-4 text-[#155EEF]" /> Gestão de Usuários e Permissões RBAC ({usersData?.roles?.length ?? 10} Perfis)
          </h2>
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2">Usuário</th>
                  <th className="py-2 pr-2">Perfil RBAC</th>
                  <th className="py-2 pr-2">SUSEP</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(usersData?.users || []).map((u) => (
                  <tr key={u.id}>
                    <td className="py-2 pr-2">
                      <p className="font-bold text-[#0B1F3A]">{u.full_name}</p>
                      <p className="text-[11px] text-slate-500">{u.email}</p>
                    </td>
                    <td className="py-2 pr-2">
                      <select
                        aria-label={`Perfil de ${u.full_name}`}
                        value={u.role_code}
                        onChange={async (e) => {
                          const r = await fetch('/api/admin/users', {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ userId: u.id, roleCode: e.target.value }),
                          });
                          if (r.ok) {
                            onNotify('ok', `Perfil de ${u.full_name} atualizado.`);
                            await loadGov();
                          }
                        }}
                        className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px]"
                      >
                        {(usersData?.roles || []).map((r) => (
                          <option key={r.code} value={r.code}>{r.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 pr-2 font-mono text-[11px]">{u.susep_code || '—'}</td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await fetch('/api/admin/users', {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ userId: u.id, active: !u.active }),
                          });
                          if (r.ok) {
                            onNotify('ok', `Usuário ${u.active ? 'desativado' : 'ativado'}.`);
                            await loadGov();
                          }
                        }}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${u.active ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}
                      >
                        {u.active ? 'Ativo' : 'Inativo'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <form onSubmit={handleCreateUser} className="lg:col-span-5 protege-card p-6 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#0B1F3A]">Novo Usuário com Perfil RBAC</h3>
          <input required value={uName} onChange={(e) => setUName(e.target.value)} placeholder="Nome completo *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <input required type="email" value={uEmail} onChange={(e) => setUEmail(e.target.value)} placeholder="E-mail corporativo *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <input required type="password" minLength={8} value={uPassword} onChange={(e) => setUPassword(e.target.value)} placeholder="Senha inicial (mín. 8 chars) *" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <select value={uRole} onChange={(e) => setURole(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
            <option value="super_admin">Superadministrador</option>
            <option value="admin">Administrador</option>
            <option value="commercial_manager">Gerente Comercial</option>
            <option value="broker_susep">Corretor Habilitado SUSEP</option>
            <option value="seller">Consultor Comercial</option>
            <option value="support">Atendimento</option>
            <option value="finance">Financeiro</option>
            <option value="partner_admin">Parceiro Administrador</option>
            <option value="partner_agent">Parceiro Operador</option>
            <option value="customer">Cliente</option>
          </select>
          {(uRole === 'partner_admin' || uRole === 'partner_agent') && (
            <select required value={uPartnerId} onChange={(e) => setUPartnerId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
              <option value="">Vincular ao parceiro *</option>
              {partners.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          )}
          {uRole === 'broker_susep' && (
            <input value={uSusepCode} onChange={(e) => setUSusepCode(e.target.value)} placeholder="Registro oficial SUSEP do corretor" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          )}
          <button type="submit" className="w-full py-2.5 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
            Criar Usuário RBAC
          </button>
        </form>
      </div>

      {/* Habilitação SUSEP Real (sem código aleatório) + Gestão de FAQ */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleUpdateSusep} className="lg:col-span-5 protege-card p-6 space-y-3">
          <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#0D9488]" /> Validação Formal de Registro SUSEP (CNSP nº 493/2026)
          </h3>
          <p className="text-[11px] text-slate-600">
            Informe o número oficial de registro SUSEP verificado no portal da autarquia, os segmentos habilitados e a data de validade.
          </p>
          <select required value={susepSellerId} onChange={(e) => setSusepSellerId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white">
            <option value="">Selecione o corretor/consultor...</option>
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.display_name} ({s.susep_verified ? `SUSEP ${s.susep_code}` : 'Não habilitado'})
              </option>
            ))}
          </select>
          <input value={susepCodeInput} onChange={(e) => setSusepCodeInput(e.target.value)} placeholder="Número de registro SUSEP oficial" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <input value={susepSegmentsInput} onChange={(e) => setSusepSegmentsInput(e.target.value)} placeholder="Segmentos (ex.: auto, residencial, vida, empresarial)" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <input type="date" value={susepValidUntilInput} onChange={(e) => setSusepValidUntilInput(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={susepVerifiedInput} onChange={(e) => setSusepVerifiedInput(e.target.checked)} className="rounded" />
            <span>Marcar registro como verificado junto à SUSEP</span>
          </label>
          <button type="submit" className="w-full py-2.5 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF]">
            Salvar Habilitação SUSEP Verificada
          </button>
        </form>

        {/* Gestão de FAQ Público */}
        <div className="lg:col-span-7 protege-card p-6 space-y-4">
          <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
            <HelpCircle className="w-4 h-4 text-[#155EEF]" /> Gerenciador de FAQ Público (/faq) — {faqItems.length} item(ns)
          </h3>
          <form onSubmit={handleCreateFaq} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <select value={faqCat} onChange={(e) => setFaqCat(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
              <option value="seguros">Seguros</option>
              <option value="consorcios">Consórcios</option>
              <option value="contratacao">Contratação</option>
              <option value="institucional">Institucional</option>
              <option value="lgpd">LGPD</option>
            </select>
            <input required value={faqQ} onChange={(e) => setFaqQ(e.target.value)} placeholder="Nova pergunta..." className="sm:col-span-3 px-3 py-2 rounded-xl border border-slate-300" />
            <textarea required rows={2} value={faqA} onChange={(e) => setFaqA(e.target.value)} placeholder="Resposta clara e transparente..." className="sm:col-span-3 px-3 py-2 rounded-xl border border-slate-300" />
            <button type="submit" className="px-3 py-2 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7]">
              Publicar FAQ
            </button>
          </form>
          <div className="space-y-1.5 max-h-44 overflow-y-auto">
            {faqItems.map((f) => (
              <div key={f.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold uppercase text-[#0D9488]">{f.category}</span>
                  <p className="font-bold text-[#0B1F3A]">{f.question}</p>
                </div>
                <button type="button" onClick={() => handleDeleteFaq(f.id)} aria-label="Excluir FAQ" className="text-rose-600 hover:text-rose-800 p-1">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Mensagens da Área de Contato (/contato) */}
      <div className="protege-card p-6 space-y-3">
        <h3 className="text-sm font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
          <Mail className="w-4 h-4 text-[#0D9488]" /> Mensagens Recebidas pela Área de Contato (/contato)
        </h3>
        {contacts.length === 0 ? (
          <p className="text-slate-400">Nenhuma mensagem de contato recebida até o momento.</p>
        ) : (
          <div className="space-y-2 max-h-52 overflow-y-auto">
            {contacts.map((m) => (
              <div key={m.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap justify-between gap-2">
                <div>
                  <p className="font-bold text-[#0B1F3A]">[{m.department}] {m.subject} — {m.full_name} ({m.email})</p>
                  <p className="text-slate-600 mt-0.5">{m.message}</p>
                </div>
                <select
                  value={m.status}
                  onChange={(e) => handleContactStatus(m.id, e.target.value)}
                  className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white h-fit"
                >
                  <option value="new">Nova</option>
                  <option value="in_progress">Em atendimento</option>
                  <option value="answered">Respondida</option>
                  <option value="closed">Encerrada</option>
                </select>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Radar SUSEP 2026 + Auditoria + Consentimentos */}
      <div className="protege-card p-6 space-y-4">
        <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
          <Scale className="w-5 h-5 text-[#0D9488]" /> Radar Regulatório SUSEP 2026, Banco Central e LGPD
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[
            { norm: 'Resolução CNSP nº 493/2026', desc: 'Habilitação por segmento de corretores de seguros com gate técnico em /api/proposals e /api/proposals/[id]/accept.' },
            { norm: 'Lei nº 15.040/2024 + CNSP 496/2026', desc: 'Transparência de coberturas, franquias, carências e exclusões relevantes no comparador neutro.' },
            { norm: 'Lei 11.795/2008 + Res. BCB 285/2023 + LGPD', desc: 'Consórcios sem promessa de contemplação, RLS organizacional, rate limiting e portal do titular LGPD.' },
          ].map((item) => (
            <div key={item.norm} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <p className="font-bold text-[#0B1F3A]">{item.norm}</p>
              <p className="text-slate-600 leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2">
          <div className="lg:col-span-7 space-y-1.5 max-h-60 overflow-y-auto">
            <p className="font-bold text-[#0B1F3A]">Trilha de Auditoria Imutável (audit_logs)</p>
            {auditLogs.map((a) => (
              <div key={a.id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between gap-2 text-[11px]">
                <span>
                  <strong className={String(a.action).startsWith('compliance.') ? 'text-rose-700' : 'text-[#0B1F3A]'}>{a.action}</strong> • {a.entity_type} • {a.actor_name || a.actor_role || 'sistema'}
                </span>
                <span className="text-slate-400 shrink-0">{formatDateTimeBR(a.created_at)}</span>
              </div>
            ))}
          </div>
          <div className="lg:col-span-5 space-y-1.5 max-h-60 overflow-y-auto">
            <p className="font-bold text-[#0B1F3A]">Consentimentos LGPD (consent_records)</p>
            {consents.map((c) => (
              <div key={c.id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between gap-2 text-[11px]">
                <span><strong>{c.consent_type}</strong> ({c.profile_name || 'Visitante'})</span>
                <span className={c.granted ? 'font-bold text-emerald-700' : 'font-bold text-rose-700'}>{c.granted ? 'SIM' : 'NÃO'}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
