import { cookies } from 'next/headers';
import type { PoolClient } from 'pg';
import { isDatabaseConfigured, withSystemContext, type RlsSessionContext } from './db';
import { generateSecureToken, hashToken } from './crypto';

export const SESSION_COOKIE_NAME = 'protege_session';
const SESSION_TTL_DAYS = 7;

export type RoleCode =
  | 'super_admin'
  | 'admin'
  | 'commercial_manager'
  | 'broker_susep'
  | 'seller'
  | 'support'
  | 'finance'
  | 'partner_admin'
  | 'partner_agent'
  | 'customer';

export const ROLE_LABELS: Record<RoleCode, string> = {
  super_admin: 'Superadministrador',
  admin: 'Administrador',
  commercial_manager: 'Gerente Comercial',
  broker_susep: 'Corretor Habilitado SUSEP',
  seller: 'Consultor Comercial',
  support: 'Atendimento',
  finance: 'Financeiro',
  partner_admin: 'Parceiro Administrador',
  partner_agent: 'Parceiro Operador',
  customer: 'Cliente',
};

export interface SessionUser {
  userId: string;
  email: string;
  fullName: string;
  role: RoleCode;
  permissions: string[];
  organizationId: string;
  partnerId: string | null;
  partnerName: string | null;
  customerId: string | null;
  sellerId: string | null;
  susepCode: string | null;
  susepSegments: string[];
  susepStatus: string;
  susepValidUntil: string | null;
  isDemo: boolean;
}

export function toRlsContext(session: SessionUser | null): RlsSessionContext {
  if (!session) {
    return { role: 'anonymous' };
  }
  return {
    role: session.role,
    userId: session.userId,
    partnerId: session.partnerId,
    customerId: session.customerId,
    sellerId: session.sellerId,
    organizationId: session.organizationId,
  };
}

