import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { databaseUnavailablePayload, isDatabaseConfigured, withSystemContext } from '@/lib/db';
import { verifyPassword } from '@/lib/crypto';
import { createSession, extractRequestMeta, recordAuditLog } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';

const loginSchema = z.object({
  email: z.string().email('E-mail inválido').transform((v) => v.toLowerCase().trim()),
  password: z.string().min(1, 'Informe sua senha'),
});

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const startedAt = performance.now();
  try {
    const meta = extractRequestMeta(request);
    const rl = await checkRateLimit({
      key: `login:ip:${meta.ipAddress || 'unknown'}`,
      limit: 30,
      windowSeconds: 300,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Muitas tentativas de acesso. Aguarde alguns minutos e tente novamente.' },
        { status: 429 }
      );
    }

    const body = await request.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'E-mail ou senha inválidos.' }, { status: 400 });
    }

    const { email, password } = parsed.data;

    const user = await withSystemContext(async (client) => {
      const { rows } = await client.query<{
        id: string;
        email: string;
        password_hash: string;
        active: boolean;
        full_name: string;
        organization_id: string;
        partner_id: string | null;
        role_code: string;
      }>(
        `SELECT au.id, au.email, au.password_hash, au.active, p.full_name, p.organization_id, p.partner_id, r.code AS role_code
         FROM public.auth_users au
         JOIN public.profiles p ON p.id = au.id
         JOIN public.roles r ON r.id = p.role_id
         WHERE LOWER(au.email) = $1
         LIMIT 1`,
        [email]
      );
      if (rows.length === 0) return null;
      const u = rows[0];
      if (!u.active || !verifyPassword(password, u.password_hash)) return null;

      await recordAuditLog(client, {
        actorProfileId: u.id,
        actorRole: u.role_code,
        organizationId: u.organization_id,
        partnerId: u.partner_id,
        action: 'auth.login',
        entityType: 'profile',
        entityId: u.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      return u;
    });

    if (!user) {
      metric('auth.login', 1, { outcome: 'invalid_credentials' });
      return NextResponse.json({ error: 'Credenciais inválidas ou conta inativa.' }, { status: 401 });
    }

    await createSession(user.id, meta);
    metric('auth.login', 1, { outcome: 'success', role: user.role_code });

    const redirectMap: Record<string, string> = {
      super_admin: '/admin',
      admin: '/admin',
      commercial_manager: '/admin',
      finance: '/admin?tab=comissoes',
      support: '/admin?tab=compliance',
      broker_susep: '/vendedor',
      seller: '/vendedor',
      partner_admin: '/parceiro',
      partner_agent: '/parceiro',
      customer: '/cliente',
    };

    return NextResponse.json({
      ok: true,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role_code,
      },
      redirectTo: redirectMap[user.role_code] || '/cliente',
    });
  } catch (err) {
    metric('auth.login', 1, { outcome: 'error' });
    console.error('[api/auth/login]', err);
    return NextResponse.json({ error: 'Erro interno ao realizar login.' }, { status: 500 });
  } finally {
    metric('auth.login_duration_ms', performance.now() - startedAt);
  }
}
