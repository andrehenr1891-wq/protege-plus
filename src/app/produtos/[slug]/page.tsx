import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ArrowLeft, ShieldCheck, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { getCurrentSession } from '@/lib/auth';
import { QuoteWizard, type CategoryOption, type ProductOption } from '@/components/QuoteWizard';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';
import { QUOTING_MODALITIES, SEGMENT_LABELS } from '@/lib/format';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  if (!isDatabaseConfigured()) {
    return { title: 'Detalhes da Categoria' };
  }
  try {
    const cat = await withPublicContext(async (client) => {
      const { rows } = await client.query<{ name: string; seo_title: string | null; seo_description: string | null }>(
        `SELECT name, seo_title, seo_description FROM public.product_categories WHERE slug = $1 LIMIT 1`,
        [slug]
      );
      return rows[0];
    });
    if (!cat) return { title: 'Categoria não encontrada' };
    return {
      title: cat.seo_title || cat.name,
      description: cat.seo_description || `Cotação e comparação transparente de ${cat.name} na PROTEGE+.`,
    };
  } catch {
    return { title: 'Detalhes da Categoria' };
  }
}

export default async function CategoryDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const session = await getCurrentSession();

  if (!isDatabaseConfigured()) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        <Link href="/produtos" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#155EEF]">
          <ArrowLeft className="w-3.5 h-3.5" /> Voltar ao catálogo completo
        </Link>
        <DatabaseSetupNotice
          title="Detalhes da categoria aguardando conexão com PostgreSQL"
          description="Conecte o banco Neon Postgres ou Supabase na aba Storage do projeto na Vercel e faça Redeploy para carregar os formulários dinâmicos e produtos autorizados desta categoria."
        />
      </div>
    );
  }

  let category: (CategoryOption & { full_description: string; commercial_rules: Record<string, unknown> }) | null = null;
  let allCategories: CategoryOption[] = [];
  let products: Array<ProductOption & { coverages_info: string[]; exclusions_info: string[] }> = [];

  try {
    const res = await withPublicContext(async (client) => {
      const [catRes, allCatsRes, prodRes] = await Promise.all([
        client.query<CategoryOption & { full_description: string; commercial_rules: Record<string, unknown> }>(
          `SELECT id, slug, name, segment, short_description, full_description, requires_susep_broker, dynamic_form_schema, commercial_rules
           FROM public.product_categories WHERE slug = $1 AND is_active = TRUE LIMIT 1`,
          [slug]
        ),
        client.query<CategoryOption>(
          `SELECT id, slug, name, segment, short_description, requires_susep_broker, dynamic_form_schema
           FROM public.product_categories WHERE is_active = TRUE ORDER BY sort_order ASC`
        ),
        client.query<ProductOption & { coverages_info: string[]; exclusions_info: string[] }>(
          `SELECT pr.id, pr.category_id, pc.slug AS category_slug, pr.name, pr.summary,
                  pt.name AS partner_name, pr.quoting_modality, pr.availability_status, pr.is_demo,
                  pr.coverages_info, pr.exclusions_info
           FROM public.products pr
           JOIN public.product_categories pc ON pc.id = pr.category_id
           JOIN public.partners pt ON pt.id = pr.partner_id
           WHERE pr.active = TRUE AND pt.approval_status = 'approved'`
        ),
      ]);
      return {
        category: catRes.rows[0] ?? null,
        allCategories: allCatsRes.rows,
        products: prodRes.rows,
      };
    });
    category = res.category;
    allCategories = res.allCategories;
    products = res.products;
  } catch (err) {
    console.error('[CategoryDetailPage DB]', err);
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        <Link href="/produtos" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#155EEF]">
          <ArrowLeft className="w-3.5 h-3.5" /> Voltar ao catálogo completo
        </Link>
        <DatabaseSetupNotice title="Erro temporário ao consultar o catálogo no banco PostgreSQL" />
      </div>
    );
  }

  if (!category) notFound();
  const catProducts = products.filter((p) => p.category_slug === category.slug);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <Link href="/produtos" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#155EEF]">
        <ArrowLeft className="w-3.5 h-3.5" /> Voltar ao catálogo completo
      </Link>

      <div className="protege-card p-6 sm:p-8 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-1 rounded-full bg-teal-50 text-[#0D9488] text-xs font-bold">
            {SEGMENT_LABELS[category.segment]}
          </span>
          {category.requires_susep_broker && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 text-[#155EEF] text-xs font-semibold">
              <ShieldCheck className="w-3.5 h-3.5" /> Intermediação exclusiva por corretor SUSEP
            </span>
          )}
        </div>
        <h1 className="text-3xl font-extrabold text-[#0B1F3A]">{category.name}</h1>
        <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-3xl">
          {category.full_description}
        </p>

        {catProducts.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4">
            {catProducts.map((pr) => (
              <div key={pr.id} className="rounded-xl border border-slate-200 p-4 bg-slate-50/70 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#0B1F3A]">{pr.name}</h2>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      pr.availability_status === 'available'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {pr.availability_status === 'available'
                      ? QUOTING_MODALITIES[pr.quoting_modality].short
                      : 'Indisponível'}
                  </span>
                </div>
                <p className="text-xs text-slate-600">{pr.summary}</p>
                <div className="space-y-1">
                  {(pr.coverages_info || []).slice(0, 3).map((cov, idx) => (
                    <p key={idx} className="text-xs text-slate-700 flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" />
                      {cov}
                    </p>
                  ))}
                  {(pr.exclusions_info || []).slice(0, 2).map((exc, idx) => (
                    <p key={idx} className="text-xs text-amber-800 flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      Ponto de atenção: {exc}
                    </p>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <QuoteWizard
        categories={allCategories}
        products={products}
        initialCategorySlug={category.slug}
        defaultEmail={session?.email}
        defaultName={session?.fullName}
      />
    </div>
  );
}