export async function createSession(
  userId: string,
  meta?: { ipAddress?: string | null; userAgent?: string | null }
): Promise<{ token: string; expiresAt: Date }> {
  const token = generateSecureToken(32);
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await withSystemContext(async (client) => {
    await client.query(
      `INSERT INTO public.auth_sessions (user_id, token_hash, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, tokenHash, meta?.ipAddress ?? null, meta?.userAgent ?? null, expiresAt]
    );
    await client.query(`UPDATE public.auth_users SET last_login_at = NOW() WHERE id = $1`, [userId]);
  });

  const isHttpsProduction =
    Boolean(process.env.VERCEL) ||
    Boolean(process.env.NEXT_PUBLIC_APP_URL?.startsWith('https://'));

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsProduction,
    path: '/',
    expires: expiresAt,
  });

  return { token, expiresAt };
}

export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (token && isDatabaseConfigured()) {
    try {
      const tokenHash = hashToken(token);
      await withSystemContext(async (client) => {
        await client.query(
          `UPDATE public.auth_sessions SET revoked_at = NOW() WHERE token_hash = $1`,
          [tokenHash]
        );
      });
    } catch (err) {
      console.error('[auth.destroySession]', err);
    }
  }
  cookieStore.delete(SESSION_COOKIE_NAME);
}

export async function getSessionFromToken(token: string | undefined): Promise<SessionUser | null> {
  if (!token || !isDatabaseConfigured()) return null;
  const tokenHash = hashToken(token);

  try {
    return await withSystemContext(async (client) => {
      const { rows } = await client.query<{
        user_id: string;
        email: string;
        full_name: string;
        role_id: string;
        role_code: RoleCode;
        organization_id: string;
        partner_id: string | null;
        partner_name: string | null;
        customer_id: string | null;
        seller_id: string | null;
        susep_code: string | null;
        susep_segments: string[] | null;
        susep_status: string;
        susep_valid_until: string | null;
        is_demo: boolean;
      }>(
        `SELECT
          p.id AS user_id,
          p.email,
          p.full_name,
          r.id AS role_id,
          r.code AS role_code,
          p.organization_id,
          p.partner_id,
          pt.name AS partner_name,
          c.id AS customer_id,
          s.id AS seller_id,
          p.susep_code,
          p.susep_segments,
          p.susep_status,
          p.susep_valid_until::text,
          p.is_demo
        FROM public.auth_sessions ses
        JOIN public.auth_users au ON au.id = ses.user_id
        JOIN public.profiles p ON p.id = au.id
        JOIN public.roles r ON r.id = p.role_id
        LEFT JOIN public.partners pt ON pt.id = p.partner_id
        LEFT JOIN public.customers c ON c.profile_id = p.id
        LEFT JOIN public.sellers s ON s.profile_id = p.id
        WHERE ses.token_hash = $1
          AND ses.revoked_at IS NULL
          AND ses.expires_at > NOW()
          AND au.active = TRUE
          AND p.active = TRUE
        LIMIT 1`,
        [tokenHash]
      );

      if (rows.length === 0) return null;
      const row = rows[0];

      const permRes = await client.query<{ code: string }>(
        `SELECT pm.code
         FROM public.role_permissions rp
         JOIN public.permissions pm ON pm.id = rp.permission_id
         WHERE rp.role_id = $1`,
        [row.role_id]
      );

      return {
        userId: row.user_id,
        email: row.email,
        fullName: row.full_name,
        role: row.role_code,
        permissions: permRes.rows.map((p) => p.code),
        organizationId: row.organization_id,
        partnerId: row.partner_id,
        partnerName: row.partner_name,
        customerId: row.customer_id,
        sellerId: row.seller_id,
        susepCode: row.susep_code,
        susepSegments: row.susep_segments ?? [],
        susepStatus: row.susep_status,
        susepValidUntil: row.susep_valid_until,
        isDemo: row.is_demo,
      };
    });
  } catch (err) {
    console.error('[auth.getSessionFromToken]', err);
    return null;
  }
}

export async function getCurrentSession(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return getSessionFromToken(token);
}

export function isStaffRole(role: string): boolean {
  return (
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'commercial_manager' ||
    role === 'broker_susep' ||
    role === 'support' ||
    role === 'finance'
  );
}

export function isAdminRole(role: string): boolean {
  return role === 'super_admin' || role === 'admin';
}

export function isPartnerRole(role: string): boolean {
  return role === 'partner_admin' || role === 'partner_agent';
}

export function hasPermission(session: SessionUser | null, permissionCode: string): boolean {
  if (!session) return false;
  if (session.role === 'super_admin' || session.role === 'admin') return true;
  return session.permissions.includes(permissionCode);
}

export interface SusepCheckResult {
  allowed: boolean;
  reason?: string;
  susepCode?: string | null;
}

/**
 * Gate regulatório SUSEP (Lei 4.594/1964, Lei 15.040/2024, Resolução CNSP 493/2026).
 * Impede que usuários sem registro SUSEP ativo e segmento habilitado executem atividades
 * reguladas de intermediação de seguros ou gerem comissão de corretagem.
 */
export async function verifySusepBrokerQualification(
  client: PoolClient,
  brokerProfileId: string | null | undefined,
  requiredSegment?: string | null
): Promise<SusepCheckResult> {
  if (!brokerProfileId) {
    return {
      allowed: false,
      reason:
        'Atividade regulada de seguro exige indicação obrigatória de corretor responsável habilitado na SUSEP (Resolução CNSP nº 493/2026).',
    };
  }

  const { rows } = await client.query<{
    full_name: string;
    susep_code: string | null;
    susep_status: string;
    susep_segments: string[] | null;
    susep_valid_until: string | null;
    active: boolean;
  }>(
    `SELECT full_name, susep_code, susep_status, susep_segments, susep_valid_until::text, active
     FROM public.profiles WHERE id = $1 LIMIT 1`,
    [brokerProfileId]
  );

  if (rows.length === 0 || !rows[0].active) {
    return { allowed: false, reason: 'Perfil do corretor responsável não encontrado ou inativo.' };
  }

  const broker = rows[0];
  if (!broker.susep_code || broker.susep_status !== 'verified') {
    return {
      allowed: false,
      reason: `Usuário "${broker.full_name}" não possui habilitação SUSEP verificada (status atual: ${broker.susep_status}). Intermediação bloqueada.`,
    };
  }

  if (broker.susep_valid_until && new Date(broker.susep_valid_until) < new Date()) {
    return {
      allowed: false,
      reason: `Registro SUSEP ${broker.susep_code} expirado em ${broker.susep_valid_until}. Renovação cadastral obrigatória.`,
    };
  }

  if (requiredSegment) {
    const segs = broker.susep_segments ?? [];
    if (segs.length > 0 && !segs.includes(requiredSegment) && !segs.includes('todos')) {
      return {
        allowed: false,
        reason: `Corretor ${broker.susep_code} não está habilitado para o segmento "${requiredSegment}" conforme exigência por segmento da Resolução CNSP nº 493/2026.`,
      };
    }
  }

  return { allowed: true, susepCode: broker.susep_code };
}

export async function recordAuditLog(
  client: PoolClient,
  params: {
    actorProfileId?: string | null;
    actorRole?: string | null;
    organizationId?: string | null;
    partnerId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    previousState?: Record<string, unknown> | null;
    newState?: Record<string, unknown> | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO public.audit_logs
     (actor_profile_id, actor_role, organization_id, partner_id, action, entity_type, entity_id, previous_state, new_state, ip_address, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      params.actorProfileId ?? null,
      params.actorRole ?? null,
      params.organizationId ?? null,
      params.partnerId ?? null,
      params.action,
      params.entityType,
      params.entityId ?? null,
      params.previousState ? JSON.stringify(params.previousState) : null,
      params.newState ? JSON.stringify(params.newState) : null,
      params.ipAddress ?? null,
      params.userAgent ?? null,
    ]
  );
}

export async function recordConsent(
  client: PoolClient,
  params: {
    profileId?: string | null;
    customerId?: string | null;
    consentType:
      | 'terms_of_use'
      | 'privacy_policy'
      | 'marketing_email'
      | 'whatsapp_notifications'
      | 'data_sharing_partners'
      | 'lgpd_data_export'
      | 'lgpd_deletion_request';
    granted: boolean;
    policyVersion?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO public.consent_records
     (profile_id, customer_id, consent_type, policy_version, granted, ip_address, user_agent, revoked_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      params.profileId ?? null,
      params.customerId ?? null,
      params.consentType,
      params.policyVersion ?? '2026.1',
      params.granted,
      params.ipAddress ?? null,
      params.userAgent ?? null,
      params.granted ? null : new Date(),
    ]
  );
}

export function extractRequestMeta(request: Request): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  const forwarded = request.headers.get('x-forwarded-for');
  const ipAddress = forwarded ? forwarded.split(',')[0].trim() : request.headers.get('x-real-ip');
  const userAgent = request.headers.get('user-agent');
  return { ipAddress, userAgent };
}
