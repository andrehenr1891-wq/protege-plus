import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldCheck, Plug, Scale, Building2, CheckCircle2, ArrowRight } from 'lucide-react';
import { PartnerApplicationForm } from '@/components/PartnerApplicationForm';

export const metadata: Metadata = {
  title: 'Seja Parceiro — Seguradoras, Administradoras e Corretoras | PROTEGE+',
  description:
    'Credencie sua seguradora, administradora de consórcios, corretora ou plataforma de multicálculo no marketplace PROTEGE+ com integração oficial via API e isolamento RLS.',
};

export default function SejaParceiroPage() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
      <section className="rounded-3xl bg-[#0B1F3A] text-white p-8 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-7 space-y-4">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#14B8A6]">
            <Building2 className="w-4 h-4" /> Central de Parcerias PROTEGE+
          </span>
          <h1 className="text-3xl sm:text-4xl font-extrabold leading-tight">
            Distribua seguros, consórcios e soluções financeiras com governança e integração oficial
          </h1>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
            Conecte sua seguradora, administradora de consórcios, corretora ou plataforma de multicálculo a um marketplace estruturado com conformidade SUSEP 2026, Banco Central, LGPD e isolamento criptográfico de dados por parceiro.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href="/parceiros-autorizados"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold"
            >
              Ver parceiros atuais <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <Link
              href="/entrar"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#14B8A6] text-[#0B1F3A] hover:bg-teal-400 text-xs font-bold"
            >
              Já sou parceiro — Acessar Portal
            </Link>
          </div>
        </div>

        <div className="lg:col-span-5 grid grid-cols-1 gap-3 text-xs">
          {[
            {
              icon: Plug,
              title: 'Arquitetura Modular de Integração',
              desc: 'Suporte a API REST/JSON, OAuth2, Multicálculo, Open Insurance, Webhooks HMAC, redirecionamento autorizado ou fluxo assistido.',
            },
            {
              icon: ShieldCheck,
              title: 'Isolamento Absoluto (PostgreSQL RLS)',
              desc: 'Cada parceiro visualiza exclusivamente seus leads, propostas, contratos e borderôs — zero exposição a concorrentes.',
            },
            {
              icon: Scale,
              title: 'Conformidade SUSEP 2026 & BCB',
              desc: 'Gate técnico de corretor habilitado por segmento, transparência CDC/Lei 15.040/2024 e confirmação verificável de emissão.',
            },
          ].map((item) => (
            <div key={item.title} className="p-4 rounded-2xl bg-white/5 border border-white/10 flex items-start gap-3">
              <item.icon className="w-5 h-5 text-[#14B8A6] shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-white">{item.title}</p>
                <p className="text-slate-300 mt-0.5 leading-relaxed">{item.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-5 space-y-5">
          <div className="protege-card p-6 space-y-4">
            <h2 className="text-lg font-extrabold text-[#0B1F3A]">Etapas de Homologação de Parceiros</h2>
            <ol className="space-y-3 text-xs text-slate-700">
              {[
                'Cadastro comercial e validação do CNPJ e registro SUSEP ou autorização Banco Central.',
                'Reunião de alinhamento e definição de produtos autorizados e condições contratuais em ambiente privado.',
                'Assinatura do contrato comercial e upload documental na Central de Parcerias.',
                'Configuração segura de credenciais (AES-256-GCM) e teste real de conectividade em homologação.',
                'Ativação comercial no motor multi-provedor e liberação do Portal Isolado do Parceiro.',
              ].map((step, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#0D9488] shrink-0 mt-0.5" />
                  <span>
                    <strong>Passo {i + 1}:</strong> {step}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="lg:col-span-7">
          <PartnerApplicationForm />
        </div>
      </section>
    </div>
  );
}
