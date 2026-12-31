import Link from 'next/link';
import Image from 'next/image';
import {
  ShieldCheck,
  Calculator,
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  ArrowRight,
  BookOpen,
  Scale,
  FileCheck2,
  Sparkles,
  Car,
  Home,
  HeartHandshake,
  KeyRound,
  Landmark,
} from 'lucide-react';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { SEGMENT_LABELS } from '@/lib/format';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const dbReady = isDatabaseConfigured();
  let categories: Array<{
    id: string;
    slug: string;
    name: string;
    segment: string;
    short_description: string;
    requires_susep_broker: boolean;
  }> = [];
  let partnersCount = 0;
  let posts: Array<{
    slug: string;
    title: string;
    category_tag: string;
    read_time_minutes: number;
    excerpt: string;
  }> = [];
  let demoProposalsCount = 0;

  if (dbReady) {
    try {
      const res = await withPublicContext(async (client) => {
        const [catRes, ptRes, postRes, propRes] = await Promise.all([
          client.query<(typeof categories)[number]>(
            `SELECT id, slug, name, segment, short_description, requires_susep_broker
             FROM public.product_categories WHERE is_active = TRUE ORDER BY sort_order ASC`
          ),
          client.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count FROM public.partners WHERE approval_status = 'approved' AND active = TRUE`
          ),
          client.query<(typeof posts)[number]>(
            `SELECT slug, title, category_tag, read_time_minutes, excerpt FROM public.blog_posts WHERE published = TRUE ORDER BY published_at DESC LIMIT 3`
          ),
          client.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count FROM public.proposals WHERE status = 'sent'`
          ),
        ]);
        return {
          categories: catRes.rows,
          partnersCount: Number(ptRes.rows[0]?.count ?? 0),
          posts: postRes.rows,
          demoProposalsCount: Number(propRes.rows[0]?.count ?? 0),
        };
      });
      categories = res.categories;
      partnersCount = res.partnersCount;
      posts = res.posts;
      demoProposalsCount = res.demoProposalsCount;
    } catch (err) {
      console.error('[HomePage DB]', err);
    }
  }

  const seguros = categories.filter((c) => c.segment === 'seguros');
  const consorcios = categories.filter((c) => c.segment === 'consorcios');
  const financeiras = categories.filter((c) => c.segment === 'solucoes_financeiras');

  return (
    <div>
      {/* HERO INSTITUCIONAL & COMERCIAL */}
      <section className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#0D9488]">
                <ShieldCheck className="w-4 h-4" />
                Marketplace Brasileiro • Parceiros Autorizados SUSEP e BCB
              </div>

              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-[#0B1F3A] leading-[1.12]">
                Proteção inteligente. Conquistas planejadas.
              </h1>

              <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
                Cote e compare propostas reais de <strong>seguros</strong>, simule <strong>consórcios</strong> com custos discriminados e conecte-se a <strong>soluções financeiras</strong> por meio de parceiros e corretores devidamente habilitados — sem letras miúdas nem ofertas fictícias.
              </p>

              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  href="/cotacao"
                  id="hero-cta-quote"
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-[#155EEF] text-white font-semibold text-sm hover:bg-[#0E4BC7] transition-colors shadow-sm"
                >
                  Solicitar Cotação Inteligente
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  href="/comparador"
                  id="hero-cta-compare"
                  className="inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-[#0B1F3A] text-white font-semibold text-sm hover:bg-[#143258] transition-colors"
                >
                  <ArrowLeftRight className="w-4 h-4 text-[#14B8A6]" />
                  Comparador de Seguros
                </Link>
                <Link
                  href="/consorcios/simulador"
                  id="hero-cta-consortium"
                  className="inline-flex items-center gap-2 px-5 py-3.5 rounded-xl border border-slate-300 bg-white text-[#0B1F3A] font-semibold text-sm hover:bg-slate-50 transition-colors"
                >
                  <Calculator className="w-4 h-4 text-[#0D9488]" />
                  Simular Consórcio
                </Link>
              </div>

              <div className="grid grid-cols-3 gap-4 pt-4 border-t border-slate-200 max-w-lg">
                <div>
                  <p className="text-2xl font-extrabold text-[#0B1F3A] tabular-nums">{categories.length}</p>
                  <p className="text-xs text-slate-500">Categorias com fluxos próprios</p>
                </div>
                <div>
                  <p className="text-2xl font-extrabold text-[#0B1F3A] tabular-nums">{partnersCount}</p>
                  <p className="text-xs text-slate-500">Parceiros cadastrados [DEMO]</p>
                </div>
                <div>
                  <p className="text-2xl font-extrabold text-[#0D9488] tabular-nums">{demoProposalsCount}</p>
                  <p className="text-xs text-slate-500">Propostas comparáveis prontas</p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-xl bg-[#0B1F3A]">
                <Image
                  src="/images/hero-protege.jpg"
                  alt="Residência moderna e veículo protegidos com planejamento financeiro PROTEGE+"
                  width={1024}
                  height={768}
                  priority
                  className="w-full h-auto object-cover"
                />
                <div className="bg-[#0B1F3A]/95 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs">
                    <CheckCircle2 className="w-4 h-4 text-[#14B8A6] shrink-0" />
                    <span>Comparação transparente de franquias, limites e exclusões</span>
                  </div>
                  <Link
                    href="/cliente"
                    className="text-xs font-semibold text-[#14B8A6] hover:text-teal-200 inline-flex items-center gap-1"
                  >
                    Meu Painel de Proteção <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* TRÊS SEGMENTOS DO CATÁLOGO MODULAR */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-10">
        {!dbReady && (
          <DatabaseSetupNotice
            title="Ambiente online na Vercel — aguardando vinculação do banco PostgreSQL"
            description="A interface pública, o Simulador Matemático de Consórcios e a Assistente Virtual PROTEGE+ já estão ativos. Para ativar o catálogo completo de 18 categorias, cotações reais, comparador, login e painéis com persistência, conecte Neon Postgres ou Supabase em Vercel Dashboard → Storage e clique em Redeploy."
          />
        )}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#155EEF] mb-1">
              Catálogo Modular PROTEGE+
            </p>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-[#0B1F3A]">
              Soluções completas para pessoas físicas, famílias e empresas
            </h2>
          </div>
          <Link
            href="/produtos"
            className="text-sm font-semibold text-[#155EEF] hover:underline inline-flex items-center gap-1"
          >
            Ver todas as {categories.length > 0 ? categories.length : 18} categorias <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Seguros */}
          <div className="protege-card p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4">
                <span className="w-11 h-11 rounded-xl bg-[#0B1F3A] text-white flex items-center justify-center">
                  <Car className="w-5 h-5 text-[#14B8A6]" />
                </span>
                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-blue-50 text-[#155EEF]">
                  Corretor SUSEP Obrigatório
                </span>
              </div>
              <h3 className="text-xl font-bold text-[#0B1F3A] mb-2">{SEGMENT_LABELS.seguros}</h3>
              <p className="text-sm text-slate-600 mb-5">
                Automóvel, Moto, Residencial, Vida, Acidentes Pessoais, Viagem, Empresarial e Equipamentos com comparação clara de coberturas e exclusões.
              </p>
              <div className="flex flex-wrap gap-1.5 mb-6">
                {seguros.map((c) => (
                  <Link
                    key={c.slug}
                    href={`/produtos/${c.slug}`}
                    className="text-xs px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-[#155EEF] hover:text-white transition-colors"
                  >
                    {c.name.replace('Seguro ', '')}
                  </Link>
                ))}
              </div>
            </div>
            <Link
              href="/cotacao?segment=seguros"
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#0B1F3A] text-white text-sm font-semibold hover:bg-[#155EEF] transition-colors"
            >
              Cotar Seguros <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          {/* Consórcios */}
          <div className="protege-card p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4">
                <span className="w-11 h-11 rounded-xl bg-[#0D9488] text-white flex items-center justify-center">
                  <KeyRound className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-teal-50 text-[#0D9488]">
                  Regulação Banco Central
                </span>
              </div>
              <h3 className="text-xl font-bold text-[#0B1F3A] mb-2">{SEGMENT_LABELS.consorcios}</h3>
              <p className="text-sm text-slate-600 mb-5">
                Imóveis, Automóveis, Motos, Caminhões, Máquinas e Serviços com discriminação de taxa de administração, fundo de reserva e índice de reajuste.
              </p>
              <div className="flex flex-wrap gap-1.5 mb-6">
                {consorcios.map((c) => (
                  <Link
                    key={c.slug}
                    href={`/produtos/${c.slug}`}
                    className="text-xs px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-[#0D9488] hover:text-white transition-colors"
                  >
                    {c.name.replace('Consórcio de ', '')}
                  </Link>
                ))}
              </div>
            </div>
            <Link
              href="/consorcios/simulador"
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#0D9488] text-white text-sm font-semibold hover:bg-teal-700 transition-colors"
            >
              Abrir Simulador de Consórcios <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          {/* Soluções Financeiras */}
          <div className="protege-card p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4">
                <span className="w-11 h-11 rounded-xl bg-[#155EEF] text-white flex items-center justify-center">
                  <Landmark className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
                  Parceiros Autorizados
                </span>
              </div>
              <h3 className="text-xl font-bold text-[#0B1F3A] mb-2">Soluções Complementares</h3>
              <p className="text-sm text-slate-600 mb-5">
                Financiamentos, Crédito, Refinanciamentos com garantia e Assistências 24h via instituições parceiras com exibição transparente do CET.
              </p>
              <div className="flex flex-wrap gap-1.5 mb-6">
                {financeiras.map((c) => (
                  <Link
                    key={c.slug}
                    href={`/produtos/${c.slug}`}
                    className="text-xs px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-[#155EEF] hover:text-white transition-colors"
                  >
                    {c.name}
                  </Link>
                ))}
              </div>
            </div>
            <Link
              href="/produtos?segment=solucoes_financeiras"
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl border border-slate-300 bg-white text-[#0B1F3A] text-sm font-semibold hover:bg-slate-50 transition-colors"
            >
              Explorar Soluções Financeiras <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* CONSÓRCIO & CONQUISTAS PLANEJADAS — DESTAQUE EDITORIAL */}
      <section className="bg-white border-y border-slate-200 py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 rounded-2xl overflow-hidden border border-slate-200 shadow-md">
            <Image
              src="/images/consorcio-protege.jpg"
              alt="Planejamento de aquisição imobiliária com consórcio transparente PROTEGE+"
              width={1024}
              height={576}
              className="w-full h-auto object-cover"
            />
          </div>
          <div className="lg:col-span-6 space-y-5">
            <p className="text-xs font-bold uppercase tracking-wider text-[#0D9488]">
              Transparência em 3 Modalidades de Cotação
            </p>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-[#0B1F3A]">
              Operação comercial legítima desde o primeiro dia, pronta para escala nacional
            </h2>
            <div className="space-y-3.5 text-sm text-slate-600">
              <div className="flex items-start gap-3">
                <FileCheck2 className="w-5 h-5 text-[#155EEF] shrink-0 mt-0.5" />
                <div>
                  <strong className="text-[#0B1F3A]">Cotação Manual Assistida:</strong> solicitação estruturada entra no CRM Kanban e recebe propostas reais emitidas por corretores SUSEP e parceiros.
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Sparkles className="w-5 h-5 text-[#0D9488] shrink-0 mt-0.5" />
                <div>
                  <strong className="text-[#0B1F3A]">Conectores de API Independentes:</strong> arquitetura plugável por fornecedor com credenciais criptografadas em servidor (AES-256-GCM), webhooks HMAC e logs sanitizados — sem jamais simular integrações inexistentes.
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Building2 className="w-5 h-5 text-[#0B1F3A] shrink-0 mt-0.5" />
                <div>
                  <strong className="text-[#0B1F3A]">Redirecionamento Autorizado:</strong> encaminhamento rastreado para portais oficiais de contratação de parceiros quando aplicável.
                </div>
              </div>
            </div>
            <div className="pt-2 flex flex-wrap gap-3">
              <Link
                href="/parceiros-autorizados"
                className="px-5 py-2.5 rounded-xl bg-[#0B1F3A] text-white text-sm font-semibold hover:bg-[#143258] transition-colors"
              >
                Conhecer Parceiros Autorizados
              </Link>
              <Link
                href="/entrar"
                className="px-5 py-2.5 rounded-xl border border-slate-300 text-[#0B1F3A] text-sm font-semibold hover:bg-slate-50 transition-colors"
              >
                Acessar Portais (Cliente / Admin / Parceiro / Vendedor)
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* CONFORMIDADE REGULATÓRIA & EDUCAÇÃO FINANCEIRA */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-12">
        <div className="bg-[#0B1F3A] rounded-2xl p-6 sm:p-8 text-white grid grid-cols-1 md:grid-cols-4 gap-6">
          <div className="space-y-1.5">
            <Scale className="w-5 h-5 text-[#14B8A6]" />
            <h3 className="text-sm font-bold">SUSEP 2026 & Lei 15.040/24</h3>
            <p className="text-xs text-slate-300">
              Gate técnico impede intermediação de seguros sem corretor SUSEP verificado por segmento (Resolução CNSP nº 493/2026).
            </p>
          </div>
          <div className="space-y-1.5">
            <Home className="w-5 h-5 text-[#14B8A6]" />
            <h3 className="text-sm font-bold">Consórcios BCB 285/2023</h3>
            <p className="text-xs text-slate-300">
              Custos discriminados, distinção clara entre estimativa e proposta oficial e proibição absoluta de promessa de contemplação imediata.
            </p>
          </div>
          <div className="space-y-1.5">
            <HeartHandshake className="w-5 h-5 text-[#14B8A6]" />
            <h3 className="text-sm font-bold">LGPD & Direitos do Titular</h3>
            <p className="text-xs text-slate-300">
              Consentimento auditado com IP e versão de política, controle de canais, portabilidade JSON e exclusão no Painel do Cliente.
            </p>
          </div>
          <div className="space-y-1.5">
            <ShieldCheck className="w-5 h-5 text-[#14B8A6]" />
            <h3 className="text-sm font-bold">Isolamento RLS em Banco</h3>
            <p className="text-xs text-slate-300">
              Políticas nativas de Row-Level Security no PostgreSQL asseguram que nenhum parceiro veja oportunidades ou comissões de terceiros.
            </p>
          </div>
        </div>

        {/* Blog Educativo */}
        <div>
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-6">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#0D9488] mb-1">
                Educação para Decisões Seguras
              </p>
              <h2 className="text-2xl font-extrabold text-[#0B1F3A]">
                Guias práticos antes de contratar seu seguro ou consórcio
              </h2>
            </div>
            <Link href="/educacao" className="text-sm font-semibold text-[#155EEF] hover:underline inline-flex items-center gap-1">
              Ver todos os artigos <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {posts.map((post) => (
              <Link
                key={post.slug}
                href={`/educacao/${post.slug}`}
                className="protege-card protege-card-hover p-6 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-3">
                    <span className="font-semibold text-[#155EEF]">{post.category_tag}</span>
                    <span className="inline-flex items-center gap-1">
                      <BookOpen className="w-3.5 h-3.5" /> {post.read_time_minutes} min
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-[#0B1F3A] leading-snug mb-2">
                    {post.title}
                  </h3>
                  <p className="text-sm text-slate-600 line-clamp-3">{post.excerpt}</p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#0D9488]">
                  Ler guia completo <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
