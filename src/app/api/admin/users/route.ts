import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext, withSystemContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  hasPermission,
  recordAuditLog,
  toRlsContext,
} from '@/lib/auth';
import { hashPassword } from '@/lib/crypto';

const ROLE_CODES = [
  'super_admin',
  'admin',
  'commercial_manager',
  'broker_susep',
  'seller',
  'support',
  'finance',
  'partner_admin',
  'partner_agent',
  'customer',
] as const;

const createUserSchema = z.object({
  fullName: z.string().min(3),
  email: z.string().email().transform((v) => v.toLowerCase().trim()),
  password: z.string().min(8, 'Senha mínima de 8 caracteres'),
  roleCode: z.enum(ROLE_CODES),
  partnerId: z.string().uuid().optional().nullable(),
  phone: z.string().optional().nullable(),
  susepCode: z.string().optional().nullable(),
  susepSegments: z.array(z.string()).default([]),
  susepVerified: z.boolean().default(false),
  susepValidUntil: z.string().optional().nullable(),
});

const updateUserSchema = z.object({
  userId: z.string().uuid(),
  roleCode: z.enum(ROLE_CODES).optional(),
  active: z.boolean().optional(),
  partnerId: z.string().uuid().nullable().optional(),
  susepCode: z.string().nullable().optional(),
  susepStatus: z.enum(['not_applicable', 'pending', 'verified', 'expired', 'suspended']).optional(),
  susepSegments: z.array(z.string()).optional(),
  susepValidUntil: z.string().nullable().optional(),
});

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'users.manage')) {
    return NextResponse.json({ error: 'Acesso restrito à Gestão de Usuários e Permissões (RBAC).' }, { status: 403 });
  }

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const usersRes = await client.query(
        `SELECT p.id, p.full_name, p.email, p.phone, p.active, p.is_demo,
                p.partner_id, pt.name AS partner_name,
                p.susep_code, p.susep_status, p.susep_segments, p.susep_valid_until,
                r.code AS role_code, r.name AS role_name,
                au.last_login_at, p.created_at
         FROM public.profiles p
         JOIN public.roles r ON r.id = p.role_id
         JOIN public.auth_users au ON au.id = p.id
         LEFT JOIN public.partners pt ON pt.id = p.partner_id
         WHERE p.organization_id = $1
         ORDER BY r.code, p.full_name`,
        [session.organizationId]
      );

      const rolesRes = await client.query(
        `SELECT r.id, r.code, r.name, r.description,
                COALESCE(ARRAY_AGG(pm.code ORDER BY pm.code) FILTER (WHERE pm.code IS NOT NULL), ARRAY[]::text[]) AS permissions
         FROM public.roles r
         LEFT JOIN public.role_permissions rp ON rp.role_id = r.id
         LEFT JOIN public.permissions pm ON pm.id = rp.permission_id
         GROUP BY r.id, r.code, r.name, r.description
         ORDER BY r.name ASC`
      );

      return { users: usersRes.rows, roles: rolesRes.rows };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/admin/users GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar usuários e matriz RBAC.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'users.manage')) {
    return NextResponse.json({ error: 'Sem permissão para criar usuários.' }, { status: 403 });
  }

  try {
    const parsed = createUserSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados do usuário inválidos.' },
        { status: 400 }
      );
    }
    const d = parsed.data;
    if ((d.roleCode === 'partner_admin' || d.roleCode === 'partner_agent') && !d.partnerId) {
      return NextResponse.json({ error: 'Perfis de parceiro exigem vínculo com uma organização parceira.' }, { status: 400 });
    }
    const meta = extractRequestMeta(request);

    const created = await withSystemContext(async (client) => {
      const dup = await client.query(`SELECT id FROM public.auth_users WHERE LOWER(email) = $1 LIMIT 1`, [d.email]);
      if (dup.rows.length > 0) return { error: 'Já existe usuário cadastrado com este e-mail.', status: 409 } as const;

      const roleRes = await client.query<{ id: string }>(`SELECT id FROM public.roles WHERE code = $1 LIMIT 1`, [
        d.roleCode,
      ]);
      if (roleRes.rows.length === 0) return { error: 'Perfil RBAC não encontrado.', status: 404 } as const;

      const passHash = hashPassword(d.password);
      const auRes = await client.query<{ id: string }>(
        `INSERT INTO public.auth_users (email, password_hash, email_verified, active)
         VALUES ($1,$2,TRUE,TRUE) RETURNING id`,
        [d.email, passHash]
      );
      const userId = auRes.rows[0].id;

      const susepStatus =
        d.susepVerified && d.susepCode ? 'verified' : d.susepCode ? 'pending' : 'not_applicable';

      await client.query(
        `INSERT INTO public.profiles
         (id, organization_id, role_id, partner_id, full_name, email, phone, susep_code, susep_segments, susep_status, susep_valid_until, active, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE,FALSE)`,
        [
          userId,
          session.organizationId,
          roleRes.rows[0].id,
          d.partnerId ?? null,
          d.fullName,
          d.email,
          d.phone ?? null,
          d.susepCode ?? null,
          d.susepSegments,
          susepStatus,
          d.susepValidUntil || null,
        ]
      );

      if (d.roleCode === 'broker_susep' || d.roleCode === 'seller') {
        await client.query(
          `INSERT INTO public.sellers
           (organization_id, profile_id, partner_id, display_name, susep_code, susep_segments, susep_verified, susep_valid_until, active, is_demo)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,FALSE)`,
          [
            session.organizationId,
            userId,
            d.partnerId ?? null,
            d.fullName,
            d.susepCode ?? null,
            d.susepSegments,
            Boolean(d.susepVerified && d.susepCode),
            d.susepValidUntil || null,
          ]
        );
      }

      if (d.roleCode === 'customer') {
        const refCode = `${d.fullName.replace(/[^A-Za-z]/g, '').slice(0, 6).toUpperCase() || 'CLI'}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
        await client.query(
          `INSERT INTO public.customers (organization_id, profile_id, full_name, email, phone, referral_code, is_demo)
           VALUES ($1,$2,$3,$4,$5,$6,FALSE)`,
          [session.organizationId, userId, d.fullName, d.email, d.phone ?? null, refCode]
        );
      }

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        action: 'rbac.user_created',
        entityType: 'profile',
        entityId: userId,
        newState: { email: d.email, roleCode: d.roleCode, susepStatus },
        ipAddress: meta.ipAddress,
      });

      return { ok: true, id: userId };
    });

    if ('error' in created) {
      return NextResponse.json({ error: created.error }, { status: created.status });
    }
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    console.error('[api/admin/users POST]', err);
    return NextResponse.json({ error: 'Erro ao criar usuário.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'users.manage')) {
    return NextResponse.json({ error: 'Sem permissão para alterar usuários.' }, { status: 403 });
  }

  try {
    const parsed = updateUserSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    await withSystemContext(async (client) => {
      let roleId: string | null = null;
      if (d.roleCode) {
        const rRes = await client.query<{ id: string }>(`SELECT id FROM public.roles WHERE code = $1 LIMIT 1`, [
          d.roleCode,
        ]);
        roleId = rRes.rows[0]?.id ?? null;
      }

      await client.query(
        `UPDATE public.profiles
         SET role_id = COALESCE($2, role_id),
             active = COALESCE($3, active),
             partner_id = CASE WHEN $4::boolean THEN $5 ELSE partner_id END,
             susep_code = CASE WHEN $6::boolean THEN $7 ELSE susep_code END,
             susep_status = COALESCE($8, susep_status),
             susep_segments = COALESCE($9, susep_segments),
             susep_valid_until = CASE WHEN $10::boolean THEN $11::date ELSE susep_valid_until END
         WHERE id = $1 AND organization_id = $12`,
        [
          d.userId,
          roleId,
          d.active ?? null,
          d.partnerId !== undefined,
          d.partnerId ?? null,
          d.susepCode !== undefined,
          d.susepCode ?? null,
          d.susepStatus ?? null,
          d.susepSegments ?? null,
          d.susepValidUntil !== undefined,
          d.susepValidUntil || null,
          session.organizationId,
        ]
      );

      if (d.active !== undefined) {
        await client.query(`UPDATE public.auth_users SET active = $2 WHERE id = $1`, [d.userId, d.active]);
      }

      if (d.susepCode !== undefined || d.susepStatus !== undefined) {
        await client.query(
          `UPDATE public.sellers
           SET susep_code = CASE WHEN $2::boolean THEN $3 ELSE susep_code END,
               susep_verified = COALESCE($4, susep_verified),
               susep_segments = COALESCE($5, susep_segments),
               susep_valid_until = CASE WHEN $6::boolean THEN $7::date ELSE susep_valid_until END
           WHERE profile_id = $1`,
          [
            d.userId,
            d.susepCode !== undefined,
            d.susepCode ?? null,
            d.susepStatus ? d.susepStatus === 'verified' : null,
            d.susepSegments ?? null,
            d.susepValidUntil !== undefined,
            d.susepValidUntil || null,
          ]
        );
      }

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        action: 'rbac.user_updated',
        entityType: 'profile',
        entityId: d.userId,
        newState: { roleCode: d.roleCode, active: d.active, susepStatus: d.susepStatus },
        ipAddress: meta.ipAddress,
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[api/admin/users PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar usuário.' }, { status: 500 });
  }
}
