'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ShieldCheck, AlertTriangle, ArrowRight } from 'lucide-react';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

function CadastroForm() {
  const searchParams = useSearchParams();
  const initialRef = searchParams.get('ref') || '';

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [personType, setPersonType] = useState<'PF' | 'PJ'>('PF');
  const [cpfCnpj, setCpfCnpj] = useState('');
  const [phone, setPhone] = useState('');
  const [referralCodeUsed, setReferralCodeUsed] = useState(initialRef);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);
  const [allowWhatsapp, setAllowWhatsapp] = useState(false);
  const [allowMarketing, setAllowMarketing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dbMissing, setDbMissing] = useState(false);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => {
        if (d?.database === 'not_configured') setDbMissing(true);
      })
      .catch(() => {});
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName,
          email,
          password,
          personType,
          cpfCnpj,
          phone,
          referralCodeUsed,
          acceptedTerms,
          acceptedPrivacy,
          allowWhatsapp,
          allowMarketing,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Erro ao criar cadastro.');
        return;
      }
      window.location.assign('/cliente');
    } catch {
      setError('Erro de conexão ao registrar conta.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-xl mx-auto px-4 sm:px-6 py-12 space-y-6">
      {dbMissing && (
        <DatabaseSetupNotice
          compact
          title="Cadastro real aguardando vinculação do banco PostgreSQL"
          description="Conecte Neon Postgres ou Supabase em Vercel Dashboard → Storage e faça Redeploy para ativar o registro de contas e consentimentos LGPD."
        />
      )}
      <div className="protege-card p-6 sm:p-8 space-y-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#0D9488] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4" /> Cadastro com Conformidade LGPD
          </p>
          <h1 className="text-2xl font-extrabold text-[#0B1F3A] mt-1">
            Crie seu Meu Painel de Proteção
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Acompanhe cotações, propostas, apólices, vencimentos, consórcios e preferências de privacidade em um só lugar.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" id="register-form">
          <div className="grid grid-cols-2 gap-2">
            {(['PF', 'PJ'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setPersonType(t)}
                className={`py-2 rounded-xl border text-xs font-semibold ${
                  personType === t
                    ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {t === 'PF' ? 'Pessoa Física (CPF)' : 'Empresa (CNPJ)'}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="reg-name" className="block text-xs font-semibold text-slate-700">
              {personType === 'PF' ? 'Nome completo' : 'Razão Social'} *
            </label>
            <input
              id="reg-name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="reg-email" className="block text-xs font-semibold text-slate-700">
                E-mail *
              </label>
              <input
                id="reg-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="reg-pass" className="block text-xs font-semibold text-slate-700">
                Senha (mín. 8 caracteres) *
              </label>
              <input
                id="reg-pass"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="reg-doc" className="block text-xs font-semibold text-slate-700">
                {personType === 'PF' ? 'CPF' : 'CNPJ'}
              </label>
              <input
                id="reg-doc"
                type="text"
                value={cpfCnpj}
                onChange={(e) => setCpfCnpj(e.target.value)}
                placeholder={personType === 'PF' ? '000.000.000-00' : '00.000.000/0001-00'}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="reg-phone" className="block text-xs font-semibold text-slate-700">
                Telefone / WhatsApp
              </label>
              <input
                id="reg-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(11) 99999-9999"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="reg-ref" className="block text-xs font-semibold text-slate-700">
              Código de indicação (opcional)
            </label>
            <input
              id="reg-ref"
              type="text"
              value={referralCodeUsed}
              onChange={(e) => setReferralCodeUsed(e.target.value)}
              placeholder="Ex.: MARINA-PROT26"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
            />
          </div>

          <div className="space-y-2.5 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                id="reg-terms"
                type="checkbox"
                required
                checked={acceptedTerms}
                onChange={(e) => setAcceptedTerms(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Li e aceito os{' '}
                <Link href="/termos" className="text-[#155EEF] font-semibold underline">
                  Termos de Uso e Aviso Regulatório
                </Link>{' '}
                (obrigatório).
              </span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                id="reg-privacy"
                type="checkbox"
                required
                checked={acceptedPrivacy}
                onChange={(e) => setAcceptedPrivacy(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Li e concordo com a{' '}
                <Link href="/privacidade" className="text-[#155EEF] font-semibold underline">
                  Política de Privacidade (LGPD)
                </Link>{' '}
                (obrigatório).
              </span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={allowWhatsapp}
                onChange={(e) => setAllowWhatsapp(e.target.checked)}
                className="mt-0.5"
              />
              <span>Autorizo avisos de propostas e vencimentos via WhatsApp (opcional).</span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={allowMarketing}
                onChange={(e) => setAllowMarketing(e.target.checked)}
                className="mt-0.5"
              />
              <span>Desejo receber conteúdos educativos e campanhas por e-mail (opcional).</span>
            </label>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            id="register-submit-btn"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl bg-[#155EEF] text-white text-sm font-semibold hover:bg-[#0E4BC7] disabled:opacity-50"
          >
            {loading ? 'Criando conta...' : 'Criar Conta e Acessar Painel'}
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <p className="text-xs text-slate-600 text-center">
          Já possui cadastro?{' '}
          <Link href="/entrar" className="font-bold text-[#155EEF] hover:underline">
            Fazer login
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function CadastroPage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-sm text-slate-500">Carregando...</div>}>
      <CadastroForm />
    </Suspense>
  );
}
