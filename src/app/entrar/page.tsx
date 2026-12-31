'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Lock, ArrowRight, AlertTriangle, Users } from 'lucide-react';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

const DEMO_ACCOUNTS = [
  { label: 'Super Admin (SUSEP Verificado)', email: 'admin@protegemais.demo', role: '/admin' },
  { label: 'Cliente — Meu Painel de Proteção', email: 'cliente@protegemais.demo', role: '/cliente' },
  { label: 'Corretora SUSEP Habilitada', email: 'corretor@protegemais.demo', role: '/vendedor' },
  { label: 'Vendedor Consórcios (sem SUSEP)', email: 'vendedor@protegemais.demo', role: '/vendedor' },
  { label: 'Parceiro Seguradora A (Horizonte)', email: 'parceiro.seg@protegemais.demo', role: '/parceiro' },
  { label: 'Parceiro Consórcio B (Planalto)', email: 'parceiro.cons@protegemais.demo', role: '/parceiro' },
];

function LoginForm() {
  const searchParams = useSearchParams();
  const nextUrl = searchParams.get('next');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Falha ao autenticar.');
        return;
      }
      window.location.assign(nextUrl || data.redirectTo || '/cliente');
    } catch {
      setError('Erro de comunicação com o servidor.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-6">
      {dbMissing && (
        <DatabaseSetupNotice
          compact
          title="Autenticação e painéis aguardando vinculação do banco PostgreSQL"
          description="As sessões reais, RBAC, isolamento RLS e contas de homologação abaixo dependem do PostgreSQL. Conecte Neon Postgres ou Supabase em Vercel Dashboard → Storage e clique em Redeploy."
        />
      )}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      <div className="lg:col-span-6 protege-card p-6 sm:p-8 space-y-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#155EEF]">Acesso Seguro PROTEGE+</p>
          <h1 className="text-2xl font-extrabold text-[#0B1F3A] mt-1">Entrar na sua conta</h1>
          <p className="text-sm text-slate-600 mt-1">
            Acesse o Meu Painel de Proteção, Portal de Parceiros, Painel do Consultor ou Super Admin.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" id="login-form">
          <div className="space-y-1.5">
            <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700">
              E-mail
            </label>
            <input
              id="login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="seu@email.com.br"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF]"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700">
                Senha
              </label>
              <Link href="/recuperar-senha" className="text-xs font-semibold text-[#155EEF] hover:underline">
                Esqueci minha senha
              </Link>
            </div>
            <input
              id="login-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF]"
            />
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            id="login-submit-btn"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl bg-[#155EEF] text-white text-sm font-semibold hover:bg-[#0E4BC7] disabled:opacity-50"
          >
            <Lock className="w-4 h-4" />
            {loading ? 'Autenticando...' : 'Entrar'}
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <p className="text-xs text-slate-600 text-center pt-2 border-t border-slate-200">
          Ainda não tem conta?{' '}
          <Link href="/cadastro" className="font-bold text-[#155EEF] hover:underline">
            Criar cadastro gratuito
          </Link>
        </p>
      </div>

      {/* Painel transparente de contas de demonstração (Seção 21 — claramente identificadas como fictícias) */}
      <div className="lg:col-span-6 protege-card p-6 space-y-4 bg-slate-50/70">
        <div className="flex items-center gap-2">
          <Users className="w-5 h-5 text-[#0D9488]" />
          <div>
            <h2 className="text-sm font-extrabold text-[#0B1F3A]">
              Contas de Homologação e Demonstração [FICTÍCIAS]
            </h2>
            <p className="text-xs text-slate-600">
              Clique em um perfil para preencher o acesso e validar RBAC, isolamento RLS e gate SUSEP. Senha padrão: <code className="bg-white px-1.5 py-0.5 rounded border border-slate-200 font-semibold">Protege@2026</code>
            </p>
          </div>
        </div>

        <div className="space-y-2">
          {DEMO_ACCOUNTS.map((acc) => (
            <button
              key={acc.email}
              type="button"
              onClick={() => {
                setEmail(acc.email);
                setPassword('Protege@2026');
              }}
              className="w-full text-left p-3 rounded-xl bg-white border border-slate-200 hover:border-[#155EEF] transition-colors flex items-center justify-between gap-2"
            >
              <div>
                <p className="text-xs font-bold text-[#0B1F3A]">{acc.label}</p>
                <p className="text-[11px] text-slate-500">{acc.email}</p>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                DEMO • {acc.role}
              </span>
            </button>
          ))}
        </div>
      </div>
      </div>
    </div>
  );
}

export default function EntrarPage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-sm text-slate-500">Carregando...</div>}>
      <LoginForm />
    </Suspense>
  );
}
