import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldCheck, ArrowRight, Scale } from 'lucide-react';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Seguros — Auto, Residencial, Vida, Empresarial e Equipamentos | PROTEGE+',
  description:
    'Cote e compare seguros de automóvel, residência, vida, empresas e equipamentos com transparência e corretores habilitados SUSEP.',
};

export default async function SegurosPage() {
  const dbReady = isDatabaseConfigured();
  let categories: Array<{ id: string; slug: string; name: string; short_description: string; products_count: number }> = [];

  if (dbReady) {
    try {
      categories = await withPublicContext(async (client) => {
        const { rows } = await client.query(
          `SELECT pc.id, pc.slug, pc.name, pc.short_description,
                  (SELECT COUNT(*)::int FROM public.products pr WHERE pr.category_id = pc.id AND pr.active = TRUE AND pr.availability_status = 'available') AS products_count
           FROM public.product_categories pc
           WHERE pc.segment = 'seguros' AND pc.is_active = TRUE
           ORDER BY pc.sort_order ASC`
        );
        return rows;
      });
    } catch (err) {
      console.error('[seguros page]', err);
    }
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      <section className="rounded-3xl bg-[#0B1F3A] text-white p-8 sm:p-12 space-y-4">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#14B8A6]">
          <ShieldCheck className="w-4 h-4" /> Seguros com Intermediação SUSEP Verificada
        </span>
        <h1 className="text-3xl sm:text-4xl font-extrabold">
          Proteção sob medida para veículos, residências, famílias, empresas e equipamentos
        </h1>
        <p className="text-sm sm:text-base text-slate-300 max-w-3xl">
          Todas as cotações de seguros na PROTEGE+ são acompanhadas por corretores com habilitação SUSEP ativa por segmento (Resolução CNSP nº 493/2026) e comparadas lado a lado com total clareza de coberturas, franquias e exclusões.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link href="/cotacao?segment=seguros" className="px-5 py-3 rounded-xl bg-[#155EEF] text-white text-sm font-semibold hover:bg-[#0E4BC7]">
            Solicitar Cotação de Seguro
          </Link>
          <Link href="/comparador" className="px-5 py-3 rounded-xl bg-white/10 text-white text-sm font-semibold hover:bg-white/20">
            Abrir Comparador de Propostas
          </Link>
        </div>
      </section>

      {!dbReady ? (
        <DatabaseSetupNotice />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {categories.map((cat) => (
            <div key={cat.id} className="protege-card p-6 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-[#155EEF] uppercase">Seguros</span>
                  <span className="text-[11px] text-slate-500">
                    {cat.products_count > 0 ? `${cat.products_count} oferta(s) ativa(s)` : 'Cotação assistida'}
                  </span>
                </div>
                <h2 className="text-lg font-extrabold text-[#0B1F3A]">{cat.name}</h2>
                <p className="text-xs text-slate-600 leading-relaxed">{cat.short_description}</p>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
                <Link href={`/produtos/${cat.slug}`} className="font-bold text-[#0B1F3A] hover:text-[#155EEF]">
                  Ver página e formulário
                </Link>
                <Link href={`/cotacao?category=${cat.slug}`} className="inline-flex items-center gap-1 font-bold text-[#155EEF] hover:underline">
                  Cotar <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-2xl bg-slate-100 border border-slate-200 p-5 text-xs text-slate-700 flex items-start gap-2.5">
        <Scale className="w-4 h-4 text-[#0D9488] shrink-0 mt-0.5" />
        <p>
          <strong>Transparência regulatória:</strong> A PROTEGE+ não é seguradora. Nenhuma proposta ou cobertura é inventada ou garantida sem retorno formal da seguradora parceira e validação do corretor habilitado SUSEP.
        </p>
      </div>
    </div>
  );
}
