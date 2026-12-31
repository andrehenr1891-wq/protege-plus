import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Política de Privacidade (LGPD)',
  description: 'Como a PROTEGE+ trata, protege e permite exercer seus direitos previstos na Lei Geral de Proteção de Dados (Lei nº 13.709/2018).',
};

export default function PrivacidadePage() {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#0D9488]">Versão 2026.1 • LGPD</p>
        <h1 className="text-3xl font-extrabold text-[#0B1F3A] mt-1">Política de Privacidade e Proteção de Dados</h1>
      </div>

      <div className="protege-card p-6 sm:p-8 space-y-5 text-sm text-slate-700 leading-relaxed">
        <section className="space-y-2">
          <h2 className="text-base font-extrabold text-[#0B1F3A]">1. Controlador e Finalidade</h2>
          <p>
            A plataforma <strong>PROTEGE+</strong> realiza o tratamento de dados pessoais em estrita conformidade com a <strong>Lei nº 13.709/2018 (LGPD)</strong>, exclusivamente para: (i) elaboração de cotações e comparação de propostas de seguros, consórcios e soluções financeiras junto a parceiros autorizados; (ii) atendimento consultivo e pós-venda; (iii) cumprimento de obrigações legais e regulatórias junto à SUSEP, Banco Central do Brasil e Receita Federal.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-extrabold text-[#0B1F3A]">2. Compartilhamento Estrito e Isolamento de Parceiros</h2>
          <p>
            Seus dados somente são compartilhados com seguradoras, administradoras de consórcios, corretoras e instituições financeiras parceiras mediante seu consentimento registrado em <code>consent_records</code>. Nossa arquitetura aplica isolamento rigoroso em banco de dados (Row-Level Security — RLS), impedindo que um parceiro acesse informações de oportunidades pertencentes a terceiros.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-extrabold text-[#0B1F3A]">3. Direitos do Titular (Art. 18 da LGPD)</h2>
          <p>
            A qualquer momento, no{' '}
            <Link href="/cliente" className="text-[#155EEF] font-semibold underline">
              Meu Painel de Proteção
            </Link>
            , você pode: alterar preferências de comunicação (e-mail, WhatsApp, marketing), baixar cópia integral dos seus dados em formato estruturado JSON (portabilidade) e protocolar pedido formal de exclusão/anonimização (ressalvados os prazos de guarda legal obrigatória do Art. 16 da LGPD).
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-extrabold text-[#0B1F3A]">4. Segurança e Auditoria</h2>
          <p>
            Senhas são armazenadas com derivação criptográfica <code>scrypt</code> e salt individual; credenciais de integrações de parceiros são criptografadas com AES-256-GCM exclusivamente em servidor; operações críticas ficam registradas em trilha imutável de auditoria.
          </p>
        </section>
      </div>
    </div>
  );
}
