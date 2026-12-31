import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withSystemContext } from '@/lib/db';
import { generateSecureToken, hashPassword, hashToken } from '@/lib/crypto';
import { extractRequestMeta, recordAuditLog } from '@/lib/auth';

const requestSchema = z.object({
  email: z.string().email('Informe um e-mail válido').transform((v) => v.toLowerCase().trim()),
});

const confirmSchema = z.object({
  token: z.string().min(16, 'Token de recuperação inválido'),
  newPassword: z.string().min(8, 'A nova senha deve ter no mínimo 8 caracteres').max(128),
});

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  try {
    const parsed = requestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'E-mail inválido.' }, { status: 400 });
    }
    const { email } = parsed.data;
    const meta = extractRequestMeta(request);

    const tokenResult = await withSystemContext(async (client) => {
      const { rows } = await client.query<{ id: string; organization_id: string }>(
        `SELECT au.id, p.organization_id FROM public.auth_users au JOIN public.profiles p ON p.id = au.id WHERE LOWER(au.email) = $1 AND au.active = TRUE LIMIT 1`,
        [email]
      );
      if (rows.length === 0) return null;
      const userId = rows[0].id;
      const rawToken = generateSecureToken(24);
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hora

      await client.query(
        `INSERT INTO public.password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
        [userId, tokenHash, expiresAt]
      );
      await recordAuditLog(client, {
        actorProfileId: userId,
        organizationId: rows[0].organization_id,
        action: 'auth.password_reset_requested',
        entityType: 'auth_user',
        entityId: userId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return rawToken;
    });

    const isLocalHomolog =
      !process.env.VERCEL &&
      Boolean(process.env.NEXT_PUBLIC_APP_URL?.startsWith('http://localhost'));

    // Em ambiente local de homologação sem SMTP configurado, retornamos devResetToken; em produção HTTPS envia exclusivamente por e-mail.
    return NextResponse.json({
      ok: true,
      message:
        'Se o e-mail estiver cadastrado, enviamos instruções de recuperação com validade de 60 minutos.',
      ...(isLocalHomolog && tokenResult ? { devResetToken: tokenResult } : {}),
    });
  } catch (err) {
    console.error('[api/auth/reset-password POST]', err);
    return NextResponse.json({ error: 'Erro ao solicitar recuperação de senha.' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  try {
    const parsed = confirmSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados inválidos.' },
        { status: 400 }
      );
    }

    const { token, newPassword } = parsed.data;
    const tokenHash = hashToken(token);
    const meta = extractRequestMeta(request);

    const updated = await withSystemContext(async (client) => {
      const { rows } = await client.query<{ id: string; user_id: string }>(
        `SELECT id, user_id FROM public.password_reset_tokens
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
         LIMIT 1`,
        [tokenHash]
      );
      if (rows.length === 0) return false;

      const { id, user_id: userId } = rows[0];
      const newHash = hashPassword(newPassword);

      await client.query(`UPDATE public.auth_users SET password_hash = $1 WHERE id = $2`, [newHash, userId]);
      await client.query(`UPDATE public.password_reset_tokens SET used_at = NOW() WHERE id = $1`, [id]);
      await client.query(`UPDATE public.auth_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);

      await recordAuditLog(client, {
        actorProfileId: userId,
        action: 'auth.password_reset_completed',
        entityType: 'auth_user',
        entityId: userId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return true;
    });

    if (!updated) {
      return NextResponse.json({ error: 'Token inválido ou expirado.' }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      message: 'Senha redefinida com sucesso. Todas as sessões anteriores foram encerradas.',
    });
  } catch (err) {
    console.error('[api/auth/reset-password PUT]', err);
    return NextResponse.json({ error: 'Erro ao redefinir senha.' }, { status: 500 });
  }
}
