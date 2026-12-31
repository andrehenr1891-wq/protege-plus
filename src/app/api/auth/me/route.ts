import { NextResponse } from 'next/server';
import { getCurrentSession, toRlsContext } from '@/lib/auth';
import { isDatabaseConfigured, withRlsContext } from '@/lib/db';

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ authenticated: false, user: null, database: 'not_configured' });
  }
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.json({ authenticated: false, user: null });
  }

  const unreadCount = await withRlsContext(toRlsContext(session), async (client) => {
    const { rows } = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM public.notifications WHERE recipient_profile_id = $1 AND read_at IS NULL`,
      [session.userId]
    );
    return Number(rows[0]?.count ?? 0);
  });

  return NextResponse.json({
    authenticated: true,
    user: session,
    unreadNotifications: unreadCount,
  });
}
