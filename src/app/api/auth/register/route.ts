import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { databaseUnavailablePayload, isDatabaseConfigured, withSystemContext } from '@/lib/db';
import { hashPassword } from '@/lib/crypto';
import { createSession, extractRequestMeta, recordAuditLog, recordConsent } from '@/lib/auth';
import { sendConsentAwareNotification } from '@/lib/integrations/connector';
import { checkRateLimit } from '@/lib/rate-limit';

const registerSchema = z.object({
  fullName: z.string().min(3, 'Informe seu nome completo').max(140),
  email: z.string().email('E-mail inválido').transform((v) => v.toLowerCase().trim()),
  password: z.string().min(8, 'A senha deve ter ao menos 8 caracteres').max(128),
  cpfCnpj: z.string().min(11, 'CPF ou CNPJ inválido').max(20).optional().or(z.literal('')),
  phone: z.string().min(10, 'Telefone inválido').max(25).optional().or(z.literal('')),
  personType: z.enum(['PF', 'PJ']).default('PF'),
  referralCodeUsed: z.string().max(40).optional().or(z.literal('')),
  acceptedTerms: z.literal(true, { message: 'É obrigatório aceitar os Termos de Uso.' }),
  acceptedPrivacy: z.literal(true, { message: 'É obrigatório aceitar a Política de Privacidade (LGPD).' }),
  allowMarketing: z.boolean().default(false),
  allowWhatsapp: z.boolean().default(false),
});

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const startedAt = performance.now();
  try {
    const meta = extractRequestMeta(request);
    const rl = await checkRateLimit({
      key: `register:ip:${meta.ipAddress || 'unknown'}`,
      limit: 15,
      windowSeconds: 300,
    });
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Limite de cadastros atingido temporariamente. Aguarde alguns minutos.' }, { status: 429 });
    }

    const body = await request.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      metric('auth.register', 1, { outcome: 'validation_error' });
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados inválidos.', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const passwordHash = hashPassword(d.password);
    const ownRefCode = `${d.fullName
      .replace(/[^A-Za-z]/g, '')
      .slice(0, 6)
      .toUpperCase() || 'PROT'}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

    const created = await withSystemContext(async (client) => {
      const existing = await client.query(`SELECT id FROM public.auth_users WHERE LOWER(email) = $1 LIMIT 1`, [
        d.email,
      ]);
      if (existing.rows.length > 0) {
        return { duplicate: true as const };
      }

      const orgRes = await client.query<{ id: string }>(
        `SELECT id FROM public.organizations WHERE active = TRUE ORDER BY created_at ASC LIMIT 1`
      );
      const roleRes = await client.query<{ id: string }>(
        `SELECT id FROM public.roles WHERE code = 'customer' LIMIT 1`
      );
      if (!orgRes.rows[0] || !roleRes.rows[0]) {
        throw new Error('Organização ou papel customer não inicializado no banco.');
      }

      const orgId = orgRes.rows[0].id;
      const roleId = roleRes.rows[0].id;

      const userRes = await client.query<{ id: string }>(
        `INSERT INTO public.auth_users (email, password_hash, email_verified, active)
         VALUES ($1, $2, FALSE, TRUE)
         RETURNING id`,
        [d.email, passwordHash]
      );
      const userId = userRes.rows[0].id;

      const prefs = {
        email: true,
        whatsapp: d.allowWhatsapp,
        sms: false,
        renewal_alerts: true,
        marketing: d.allowMarketing,
      };

      await client.query(
        `INSERT INTO public.profiles
         (id, organization_id, role_id, full_name, email, cpf_cnpj, phone, communication_preferences, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE)`,
        [userId, orgId, roleId, d.fullName, d.email, d.cpfCnpj || null, d.phone || null, JSON.stringify(prefs)]
      );

      const custRes = await client.query<{ id: string }>(
        `INSERT INTO public.customers
         (organization_id, profile_id, full_name, person_type, cpf_cnpj, email, phone, referral_code, referred_by_code, communication_preferences, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,FALSE)
         RETURNING id`,
        [
          orgId,
          userId,
          d.fullName,
          d.personType,
          d.cpfCnpj || null,
          d.email,
          d.phone || null,
          ownRefCode,
          d.referralCodeUsed || null,
          JSON.stringify(prefs),
        ]
      );
      const customerId = custRes.rows[0].id;

      // Rastreamento de indicação (com validação jurídica pendente por padrão — Seção 13)
      if (d.referralCodeUsed) {
        const referrer = await client.query<{ id: string }>(
          `SELECT id FROM public.customers WHERE UPPER(referral_code) = UPPER($1) LIMIT 1`,
          [d.referralCodeUsed]
        );
        if (referrer.rows[0]) {
          await client.query(
            `INSERT INTO public.referrals
             (organization_id, referrer_customer_id, referred_customer_id, referral_code, referred_name, referred_email, legal_validation_status, status, is_demo)
             VALUES ($1,$2,$3,$4,$5,$6,'pending_legal_review','registered',FALSE)`,
            [orgId, referrer.rows[0].id, customerId, d.referralCodeUsed.toUpperCase(), d.fullName, d.email]
          );
        }
      }

      // Consentimentos LGPD obrigatórios e granulares
      await recordConsent(client, {
        profileId: userId,
        customerId,
        consentType: 'terms_of_use',
        granted: true,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      await recordConsent(client, {
        profileId: userId,
        customerId,
        consentType: 'privacy_policy',
        granted: true,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      await recordConsent(client, {
        profileId: userId,
        customerId,
        consentType: 'marketing_email',
        granted: d.allowMarketing,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      await recordConsent(client, {
        profileId: userId,
        customerId,
        consentType: 'whatsapp_notifications',
        granted: d.allowWhatsapp,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      await sendConsentAwareNotification(client, {
        recipientProfileId: userId,
        eventType: 'registration_confirmed',
        title: 'Bem-vindo à PROTEGE+',
        body: 'Seu cadastro foi confirmado com sucesso. Acesse seu Painel de Proteção para acompanhar cotações, propostas e documentos.',
        linkUrl: '/cliente',
        requestedChannels: ['in_app', 'email', 'whatsapp'],
        isDemo: false,
      });

      await recordAuditLog(client, {
        actorProfileId: userId,
        actorRole: 'customer',
        organizationId: orgId,
        action: 'auth.register',
        entityType: 'customer',
        entityId: customerId,
        newState: { email: d.email, personType: d.personType },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return { duplicate: false as const, userId, customerId, referralCode: ownRefCode };
    });

    if (created.duplicate) {
      metric('auth.register', 1, { outcome: 'duplicate' });
      return NextResponse.json({ error: 'Já existe uma conta cadastrada com este e-mail.' }, { status: 409 });
    }

    await createSession(created.userId, meta);
    metric('auth.register', 1, { outcome: 'success' });
    return NextResponse.json(
      { ok: true, userId: created.userId, customerId: created.customerId, referralCode: created.referralCode },
      { status: 201 }
    );
  } catch (err) {
    metric('auth.register', 1, { outcome: 'error' });
    console.error('[api/auth/register]', err);
    return NextResponse.json({ error: 'Erro interno ao processar cadastro.' }, { status: 500 });
  } finally {
    metric('auth.register_duration_ms', performance.now() - startedAt);
  }
}
