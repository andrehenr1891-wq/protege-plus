import Link from 'next/link';
import { Database, ArrowRight } from 'lucide-react';

export function DatabaseSetupNotice({
  title = 'Banco de dados PostgreSQL ainda não vinculado neste ambiente',
  description = 'A aplicação PROTEGE+ está online na Vercel, mas ainda não há uma variável DATABASE_URL / POSTGRES_URL conectada ao projeto. Conecte um banco Neon Postgres ou Supabase na aba Storage do projeto na Vercel e clique em Redeploy — as 41 tabelas, políticas RLS e dados de homologação serão aplicados automaticamente no build.',
  compact = false,
}: {
  title?: string;
  description?: string;
  compact?: boolean;
}) {
  return (
    <div
      role="status"
      className={`rounded-2xl border border-amber-300 bg-amber-50/90 text-amber-950 ${
        compact ? 'p-4' : 'p-6 sm:p-7'
      } space-y-3`}
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
          <Database className="w-5 h-5" />
        </div>
        <div className="space-y-1.5 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-200/80 text-amber-950">
              Configuração Pendente de Infraestrutura
            </span>
          </div>
          <h2 className={`${compact ? 'text-sm' : 'text-base sm:text-lg'} font-extrabold text-[#0B1F3A]`}>
            {title}
          </h2>
          <p className="text-xs sm:text-sm text-amber-950/90 leading-relaxed">{description}</p>
          {!compact && (
            <div className="pt-2 flex flex-wrap items-center gap-3 text-xs">
              <Link
                href="/consorcios/simulador"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B1F3A] text-white font-semibold hover:bg-[#155EEF] transition-colors"
              >
                Usar Simulador de Consórcios <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <Link
                href="/api/health"
                className="inline-flex items-center gap-1 font-semibold text-[#0B1F3A] underline hover:text-[#155EEF]"
              >
                Verificar status em /api/health
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
