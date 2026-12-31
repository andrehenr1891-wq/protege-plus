import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getCurrentSession, isPartnerRole, isStaffRole } from '@/lib/auth';
import { PartnerPortal } from '@/components/PartnerPortal';

export const metadata: Metadata = {
  title: 'Portal de Parceiros',
  description: 'Ambiente isolado para seguradoras, administradoras de consórcios e parceiros comerciais da PROTEGE+.',
};

export const dynamic = 'force-dynamic';

export default async function ParceiroPage() {
  const session = await getCurrentSession();
  if (!session) redirect('/entrar?next=/parceiro');
  if (!isPartnerRole(session.role) && !isStaffRole(session.role)) {
    redirect('/cliente');
  }
  return <PartnerPortal />;
}
