import type { Metadata } from 'next';
import Link from 'next/link';
import { Landmark, ArrowRight, Scale } from 'lucide-react';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Soluções Financeiras — Financiamentos, Crédito, Refinanciamentos e Assistências | PROTEGE+',
  description:
    'Consulte financiamentos, crédito, refinanciamentos e assistências distribuídos por parceiros financeiros devidamente autorizados.',
};

export default async function SolucoesFinanceirasPage() {
  const dbReady = isDatabaseConfigured();
  let categories: Array<{ id: string; slug: string; name: string; short_description: string }> = [];

  if (dbReady) {
    try {
      categories = await withPublicContext(async (client) => {
        const { rows } = await client.query(
          `SELECT id, slug, name, short_description FROM public.product_categories WHERE segment = 'solucoes_financeiras' AND is_active = TRUE ORDER BY sort_order ASC`
        );
        return rows;
      });
    } catch (err) {
      console.error('[solucoes-financeiras page]', err);
    }
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      <section className="rounded-3xl bg-[#0B1F3A] text-white p-8 sm:p-12 space-y-4">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#14B8A6]">
          <Landmark className="w-4 h-4" /> Planos e Soluções Financeiras via Parceiros Autorizados
        </span>
        <h1 className="text-3xl sm:text-4xl font-extrabold">
          Financiamentos, crédito, refinanciamentos e assistências complementares
        </h1>
        <p className="text-sm sm:text-base text-slate-300 max-w-3xl">
          Solicite análise transparente junto a instituições financeiras e correspondentes parceiros autorizados, sempre com Custo Efetivo Total (CET) e aprovação condicionada à política de crédito do fornecedor.
        </p>
        <Link href="/cotacao?segment=solucoes_financeiras" className="inline-block px-5 py-3 rounded-xl bg-[#155EEF] text-white text-sm font-semibold hover:bg-[#0E4BC7]">
          Solicitar Análise de Solução Financeira
        </Link>
      </section>

      {!dbReady ? (
        <DatabaseSetupNotice />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {categories.map((cat) => (
            <div key={cat.id} className="protege-card p-6 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <span className="text-[11px] font-bold text-[#155EEF] uppercase">Soluções Financeiras</span>
                <h2 className="text-lg font-extrabold text-[#0B1F3A]">{cat.name}</h2>
                <p className="text-xs text-slate-600 leading-relaxed">{cat.short_description}</p>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
                <Link href={`/produtos/${cat.slug}`} className="font-bold text-[#0B1F3A] hover:text-[#155EEF]">
                  Ver condições e formulário
                </Link>
                <Link href={`/cotacao?category=${cat.slug}`} className="inline-flex items-center gap-1 font-bold text-[#155EEF] hover:underline">
                  Solicitar análise <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-2xl bg-slate-100 border border-slate-200 p-5 text-xs text-slate-700 flex items-start gap-2.5">
        <Scale className="w-4 h-4 text-[#0D9488] shrink-0 mt-0.5" />
        <p>
          <strong>Aviso legal:</strong> A PROTEGE+ não é instituição financeira e não concede crédito próprio. Todas as condições, taxas, CET e aprovação dependem exclusivamente da análise da instituição parceira autorizada pelo Banco Central.
        </p>
      </div>
    </div>
  );
}
