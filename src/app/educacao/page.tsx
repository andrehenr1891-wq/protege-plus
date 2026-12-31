import Link from 'next/link';
import type { Metadata } from 'next';
import { BookOpen, ArrowRight } from 'lucide-react';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { formatDateBR } from '@/lib/format';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

export const metadata: Metadata = {
  title: 'Educação Financeira e Seguros',
  description:
    'Guias claros e independentes sobre seguros, consórcios, lances, franquias, Lei 15.040/2024 e comparações inteligentes na PROTEGE+.',
};

export const dynamic = 'force-dynamic';

export default async function EducacaoPage() {
  const dbReady = isDatabaseConfigured();
  let posts: Array<{
    slug: string;
    title: string;
    subtitle: string;
    category_tag: string;
    read_time_minutes: number;
    excerpt: string;
    published_at: string;
  }> = [];
  let dbError = false;

  if (dbReady) {
    try {
      posts = await withPublicContext(async (client) => {
        const { rows } = await client.query<(typeof posts)[number]>(
          `SELECT slug, title, subtitle, category_tag, read_time_minutes, excerpt, published_at
           FROM public.blog_posts WHERE published = TRUE ORDER BY published_at DESC`
        );
        return rows;
      });
    } catch (err) {
      console.error('[EducacaoPage DB]', err);
      dbError = true;
    }
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#0D9488]">
          Educação Financeira PROTEGE+
        </p>
        <h1 className="text-3xl font-extrabold text-[#0B1F3A] mt-1">
          Decisões conscientes sobre seguros, consórcios e crédito
        </h1>
        <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
          Conteúdo educativo objetivo para responder às principais dúvidas dos consumidores brasileiros antes da contratação.
        </p>
      </div>

      {(!dbReady || dbError) && (
        <DatabaseSetupNotice
          title={
            dbError
              ? 'Erro temporário ao carregar artigos do PostgreSQL'
              : 'Artigos educativos aguardando vinculação do banco PostgreSQL'
          }
          description="Os guias educativos (como escolher seguro auto, consórcio vs. financiamento, como funciona o lance, o que avaliar antes de contratar e comparação de coberturas) são publicados diretamente do banco PostgreSQL. Conecte Neon ou Supabase em Vercel Dashboard → Storage e clique em Redeploy."
        />
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {posts.map((post) => (
          <Link
            key={post.slug}
            href={`/educacao/${post.slug}`}
            className="protege-card protege-card-hover p-6 flex flex-col justify-between gap-4"
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="font-bold text-[#155EEF]">{post.category_tag}</span>
                <span className="inline-flex items-center gap-1">
                  <BookOpen className="w-3.5 h-3.5" /> {post.read_time_minutes} min • {formatDateBR(post.published_at)}
                </span>
              </div>
              <h2 className="text-xl font-extrabold text-[#0B1F3A] leading-snug">{post.title}</h2>
              <p className="text-sm text-slate-600">{post.subtitle}</p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D9488]">
              Ler artigo completo <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
