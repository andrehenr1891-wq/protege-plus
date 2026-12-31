import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getCurrentSession, isStaffRole } from '@/lib/auth';
import { AdminPortal } from '@/components/AdminPortal';

export const metadata: Metadata = {
  title: 'Painel Super Administrador',
  description: 'Dashboard executivo, CRM Kanban, gestão de comissões, parceiros, integrações e conformidade SUSEP 2026.',
};

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const session = await getCurrentSession();
  if (!session) redirect('/entrar?next=/admin');
  if (!isStaffRole(session.role)) {
    redirect('/cliente');
  }
  return <AdminPortal />;
}
