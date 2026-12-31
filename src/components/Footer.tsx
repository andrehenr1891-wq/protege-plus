import Link from 'next/link';
import { ShieldCheck, Lock, Scale } from 'lucide-react';

export function Footer() {
  return (
    <footer className="bg-[#0B1F3A] text-slate-300 mt-16 border-t border-slate-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 pb-10 border-b border-slate-800">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-xl font-extrabold tracking-tight text-white">
                PROTEGE<span className="text-[#14B8A6]">+</span>
              </span>
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              Proteção inteligente. Conquistas planejadas. Marketplace brasileiro de seguros, consórcios e soluções financeiras por meio de parceiros autorizados.
            </p>
            <div className="flex items-center gap-2 text-xs text-teal-300 pt-1">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Conformidade LGPD, CDC, SUSEP e Banco Central</span>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-white uppercase tracking-wider mb-3">
              Produtos e Ferramentas
            </h3>
            <ul className="space-y-2 text-sm">
              <li><Link href="/seguros" className="hover:text-white transition-colors">Seguros (Auto, Lar, Vida, Empresas)</Link></li>
              <li><Link href="/consorcios" className="hover:text-white transition-colors">Consórcios (Imóveis, Autos, Pesados)</Link></li>
              <li><Link href="/solucoes-financeiras" className="hover:text-white transition-colors">Financiamentos, Crédito e Assistências</Link></li>
              <li><Link href="/produtos" className="hover:text-white transition-colors">Catálogo Completo de Categorias</Link></li>
              <li><Link href="/comparador" className="hover:text-white transition-colors">Comparador de Seguros</Link></li>
              <li><Link href="/consorcios/simulador" className="hover:text-white transition-colors">Simulador de Consórcios</Link></li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-white uppercase tracking-wider mb-3">
              Portais e Educação
            </h3>
            <ul className="space-y-2 text-sm">
              <li><Link href="/cliente" className="hover:text-white transition-colors">Meu Painel de Proteção (Cliente)</Link></li>
              <li><Link href="/parceiro" className="hover:text-white transition-colors">Portal de Parceiros</Link></li>
              <li><Link href="/vendedor" className="hover:text-white transition-colors">Painel de Corretores e Consultores</Link></li>
              <li><Link href="/admin" className="hover:text-white transition-colors">Painel Administrativo e CRM</Link></li>
              <li><Link href="/seja-parceiro" className="hover:text-white transition-colors">Seja Parceiro (Seguradoras/Adm.)</Link></li>
              <li><Link href="/educacao" className="hover:text-white transition-colors">Central de Educação Financeira</Link></li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-white uppercase tracking-wider mb-3">
              Governança, FAQ e Contato
            </h3>
            <ul className="space-y-2 text-sm">
              <li><Link href="/faq" className="hover:text-white transition-colors">Perguntas Frequentes (FAQ)</Link></li>
              <li><Link href="/contato" className="hover:text-white transition-colors">Área de Contato e Atendimento</Link></li>
              <li><Link href="/privacidade" className="hover:text-white transition-colors">Política de Privacidade (LGPD)</Link></li>
              <li><Link href="/termos" className="hover:text-white transition-colors">Termos de Uso e Aviso Regulatório</Link></li>
              <li><Link href="/parceiros-autorizados" className="hover:text-white transition-colors">Parceiros Autorizados</Link></li>
              <li><Link href="/entrar" className="hover:text-white transition-colors">Acesso Seguro / Recuperação de Senha</Link></li>
            </ul>
          </div>
        </div>

        {/* Aviso Regulatório Obrigatório — Seção 15 */}
        <div className="pt-8 space-y-3 text-xs text-slate-400 leading-relaxed">
          <div className="flex items-start gap-2.5 bg-slate-900/70 border border-slate-800 rounded-xl p-4">
            <Scale className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
            <p>
              <strong className="text-slate-200">Aviso Legal e Regulatório Obrigatório:</strong> A <strong>PROTEGE+</strong> atua como plataforma digital de tecnologia, cotação, comparação e distribuição comercial conectada a parceiros devidamente autorizados. <strong>A PROTEGE+ NÃO é seguradora, NÃO é administradora de consórcios e NÃO é instituição financeira.</strong> Toda intermediação de contratos de seguro ocorre exclusivamente sob responsabilidade de corretores de seguros com registro ativo e habilitação por segmento verificada junto à <strong>SUSEP</strong> (Lei nº 4.594/1964, Lei nº 15.040/2024 e Resolução CNSP nº 493/2026). Grupos de consórcio são geridos exclusivamente por administradoras autorizadas pelo <strong>Banco Central do Brasil</strong> (Lei nº 11.795/2008 e Resolução BCB nº 285/2023), sem qualquer promessa ou garantia de contemplação imediata.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2">
            <span className="flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-teal-400" />
              Dados protegidos em conformidade com a LGPD (Lei nº 13.709/2018) • Moeda: Real (BRL) • Brasil
            </span>
            <span>© {new Date().getFullYear()} PROTEGE+ • Todos os direitos reservados.</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
