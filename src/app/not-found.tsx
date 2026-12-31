import Link from 'next/link';
import { ShieldCheck, ArrowRight, Home } from 'lucide-react';

export default function NotFoundPage() {
  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-16">
      <div className="protege-card p-8 text-center space-y-5">
        <div className="w-12 h-12 rounded-2xl bg-[#0B1F3A] text-[#14B8A6] flex items-center justify-center mx-auto">
          <ShieldCheck className="w-6 h-6" />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-[#0D9488]">Erro 404</p>
          <h1 className="text-2xl font-extrabold text-[#0B1F3A]">Página não encontrada</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            O endereço acessado não existe ou foi movido. Utilize o menu principal ou os atalhos abaixo para continuar na PROTEGE+.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link
            href="/"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0B1F3A] text-white text-sm font-semibold hover:bg-[#155EEF]"
          >
            <Home className="w-4 h-4" /> Página Inicial
          </Link>
          <Link
            href="/produtos"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 text-[#0B1F3A] text-sm font-semibold hover:bg-slate-50"
          >
            Ver Catálogo de Produtos <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>
    </div>
  );
}
