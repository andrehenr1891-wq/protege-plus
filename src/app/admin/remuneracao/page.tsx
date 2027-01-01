import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { getCurrentSession } from '@/lib/auth';
import { RemunerationHub } from '@/components/remuneration/RemunerationHub';

export const dynamic = 'force-dynamic';

export default async function AdminRemuneracaoPage() {
  const session = await getCurrentSession();
  if (!session) redirect('/entrar?next=/admin/remuneracao');
  if (!['super_admin', 'admin', 'finance'].includes(session.role)) {
    redirect('/cliente');
  }

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-4">
      <Link
        href="/admin"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#155EEF]"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Voltar ao Painel Administrativo Geral
      </Link>
      <RemunerationHub />
    </div>
  );
}
