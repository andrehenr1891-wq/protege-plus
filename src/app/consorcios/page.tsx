import type { Metadata } from 'next';
import Link from 'next/link';
import { Calculator, ArrowRight, Scale, Building2 } from 'lucide-react';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Consórcios — Imóveis, Automóveis, Caminhões, Máquinas e Serviços | PROTEGE+',
  description:
    'Planeje conquistas sem juros com administradoras de consórcios autorizadas pelo Banco Central. Simulador transparente e cotações reais.',
};

export default async function ConsorciosPage() {
  const dbReady = isDatabaseConfigured();
  let categories: Array<{ id: string; slug: string; name: string; short_description: string }> = [];
  let admins: Array<{ id: string; name: string; bcb_authorization_code: string; default_admin_fee_pct: string; default_adjustment_index: string; is_demo: boolean }> = [];

  if (dbReady) {
    try {
      const res = await withPublicContext(async (client) => {
        const cRes = await client.query(
          `SELECT id, slug, name, short_description FROM public.product_categories WHERE segment = 'consorcios' AND is_active = TRUE ORDER BY sort_order ASC`
        );
        const aRes = await client.query(
          `SELECT id, name, bcb_authorization_code, default_admin_fee_pct::text, default_adjustment_index, is_demo
           FROM public.consortium_administrators WHERE active = TRUE ORDER BY is_demo ASC, name ASC`
        );
        return { categories: cRes.rows, admins: aRes.rows };
      });
      categories = res.categories;
      admins = res.admins;
    } catch (err) {
      console.error('[consorcios page]', err);
    }
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      <section className="rounded-3xl bg-[#0B1F3A] text-white p-8 sm:p-12 space-y-4">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#14B8A6]">
          <Calculator className="w-4 h-4" /> Consórcios Autorizados pelo Banco Central
        </span>
        <h1 className="text-3xl sm:text-4xl font-extrabold">
          Conquistas planejadas com custos 100% discriminados e zero promessa irreal
        </h1>
        <p className="text-sm sm:text-base text-slate-300 max-w-3xl">
          Compare taxa de administração, fundo de reserva, seguro prestamista, índice de reajuste e regras oficiais de sorteio e lance conforme a Lei nº 11.795/2008 e a Resolução BCB nº 285/2023.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link href="/consorcios/simulador" className="px-5 py-3 rounded-xl bg-[#14B8A6] text-[#0B1F3A] text-sm font-bold hover:bg-teal-400">
            Abrir Simulador de Consórcios
          </Link>
          <Link href="/cotacao?segment=consorcios" className="px-5 py-3 rounded-xl bg-white/10 text-white text-sm font-semibold hover:bg-white/20">
            Solicitar Grupo Oficial de Administradora
          </Link>
        </div>
      </section>

      {!dbReady ? (
        <DatabaseSetupNotice />
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {categories.map((cat) => (
              <div key={cat.id} className="protege-card p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <span className="text-[11px] font-bold text-[#0D9488] uppercase">Consórcios</span>
                  <h2 className="text-lg font-extrabold text-[#0B1F3A]">{cat.name}</h2>
                  <p className="text-xs text-slate-600 leading-relaxed">{cat.short_description}</p>
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
                  <Link href={`/produtos/${cat.slug}`} className="font-bold text-[#0B1F3A] hover:text-[#155EEF]">
                    Detalhes da categoria
                  </Link>
                  <Link href={`/cotacao?category=${cat.slug}`} className="inline-flex items-center gap-1 font-bold text-[#0D9488] hover:underline">
                    Solicitar proposta <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            ))}
          </div>

          {admins.length > 0 && (
            <section className="protege-card p-6 space-y-4">
              <h2 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#0D9488]" /> Administradoras Cadastradas na Plataforma
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                {admins.map((a) => (
                  <div key={a.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-[#0B1F3A]">{a.name}</p>
                      {a.is_demo && <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">DEMO</span>}
                    </div>
                    <p className="text-slate-600">
                      Autorização BCB: <strong>{a.bcb_authorization_code}</strong> • Índice padrão: <strong>{a.default_adjustment_index}</strong> • Taxa adm. ref.: <strong>{a.default_admin_fee_pct}%</strong>
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <div className="rounded-2xl bg-amber-50 border border-amber-200 p-5 text-xs text-amber-900 flex items-start gap-2.5">
        <Scale className="w-4 h-4 shrink-0 mt-0.5" />
        <p>
          <strong>Aviso BCB obrigatório:</strong> A PROTEGE+ não é administradora de consórcios e nunca promete contemplação imediata. Toda simulação informa explicitamente quando é estimativa educativa vs. plano oficial de grupo real da administradora.
        </p>
      </div>
    </div>
  );
}
