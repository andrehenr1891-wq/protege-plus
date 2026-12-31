import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getCurrentSession } from '@/lib/auth';
import { ClientPortal } from '@/components/ClientPortal';

export const metadata: Metadata = {
  title: 'Meu Painel de Proteção',
  description: 'Acompanhe suas apólices, vencimentos, consórcios, cotações, documentos e direitos LGPD na PROTEGE+.',
};

export const dynamic = 'force-dynamic';

export default async function ClientePage() {
  const session = await getCurrentSession();
  if (!session) redirect('/entrar?next=/cliente');
  return <ClientPortal />;
}
