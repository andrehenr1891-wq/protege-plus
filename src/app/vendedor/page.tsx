import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getCurrentSession, isStaffRole } from '@/lib/auth';
import { SellerPortal } from '@/components/SellerPortal';

export const metadata: Metadata = {
  title: 'Painel de Vendedores e Corretores',
  description: 'Gestão de leads atribuídos, habilitação SUSEP, cotações, renovações e repasses comerciais.',
};

export const dynamic = 'force-dynamic';

export default async function VendedorPage() {
  const session = await getCurrentSession();
  if (!session) redirect('/entrar?next=/vendedor');
  if (!isStaffRole(session.role) && session.role !== 'seller') {
    redirect('/cliente');
  }
  return <SellerPortal />;
}
