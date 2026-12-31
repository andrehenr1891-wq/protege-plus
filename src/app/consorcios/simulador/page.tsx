import type { Metadata } from 'next';
import { ConsortiumSimulator } from '@/components/ConsortiumSimulator';

export const metadata: Metadata = {
  title: 'Simulador de Consórcios',
  description:
    'Simule consórcios de imóveis, automóveis, motos, caminhões, máquinas e serviços com custos discriminados e comparação entre administradoras autorizadas pelo Banco Central.',
};

export default function SimuladorConsorciosPage() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#0D9488]">
          Planejamento Patrimonial Sem Juros
        </p>
        <h1 className="text-3xl font-extrabold text-[#0B1F3A] mt-1">
          Simulador Transparente de Consórcios
        </h1>
        <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
          Compare taxa de administração, fundo de reserva, seguro prestamista, índice de reajuste e modalidades de lance entre administradoras reguladas pelo Banco Central.
        </p>
      </div>
      <ConsortiumSimulator />
    </div>
  );
}
