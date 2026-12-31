'use client';

import Link from 'next/link';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-16">
      <div className="protege-card p-8 text-center space-y-5">
        <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-extrabold text-[#0B1F3A]">
            Não foi possível carregar esta página agora
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Ocorreu uma instabilidade temporária ao processar sua solicitação. Nenhum dado foi perdido.
          </p>
          {error?.digest && (
            <p className="text-[11px] font-mono text-slate-400">Código de referência: {error.digest}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#155EEF] text-white text-sm font-semibold hover:bg-[#0E4BC7]"
          >
            <RefreshCw className="w-4 h-4" /> Tentar novamente
          </button>
          <Link
            href="/"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 text-[#0B1F3A] text-sm font-semibold hover:bg-slate-50"
          >
            <Home className="w-4 h-4" /> Voltar ao início
          </Link>
        </div>
      </div>
    </div>
  );
}
