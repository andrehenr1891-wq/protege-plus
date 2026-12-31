import type { Metadata } from 'next';
import { getCurrentSession } from '@/lib/auth';
import { InsuranceComparator } from '@/components/InsuranceComparator';

export const metadata: Metadata = {
  title: 'Comparador de Seguros',
  description:
    'Compare propostas válidas de seguradoras parceiras lado a lado: coberturas, franquias, limites de indenização, assistências e exclusões relevantes.',
};

export const dynamic = 'force-dynamic';

export default async function ComparadorPage() {
  const session = await getCurrentSession();
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#155EEF]">
          Comparador Profissional de Seguros
        </p>
        <h1 className="text-3xl font-extrabold text-[#0B1F3A] mt-1">
          Compare propostas reais lado a lado
        </h1>
        <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
          Todas as informações provêm de propostas registradas por parceiros e corretores habilitados na SUSEP. Dados de demonstração exibem selo <strong>DEMO</strong>.
        </p>
      </div>
      <InsuranceComparator isAuthenticated={Boolean(session)} />
    </div>
  );
}
