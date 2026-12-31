'use client';

import { useState } from 'react';
import Link from 'next/link';
import { MessageSquare, X, Send, ShieldAlert, ArrowRight, UserRound } from 'lucide-react';

interface ChatMsg {
  role: 'user' | 'assistant';
  text: string;
  suggestedAction?: { label: string; href: string };
  disclaimer?: string;
}

const QUICK_PROMPTS = [
  'Como funciona a franquia do seguro auto?',
  'Como funciona o lance e sorteio no consórcio?',
  'Quais documentos preciso para cotar?',
  'Quero falar com um corretor habilitado',
];

export function AiAssistantWidget() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      role: 'assistant',
      text: 'Olá! Sou a assistente virtual da PROTEGE+. Tiro dúvidas sobre coberturas, franquias, lances de consórcio e documentação, e encaminho você a um corretor habilitado SUSEP ou consultor. Como posso ajudar?',
      disclaimer:
        'Respostas informativas — não inventamos preços ou coberturas nem substituímos a validação de um corretor habilitado.',
    },
  ]);

  async function sendMessage(text: string, requestHumanHandoff = false) {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    setMessages((prev) => [...prev, { role: 'user', text: trimmed }]);
    setInput('');
    setLoading(true);

    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          conversationId,
          requestHumanHandoff,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          { role: 'assistant', text: data.error || 'Não foi possível processar sua pergunta agora.' },
        ]);
        return;
      }
      if (data.conversationId) setConversationId(data.conversationId);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.answer,
          suggestedAction: data.suggestedAction,
          disclaimer: data.disclaimer,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: 'Erro de conexão com o atendimento virtual. Tente novamente.' },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed bottom-5 right-5 z-50">
      {open ? (
        <div
          className="w-[360px] max-w-[calc(100vw-2rem)] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
          role="dialog"
          aria-label="Assistente Virtual PROTEGE+"
        >
          <div className="bg-[#0B1F3A] text-white px-4 py-3.5 flex items-center justify-between">
            <div>
              <p className="text-sm font-bold leading-tight">Assistente Virtual PROTEGE+</p>
              <p className="text-[11px] text-teal-300">Orientação transparente • Transbordo humano</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Fechar assistente"
              className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-3.5 space-y-3 max-h-[360px] overflow-y-auto bg-slate-50/60">
            {messages.map((m, idx) => (
              <div key={idx} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-line ${
                    m.role === 'user'
                      ? 'bg-[#155EEF] text-white rounded-br-sm'
                      : 'bg-white border border-slate-200 text-slate-700 rounded-bl-sm shadow-xs'
                  }`}
                >
                  {m.text}
                  {m.suggestedAction && (
                    <div className="mt-2.5 pt-2 border-t border-slate-100">
                      <Link
                        href={m.suggestedAction.href}
                        onClick={() => setOpen(false)}
                        className="inline-flex items-center gap-1 text-[#155EEF] font-semibold hover:underline"
                      >
                        {m.suggestedAction.label}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  )}
                </div>
                {m.disclaimer && (
                  <p className="text-[10px] text-slate-500 mt-1 flex items-start gap-1 max-w-[92%]">
                    <ShieldAlert className="w-3 h-3 shrink-0 mt-0.5 text-teal-600" />
                    <span>{m.disclaimer}</span>
                  </p>
                )}
              </div>
            ))}

            {messages.length <= 2 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => sendMessage(q)}
                    className="text-[11px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:border-[#155EEF] hover:text-[#155EEF] transition-colors text-left"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="p-3 bg-white border-t border-slate-200 space-y-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Digite sua dúvida sobre seguros ou consórcios..."
                className="flex-1 text-xs px-3 py-2 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#155EEF]/30 focus:border-[#155EEF]"
                disabled={loading}
              />
              <button
                type="submit"
                disabled={loading || !input.trim()}
                aria-label="Enviar mensagem"
                className="p-2 rounded-xl bg-[#155EEF] text-white hover:bg-[#0E4BC7] disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
            <button
              type="button"
              onClick={() => sendMessage('Solicito encaminhamento para um consultor humano habilitado.', true)}
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-medium text-[#0B1F3A] bg-slate-100 hover:bg-slate-200 transition-colors"
            >
              <UserRound className="w-3.5 h-3.5 text-[#0D9488]" />
              Falar com consultor / corretor habilitado SUSEP
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          id="ai-assistant-toggle"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-2.5 px-4 py-3 rounded-full bg-[#0B1F3A] text-white shadow-lg hover:bg-[#155EEF] transition-all hover:scale-[1.02]"
        >
          <MessageSquare className="w-5 h-5 text-[#14B8A6]" />
          <span className="text-sm font-semibold hidden sm:inline">Assistente PROTEGE+</span>
        </button>
      )}
    </div>
  );
}
