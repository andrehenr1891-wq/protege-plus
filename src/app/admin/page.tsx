import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getCurrentSession, hasPermission } from '@/lib/auth';
import { AdminPortal } from '@/components/AdminPortal';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Painel Administrativo, CRM, Parcerias e Integrações | PROTEGE+',
};

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) {
    redirect('/entrar?next=/admin');
  }
  if (!hasPermission(session, 'dashboard.read')) {
    redirect('/');
  }
  const sp = await searchParams;
  return <AdminPortal initialTab={sp?.tab} />;
}
