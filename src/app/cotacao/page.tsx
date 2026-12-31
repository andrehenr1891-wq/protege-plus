import type { Metadata } from 'next';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { getCurrentSession } from '@/lib/auth';
import { QuoteWizard, type CategoryOption, type ProductOption } from '@/components/QuoteWizard';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

export const metadata: Metadata = {
  title: 'Cotação Inteligente',
  description:
    'Solicite cotações reais de seguros, consórcios e soluções financeiras por meio de parceiros e corretores autorizados na PROTEGE+.',
};

export const dynamic = 'force-dynamic';

export default async function CotacaoPage({
  searchParams,
}: {
  searchParams: Promise<{ categoria?: string; segment?: string }>;
}) {
  const sp = await searchParams;
  const session = await getCurrentSession();
  const dbReady = isDatabaseConfigured();

  let categories: CategoryOption[] = [];
  let products: ProductOption[] = [];
  let dbError = false;

  if (dbReady) {
    try {
      const res = await withPublicContext(async (client) => {
        const [catRes, prodRes] = await Promise.all([
          client.query<CategoryOption>(
            `SELECT id, slug, name, segment, short_description, requires_susep_broker, dynamic_form_schema
             FROM public.product_categories WHERE is_active = TRUE ORDER BY sort_order ASC`
          ),
          client.query<ProductOption>(
            `SELECT pr.id, pr.category_id, pc.slug AS category_slug, pr.name, pr.summary,
                    pt.name AS partner_name, pr.quoting_modality, pr.availability_status, pr.is_demo
             FROM public.products pr
             JOIN public.product_categories pc ON pc.id = pr.category_id
             JOIN public.partners pt ON pt.id = pr.partner_id
             WHERE pr.active = TRUE AND pt.approval_status = 'approved'
             ORDER BY pr.availability_status ASC, pr.name ASC`
          ),
        ]);
        return { categories: catRes.rows, products: prodRes.rows };
      });
      categories = res.categories;
      products = res.products;
    } catch (err) {
      console.error('[CotacaoPage DB]', err);
      dbError = true;
    }
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#155EEF]">
          Motor de Cotação Inteligente PROTEGE+
        </p>
        <h1 className="text-3xl font-extrabold text-[#0B1F3A] mt-1">
          Solicite propostas reais com transparência
        </h1>
        <p className="text-sm text-slate-600 mt-2 max-w-2xl">
          Escolha a categoria, preencha os dados técnicos necessários e receba propostas válidas emitidas por parceiros autorizados e corretores habilitados na SUSEP. Nunca geramos ofertas fictícias.
        </p>
      </div>

      {!dbReady || dbError || categories.length === 0 ? (
        <DatabaseSetupNotice
          title={
            dbError
              ? 'Não foi possível conectar ao PostgreSQL para iniciar a cotação'
              : 'Motor de Cotação aguardando vinculação do banco PostgreSQL'
          }
          description="Como todas as cotações são gravadas de forma real e auditável (leads, protocolos, consentimentos LGPD e direcionamento a corretores SUSEP), é necessário vincular um banco Neon Postgres ou Supabase em Vercel Dashboard → Storage e clicar em Redeploy."
        />
      ) : (
        <QuoteWizard
          categories={categories}
          products={products}
          initialCategorySlug={sp.categoria}
          initialSegment={sp.segment}
          defaultEmail={session?.email}
          defaultName={session?.fullName}
        />
      )}
    </div>
  );
}
