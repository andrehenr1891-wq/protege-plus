'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { KeyRound, CheckCircle2, AlertTriangle } from 'lucide-react';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

export default function RecuperarSenhaPage() {
  const [step, setStep] = useState<'request' | 'confirm'>('request');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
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

  async function handleRequest(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Erro ao solicitar token.');
        return;
      }
      setMessage(data.message);
      if (data.devResetToken) {
        setToken(data.devResetToken);
      }
      setStep('confirm');
    } catch {
      setError('Erro de conexão ao solicitar recuperação.');
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirm(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Token inválido ou expirado.');
        return;
      }
      setMessage(data.message);
    } catch {
      setError('Erro de conexão ao redefinir senha.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-md mx-auto px-4 py-12 space-y-5">
      {dbMissing && (
        <DatabaseSetupNotice
          compact
          title="Recuperação de senha aguardando banco PostgreSQL"
          description="Conecte Neon Postgres ou Supabase em Vercel Dashboard → Storage e clique em Redeploy para ativar a emissão de tokens de uso único."
        />
      )}
      <div className="protege-card p-6 sm:p-8 space-y-6">
        <div>
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#155EEF] uppercase">
            <KeyRound className="w-4 h-4" /> Recuperação Segura
          </span>
          <h1 className="text-2xl font-extrabold text-[#0B1F3A] mt-1">Redefinir senha</h1>
        </div>

        {message && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{message}</span>
          </div>
        )}
        {error && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {step === 'request' ? (
          <form onSubmit={handleRequest} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="reset-email" className="block text-xs font-semibold text-slate-700">
                E-mail cadastrado
              </label>
              <input
                id="reset-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-[#155EEF] text-white text-sm font-semibold hover:bg-[#0E4BC7] disabled:opacity-50"
            >
              {loading ? 'Gerando token...' : 'Enviar instruções de recuperação'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleConfirm} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="reset-token" className="block text-xs font-semibold text-slate-700">
                Token de recuperação (uso único)
              </label>
              <input
                id="reset-token"
                type="text"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="reset-newpass" className="block text-xs font-semibold text-slate-700">
                Nova senha (mín. 8 caracteres)
              </label>
              <input
                id="reset-newpass"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-[#0B1F3A] text-white text-sm font-semibold hover:bg-[#155EEF] disabled:opacity-50"
            >
              {loading ? 'Atualizando senha...' : 'Confirmar nova senha'}
            </button>
          </form>
        )}

        <p className="text-xs text-center text-slate-600">
          <Link href="/entrar" className="font-semibold text-[#155EEF] hover:underline">
            Voltar para o login
          </Link>
        </p>
      </div>
    </div>
  );
}
