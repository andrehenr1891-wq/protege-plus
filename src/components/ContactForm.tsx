'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Send, CheckCircle2, AlertTriangle, Lock } from 'lucide-react';

export function ContactForm() {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [department, setDepartment] = useState<'comercial' | 'suporte' | 'parcerias' | 'ouvidoria' | 'lgpd'>('comercial');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [consentLgpd, setConsentLgpd] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName,
          email,
          phone: phone || null,
          department,
          subject,
          message,
          consentLgpd,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Verifique os campos obrigatórios.');
        return;
      }
      setSuccess(json.message);
      setFullName('');
      setEmail('');
      setPhone('');
      setSubject('');
      setMessage('');
      setConsentLgpd(false);
    } catch {
      setError('Erro de comunicação com o servidor.');
    } finally {
      setSubmitting(false);
    }
  }

  if (success) {
    return (
      <div className="protege-card p-8 space-y-4" id="contact-success-panel">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="w-7 h-7 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-xl font-extrabold text-[#0B1F3A]">Mensagem Recebida</h2>
            <p className="text-sm text-slate-600 mt-1">{success}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSuccess(null)}
          className="px-4 py-2 rounded-xl bg-[#0B1F3A] text-white text-xs font-semibold hover:bg-[#155EEF]"
        >
          Enviar outra mensagem
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="protege-card p-6 sm:p-8 space-y-4 text-xs" id="contact-form">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Nome completo *</label>
          <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Seu nome" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">E-mail *</label>
          <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@exemplo.com.br" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Telefone / WhatsApp</label>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(11) 99999-9999" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
        </div>
        <div className="space-y-1">
          <label className="font-semibold text-slate-700">Área de atendimento *</label>
          <select value={department} onChange={(e) => setDepartment(e.target.value as typeof department)} className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
            <option value="comercial">Comercial / Cotações (gera oportunidade no CRM)</option>
            <option value="suporte">Suporte ao Cliente / Apólices</option>
            <option value="parcerias">Parcerias com Seguradoras e Administradoras</option>
            <option value="ouvidoria">Ouvidoria / Conduta</option>
            <option value="lgpd">Encarregado de Dados (DPO / LGPD)</option>
          </select>
        </div>
      </div>

      <div className="space-y-1">
        <label className="font-semibold text-slate-700">Assunto *</label>
        <input required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Resumo da sua solicitação" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
      </div>

      <div className="space-y-1">
        <label className="font-semibold text-slate-700">Mensagem *</label>
        <textarea required rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Descreva como podemos ajudar..." className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
      </div>

      <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
        <input type="checkbox" required checked={consentLgpd} onChange={(e) => setConsentLgpd(e.target.checked)} className="mt-0.5 w-4 h-4 rounded border-slate-300" />
        <span className="text-slate-700">
          Autorizo o tratamento destes dados exclusivamente para retorno do meu atendimento, conforme a{' '}
          <Link href="/privacidade" className="text-[#155EEF] underline font-semibold">Política de Privacidade (LGPD)</Link>.
        </span>
      </label>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
        <span className="text-[11px] text-slate-500 flex items-center gap-1">
          <Lock className="w-3.5 h-3.5 text-[#0D9488]" /> Mensagem gravada e rastreada no painel administrativo
        </span>
        <button
          type="submit"
          disabled={submitting}
          id="contact-submit-btn"
          className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#155EEF] text-white font-semibold hover:bg-[#0E4BC7] disabled:opacity-50"
        >
          <Send className="w-4 h-4" />
          {submitting ? 'Enviando...' : 'Enviar Mensagem'}
        </button>
      </div>
    </form>
  );
}
