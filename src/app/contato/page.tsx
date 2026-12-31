import type { Metadata } from 'next';
import Link from 'next/link';
import { MessageSquare, ShieldCheck, Building2, HelpCircle } from 'lucide-react';
import { ContactForm } from '@/components/ContactForm';

export const metadata: Metadata = {
  title: 'Área de Contato | PROTEGE+',
  description:
    'Entre em contato com a equipe comercial, suporte, parcerias ou encarregado de dados (LGPD) da PROTEGE+.',
};

export default function ContatoPage() {
  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      <div className="rounded-3xl bg-[#0B1F3A] text-white p-8 sm:p-10 space-y-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#14B8A6]">
          <MessageSquare className="w-4 h-4" /> Atendimento e Canais Oficiais
        </span>
        <h1 className="text-3xl font-extrabold">Fale com a equipe PROTEGE+</h1>
        <p className="text-sm text-slate-300 max-w-2xl">
          Todas as mensagens são registradas no banco de dados com protocolo auditável. Solicitações comerciais geram automaticamente oportunidade no CRM para retorno de corretor ou consultor habilitado.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-4 space-y-4">
          <div className="protege-card p-5 space-y-2">
            <ShieldCheck className="w-5 h-5 text-[#155EEF]" />
            <h2 className="text-sm font-extrabold text-[#0B1F3A]">Atendimento Comercial & Seguros</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Para cotações completas com formulário dinâmico por produto, utilize o motor oficial de cotação.
            </p>
            <Link href="/cotacao" className="inline-block text-xs font-bold text-[#155EEF] hover:underline">
              Ir para Cotação Inteligente →
            </Link>
          </div>
          <div className="protege-card p-5 space-y-2">
            <Building2 className="w-5 h-5 text-[#0D9488]" />
            <h2 className="text-sm font-extrabold text-[#0B1F3A]">Seguradoras e Administradoras</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Quer integrar sua API ou distribuir produtos na plataforma? Use o formulário dedicado de credenciamento.
            </p>
            <Link href="/seja-parceiro" className="inline-block text-xs font-bold text-[#0D9488] hover:underline">
              Acessar Seja Parceiro →
            </Link>
          </div>
          <div className="protege-card p-5 space-y-2">
            <HelpCircle className="w-5 h-5 text-slate-700" />
            <h2 className="text-sm font-extrabold text-[#0B1F3A]">Dúvidas Frequentes</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Consulte regras de SUSEP 2026, consórcios (BCB) e LGPD antes de abrir sua solicitação.
            </p>
            <Link href="/faq" className="inline-block text-xs font-bold text-[#0B1F3A] hover:underline">
              Consultar FAQ →
            </Link>
          </div>
        </div>

        <div className="lg:col-span-8">
          <ContactForm />
        </div>
      </div>
    </div>
  );
}
