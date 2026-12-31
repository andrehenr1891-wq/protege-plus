import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowRight, ShieldCheck, KeyRound, Landmark, AlertCircle } from 'lucide-react';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { QUOTING_MODALITIES, SEGMENT_LABELS } from '@/lib/format';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

export const metadata: Metadata = {
  title: 'Catálogo de Produtos',
  description:
    'Explore todas as categorias de seguros, consórcios e soluções financeiras da PROTEGE+ com regras comerciais e parceiros autorizados.',
};

export const dynamic = 'force-dynamic';

export default async function ProdutosPage({
  searchParams,
}: {
  searchParams: Promise<{ segment?: string }>;
}) {
  const sp = await searchParams;
  const activeSegment = sp.segment || 'all';
  const dbReady = isDatabaseConfigured();

  let categories: Array<{
    id: string;
    slug: string;
    name: string;
    segment: string;
    short_description: string;
    requires_susep_broker: boolean;
  }> = [];
  let products: Array<{
    id: string;
    category_slug: string;
    name: string;
    partner_name: string;
    quoting_modality: 'manual_assisted' | 'api_automated' | 'partner_redirect';
    availability_status: string;
    is_demo: boolean;
  }> = [];
  let dbError = false;

  if (dbReady) {
    try {
      const res = await withPublicContext(async (client) => {
        const [catRes, prodRes] = await Promise.all([
          client.query<(typeof categories)[number]>(
            `SELECT id, slug, name, segment, short_description, requires_susep_broker
             FROM public.product_categories WHERE is_active = TRUE ORDER BY sort_order ASC`
          ),
          client.query<(typeof products)[number]>(
            `SELECT pr.id, pc.slug AS category_slug, pr.name, pt.name AS partner_name, pr.quoting_modality, pr.availability_status, pr.is_demo
             FROM public.products pr
             JOIN public.product_categories pc ON pc.id = pr.category_id
             JOIN public.partners pt ON pt.id = pr.partner_id
             WHERE pr.active = TRUE AND pt.approval_status = 'approved'`
          ),
        ]);
        return { categories: catRes.rows, products: prodRes.rows };
      });
      categories = res.categories;
      products = res.products;
    } catch (err) {
      console.error('[ProdutosPage DB]', err);
      dbError = true;
    }
  }

  const filtered =
    activeSegment === 'all' ? categories : categories.filter((c) => c.segment === activeSegment);

  const countBySeg = (seg: string) => categories.filter((c) => c.segment === seg).length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#155EEF]">
            Catálogo Modular de Proteção e Planejamento
          </p>
          <h1 className="text-3xl font-extrabold text-[#0B1F3A] mt-1">
            Seguros, Consórcios e Soluções Financeiras
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
            Cada categoria possui página dedicada, formulário dinâmico próprio, regras comerciais e atendimento com parceiros autorizados. Produtos em homologação são sinalizados transparentemente como indisponíveis.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {[
            { key: 'all', label: `Todos (${categories.length})` },
            { key: 'seguros', label: `Seguros (${countBySeg('seguros')})` },
            { key: 'consorcios', label: `Consórcios (${countBySeg('consorcios')})` },
            { key: 'solucoes_financeiras', label: `Soluções Financeiras (${countBySeg('solucoes_financeiras')})` },
          ].map((tab) => (
            <Link
              key={tab.key}
              href={tab.key === 'all' ? '/produtos' : `/produtos?segment=${tab.key}`}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                activeSegment === tab.key
                  ? 'bg-[#0B1F3A] text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </Link>
          ))}
        </div>
      </div>

      {(!dbReady || dbError) && (
        <DatabaseSetupNotice
          title={
            dbError
              ? 'Não foi possível consultar o banco PostgreSQL neste momento'
              : 'Catálogo modular aguardando vinculação do banco PostgreSQL'
          }
          description="Para manter total transparência e nunca exibir produtos fictícios fora do banco, as 18 categorias de Seguros, Consórcios e Soluções Financeiras e os produtos de parceiros autorizados são carregados diretamente do PostgreSQL. Conecte o banco Neon ou Supabase na aba Storage da Vercel e clique em Redeploy."
        />
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filtered.map((cat) => {
          const catProds = products.filter((p) => p.category_slug === cat.slug);
          const availableCount = catProds.filter((p) => p.availability_status === 'available').length;
          return (
            <div key={cat.slug} className="protege-card protege-card-hover p-6 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#0D9488]">
                    {cat.segment === 'seguros' ? (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    ) : cat.segment === 'consorcios' ? (
                      <KeyRound className="w-3.5 h-3.5" />
                    ) : (
                      <Landmark className="w-3.5 h-3.5" />
                    )}
                    {SEGMENT_LABELS[cat.segment]}
                  </span>
                  {cat.requires_susep_broker && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-[#155EEF]">
                      Corretor SUSEP
                    </span>
                  )}
                </div>

                <h2 className="text-lg font-bold text-[#0B1F3A] mb-1.5">{cat.name}</h2>
                <p className="text-sm text-slate-600 leading-relaxed">{cat.short_description}</p>

                <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5">
                  {catProds.length > 0 ? (
                    catProds.map((p) => (
                      <div key={p.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-700 truncate font-medium">{p.name}</span>
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            p.availability_status === 'available'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {p.availability_status === 'available'
                            ? QUOTING_MODALITIES[p.quoting_modality].short
                            : 'Indisponível'}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-slate-500 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 text-slate-400" />
                      Cotação assistida sob demanda junto a parceiros elegíveis.
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <Link
                  href={`/produtos/${cat.slug}`}
                  className="text-xs font-semibold text-[#0B1F3A] hover:text-[#155EEF]"
                >
                  Detalhes e Regras ({availableCount} disp.)
                </Link>
                <Link
                  href={`/cotacao?categoria=${cat.slug}`}
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#155EEF] text-white text-xs font-semibold hover:bg-[#0E4BC7]"
                >
                  Cotar <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
