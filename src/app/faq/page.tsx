import type { Metadata } from 'next';
import Link from 'next/link';
import { HelpCircle, ArrowRight } from 'lucide-react';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { FaqAccordion, type FaqRow } from '@/components/FaqAccordion';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Perguntas Frequentes (FAQ) | PROTEGE+',
  description:
    'Tire suas dúvidas sobre cotações de seguros, simulador de consórcios, regulação SUSEP 2026, Banco Central e LGPD na PROTEGE+.',
};

export default async function FaqPage() {
  const dbReady = isDatabaseConfigured();
  let items: FaqRow[] = [];

  if (dbReady) {
    try {
      items = await withPublicContext(async (client) => {
        const { rows } = await client.query<FaqRow>(
          `SELECT id, category, question, answer FROM public.faq_items WHERE is_published = TRUE ORDER BY sort_order ASC, created_at ASC`
        );
        return rows;
      });
    } catch (err) {
      console.error('[faq page]', err);
    }
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div className="rounded-3xl bg-[#0B1F3A] text-white p-8 sm:p-10 space-y-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#14B8A6]">
          <HelpCircle className="w-4 h-4" /> Central de Dúvidas — Gerenciada em Tempo Real
        </span>
        <h1 className="text-3xl font-extrabold">Perguntas Frequentes (FAQ)</h1>
        <p className="text-sm text-slate-300 max-w-2xl">
          Respostas claras sobre cotações, contratação verificável, normas SUSEP 2026, regras do Banco Central para consórcios e seus direitos na LGPD.
        </p>
      </div>

      {!dbReady ? <DatabaseSetupNotice /> : <FaqAccordion items={items} />}

      <div className="protege-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50">
        <div>
          <p className="text-sm font-extrabold text-[#0B1F3A]">Ainda precisa de orientação personalizada?</p>
          <p className="text-xs text-slate-600 mt-0.5">
            Fale diretamente com nossa equipe comercial, suporte ou encarregado de dados (LGPD).
          </p>
        </div>
        <Link
          href="/contato"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#155EEF] text-white text-xs font-semibold hover:bg-[#0E4BC7] w-fit"
        >
          Ir para Área de Contato <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
}
