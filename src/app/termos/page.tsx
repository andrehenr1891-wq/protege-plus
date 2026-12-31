import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Termos de Uso e Aviso Regulatório',
  description: 'Termos de uso, responsabilidades regulatórias SUSEP 2026, Banco Central (Consórcios) e Código de Defesa do Consumidor da PROTEGE+.',
};

export default function TermosPage() {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#155EEF]">Versão 2026.1 • SUSEP • BCB • CDC</p>
        <h1 className="text-3xl font-extrabold text-[#0B1F3A] mt-1">Termos de Uso e Conformidade Regulatória</h1>
      </div>

      <div className="protege-card p-6 sm:p-8 space-y-5 text-sm text-slate-700 leading-relaxed">
        <section className="space-y-2">
          <h2 className="text-base font-extrabold text-[#0B1F3A]">1. Natureza Jurídica da Plataforma</h2>
          <p>
            A <strong>PROTEGE+</strong> é uma plataforma tecnológica de marketplace, cotação, comparação e gestão comercial. <strong>A PROTEGE+ não é seguradora, não é administradora de consórcios e não concede crédito diretamente.</strong> Os contratos são celebrados diretamente entre o consumidor e a seguradora, administradora ou instituição financeira parceira autorizada.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-extrabold text-[#0B1F3A]">2. Intermediação de Seguros e Normas SUSEP 2026</h2>
          <p>
            Toda intermediação de seguros e percepção de comissão de corretagem exige participação de corretor de seguros habilitado e ativo na <strong>SUSEP</strong> no segmento correspondente, observando a <strong>Lei nº 4.594/1964</strong>, o <strong>Marco Legal dos Seguros (Lei nº 15.040/2024)</strong>, a <strong>Resolução CNSP nº 493/2026</strong> (habilitação por segmento), a <strong>Resolução CNSP nº 496/2026</strong> e as <strong>Resoluções SUSEP nº 111/2026 e nº 112/2026</strong>.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-extrabold text-[#0B1F3A]">3. Consórcios e Normas do Banco Central</h2>
          <p>
            As simulações realizadas no Simulador de Consórcios constituem <strong>estimativas educativas</strong> e não representam oferta vinculante nem garantia de contemplação imediata. Conforme a <strong>Lei nº 11.795/2008</strong> e a <strong>Resolução BCB nº 285/2023</strong>, a contemplação ocorre exclusivamente por sorteio (obrigatório antes dos lances) ou lance nas assembleias da administradora autorizada.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-extrabold text-[#0B1F3A]">4. Assistente Virtual e Transparência (CDC)</h2>
          <p>
            O assistente virtual da plataforma tem caráter exclusivamente informativo e educacional, não substitui validação técnica humana e é programado para não inventar preços, coberturas ou condições contratuais. Antes da operação comercial em produção, contratos comerciais e regras de premiação por indicação devem passar por validação jurídica especializada.
          </p>
        </section>
      </div>
    </div>
  );
}
