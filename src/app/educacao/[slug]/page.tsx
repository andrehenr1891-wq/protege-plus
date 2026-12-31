import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ArrowLeft, BookOpen, ArrowRight } from 'lucide-react';
import { isDatabaseConfigured, withPublicContext } from '@/lib/db';
import { formatDateBR } from '@/lib/format';
import { DatabaseSetupNotice } from '@/components/DatabaseSetupNotice';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  if (!isDatabaseConfigured()) {
    return { title: 'Educação Financeira' };
  }
  try {
    const post = await withPublicContext(async (client) => {
      const { rows } = await client.query<{ seo_title: string; seo_description: string }>(
        `SELECT seo_title, seo_description FROM public.blog_posts WHERE slug = $1 AND published = TRUE LIMIT 1`,
        [slug]
      );
      return rows[0];
    });
    if (!post) return { title: 'Artigo não encontrado' };
    return { title: post.seo_title, description: post.seo_description };
  } catch {
    return { title: 'Educação Financeira' };
  }
}

export default async function EducacaoPostPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  if (!isDatabaseConfigured()) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <Link href="/educacao" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#155EEF]">
          <ArrowLeft className="w-3.5 h-3.5" /> Voltar para Educação PROTEGE+
        </Link>
        <DatabaseSetupNotice title="Artigo aguardando vinculação do banco PostgreSQL" />
      </div>
    );
  }

  let post: {
    title: string;
    subtitle: string;
    category_tag: string;
    read_time_minutes: number;
    content_markdown: string;
    published_at: string;
  } | null = null;

  try {
    post = await withPublicContext(async (client) => {
      const { rows } = await client.query<NonNullable<typeof post>>(
        `SELECT title, subtitle, category_tag, read_time_minutes, content_markdown, published_at
         FROM public.blog_posts WHERE slug = $1 AND published = TRUE LIMIT 1`,
        [slug]
      );
      return rows[0] ?? null;
    });
  } catch (err) {
    console.error('[EducacaoPostPage DB]', err);
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <Link href="/educacao" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#155EEF]">
          <ArrowLeft className="w-3.5 h-3.5" /> Voltar para Educação PROTEGE+
        </Link>
        <DatabaseSetupNotice title="Erro temporário ao carregar artigo do PostgreSQL" />
      </div>
    );
  }

  if (!post) notFound();

  const blocks = post.content_markdown.split('\n\n');

  return (
    <article className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <Link href="/educacao" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#155EEF]">
        <ArrowLeft className="w-3.5 h-3.5" /> Voltar para Educação PROTEGE+
      </Link>

      <header className="space-y-3">
        <div className="flex items-center gap-3 text-xs text-slate-500">
          <span className="px-2.5 py-1 rounded-full bg-blue-50 text-[#155EEF] font-bold">{post.category_tag}</span>
          <span className="inline-flex items-center gap-1">
            <BookOpen className="w-3.5 h-3.5" /> {post.read_time_minutes} min de leitura
          </span>
          <span>Atualizado em {formatDateBR(post.published_at)}</span>
        </div>
        <h1 className="text-3xl font-extrabold text-[#0B1F3A] leading-tight">{post.title}</h1>
        <p className="text-base text-slate-600">{post.subtitle}</p>
      </header>

      <div className="protege-card p-6 sm:p-8 space-y-4 text-sm text-slate-700 leading-relaxed">
        {blocks.map((block, i) => {
          if (block.startsWith('## ')) {
            return (
              <h2 key={i} className="text-lg font-extrabold text-[#0B1F3A] pt-2">
                {block.replace(/^##\s+/, '')}
              </h2>
            );
          }
          if (block.startsWith('| ')) {
            const lines = block.split('\n').filter((l) => l.trim().startsWith('|') && !l.includes(':---'));
            const rows = lines.map((l) =>
              l
                .split('|')
                .map((c) => c.trim())
                .filter(Boolean)
            );
            return (
              <div key={i} className="overflow-x-auto my-2">
                <table className="w-full text-xs border border-slate-200 rounded-xl overflow-hidden">
                  <thead className="bg-slate-50">
                    <tr>
                      {rows[0]?.map((h, hi) => (
                        <th key={hi} className="p-2.5 text-left font-bold text-[#0B1F3A] border-b border-slate-200">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.slice(1).map((r, ri) => (
                      <tr key={ri}>
                        {r.map((cell, ci) => (
                          <td key={ci} className="p-2.5" dangerouslySetInnerHTML={{ __html: cell.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>') }} />
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }
          return (
            <p
              key={i}
              className="whitespace-pre-line"
              dangerouslySetInnerHTML={{
                __html: block
                  .replace(/\*\*(.+?)\*\*/g, '<strong class="text-[#0B1F3A]">$1</strong>')
                  .replace(/\*(.+?)\*/g, '<em>$1</em>'),
              }}
            />
          );
        })}
      </div>

      <div className="rounded-2xl bg-[#0B1F3A] text-white p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-sm font-bold">Pronto para comparar propostas reais?</p>
          <p className="text-xs text-slate-300">Cote com transparência junto a parceiros autorizados e corretores SUSEP.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/cotacao" className="px-4 py-2.5 rounded-xl bg-[#155EEF] text-white text-xs font-semibold inline-flex items-center gap-1">
            Solicitar Cotação <ArrowRight className="w-3.5 h-3.5" />
          </Link>
          <Link href="/consorcios/simulador" className="px-4 py-2.5 rounded-xl bg-[#0D9488] text-white text-xs font-semibold">
            Simular Consórcio
          </Link>
        </div>
      </div>
    </article>
  );
}
