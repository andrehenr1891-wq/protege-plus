import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext, withSystemContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  recordAuditLog,
  recordConsent,
  toRlsContext,
} from '@/lib/auth';

const updatePrefsSchema = z.object({
  fullName: z.string().min(3).max(140).optional(),
  phone: z.string().max(25).optional().nullable(),
  cep: z.string().max(15).optional().nullable(),
  city: z.string().max(80).optional().nullable(),
  state: z.string().max(4).optional().nullable(),
  addressLine: z.string().max(200).optional().nullable(),
  communicationPreferences: z
    .object({
      email: z.boolean(),
      whatsapp: z.boolean(),
      sms: z.boolean(),
      renewal_alerts: z.boolean(),
      marketing: z.boolean(),
    })
    .optional(),
});

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const profileRes = await client.query(
        `SELECT p.id, p.full_name, p.email, p.cpf_cnpj, p.phone, p.communication_preferences, p.is_demo,
                c.id AS customer_id, c.person_type, c.birth_date, c.cep, c.city, c.state, c.address_line,
                c.referral_code, c.lgpd_deletion_requested_at
         FROM public.profiles p
         LEFT JOIN public.customers c ON c.profile_id = p.id
         WHERE p.id = $1 LIMIT 1`,
        [session.userId]
      );
      const profile = profileRes.rows[0] ?? null;
      const customerId = profile?.customer_id ?? session.customerId;

      const [
        quotes,
        proposals,
        contracts,
        policies,
        consortiums,
        documents,
        reminders,
        tickets,
        conversations,
        notifications,
        referrals,
        consents,
      ] = await Promise.all([
        client.query(
          `SELECT qr.*, pc.name AS category_name, pc.segment, pr.name AS product_name, pt.name AS partner_name
           FROM public.quote_requests qr
           JOIN public.product_categories pc ON pc.id = qr.product_category_id
           LEFT JOIN public.products pr ON pr.id = qr.product_id
           LEFT JOIN public.partners pt ON pt.id = qr.partner_id
           WHERE ($1::uuid IS NULL OR qr.customer_id = $1::uuid)
           ORDER BY qr.created_at DESC LIMIT 50`,
          [customerId]
        ),
        client.query(
          `SELECT p.*, qr.protocol_number, pr.name AS product_name, pt.name AS partner_name,
                  ins.name AS insurer_name, ca.name AS consortium_admin_name, pc.segment,
                  bp.full_name AS broker_name, bp.susep_code AS broker_susep_code
           FROM public.proposals p
           JOIN public.quote_requests qr ON qr.id = p.quote_request_id
           JOIN public.products pr ON pr.id = p.product_id
           JOIN public.product_categories pc ON pc.id = pr.category_id
           JOIN public.partners pt ON pt.id = p.partner_id
           LEFT JOIN public.insurers ins ON ins.id = p.insurer_id
           LEFT JOIN public.consortium_administrators ca ON ca.id = p.consortium_administrator_id
           LEFT JOIN public.profiles bp ON bp.id = p.responsible_broker_profile_id
           WHERE ($1::uuid IS NULL OR qr.customer_id = $1::uuid)
           ORDER BY p.created_at DESC LIMIT 50`,
          [customerId]
        ),
        client.query(
          `SELECT ct.*, pr.name AS product_name, pt.name AS partner_name
           FROM public.contracts ct
           JOIN public.products pr ON pr.id = ct.product_id
           JOIN public.partners pt ON pt.id = ct.partner_id
           WHERE ($1::uuid IS NULL OR ct.customer_id = $1::uuid)
           ORDER BY ct.created_at DESC LIMIT 50`,
          [customerId]
        ),
        client.query(
          `SELECT prc.*, ins.name AS insurer_name, ins.assistance_phone, ins.claims_portal_url, ct.contract_number
           FROM public.policy_records prc
           JOIN public.contracts ct ON ct.id = prc.contract_id
           JOIN public.insurers ins ON ins.id = prc.insurer_id
           WHERE ($1::uuid IS NULL OR ct.customer_id = $1::uuid)
           ORDER BY prc.ends_at ASC`,
          [customerId]
        ),
        client.query(
          `SELECT cr.*, ca.name AS administrator_name, ca.bcb_authorization_code, ct.contract_number
           FROM public.consortium_records cr
           JOIN public.contracts ct ON ct.id = cr.contract_id
           JOIN public.consortium_administrators ca ON ca.id = cr.consortium_administrator_id
           WHERE ($1::uuid IS NULL OR ct.customer_id = $1::uuid)
           ORDER BY cr.created_at DESC`,
          [customerId]
        ),
        client.query(
          `SELECT * FROM public.documents WHERE ($1::uuid IS NULL OR customer_id = $1::uuid) ORDER BY created_at DESC LIMIT 50`,
          [customerId]
        ),
        client.query(
          `SELECT rr.*, prc.policy_number, prc.insured_asset_description
           FROM public.renewal_reminders rr
           LEFT JOIN public.policy_records prc ON prc.id = rr.policy_record_id
           WHERE ($1::uuid IS NULL OR rr.customer_id = $1::uuid)
           ORDER BY rr.policy_end_date ASC`,
          [customerId]
        ),
        client.query(
          `SELECT * FROM public.support_tickets WHERE ($1::uuid IS NULL OR customer_id = $1::uuid) ORDER BY created_at DESC LIMIT 30`,
          [customerId]
        ),
        client.query(
          `SELECT cv.*,
                  COALESCE(
                    (SELECT json_agg(json_build_object('id', m.id, 'sender_type', m.sender_type, 'content', m.content, 'created_at', m.created_at) ORDER BY m.created_at ASC)
                     FROM public.messages m WHERE m.conversation_id = cv.id),
                    '[]'::json
                  ) AS messages
           FROM public.conversations cv
           WHERE ($1::uuid IS NULL OR cv.customer_id = $1::uuid)
           ORDER BY cv.last_message_at DESC LIMIT 15`,
          [customerId]
        ),
        client.query(
          `SELECT * FROM public.notifications WHERE recipient_profile_id = $1 ORDER BY created_at DESC LIMIT 30`,
          [session.userId]
        ),
        client.query(
          `SELECT * FROM public.referrals WHERE ($1::uuid IS NULL OR referrer_customer_id = $1::uuid) ORDER BY created_at DESC LIMIT 30`,
          [customerId]
        ),
        client.query(
          `SELECT * FROM public.consent_records WHERE profile_id = $1 ORDER BY granted_at DESC LIMIT 30`,
          [session.userId]
        ),
      ]);

      return {
        profile,
        quotes: quotes.rows,
        proposals: proposals.rows,
        contracts: contracts.rows,
        policies: policies.rows,
        consortiums: consortiums.rows,
        documents: documents.rows,
        reminders: reminders.rows,
        tickets: tickets.rows,
        conversations: conversations.rows,
        notifications: notifications.rows,
        referrals: referrals.rows,
        consents: consents.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/client/overview GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar Meu Painel de Proteção.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });

  try {
    const parsed = updatePrefsSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    await withSystemContext(async (client) => {
      if (d.fullName || d.phone !== undefined || d.communicationPreferences) {
        await client.query(
          `UPDATE public.profiles
           SET full_name = COALESCE($2, full_name),
               phone = COALESCE($3, phone),
               communication_preferences = COALESCE($4::jsonb, communication_preferences)
           WHERE id = $1`,
          [
            session.userId,
            d.fullName ?? null,
            d.phone ?? null,
            d.communicationPreferences ? JSON.stringify(d.communicationPreferences) : null,
          ]
        );
      }
      if (session.customerId) {
        await client.query(
          `UPDATE public.customers
           SET full_name = COALESCE($2, full_name),
               phone = COALESCE($3, phone),
               cep = COALESCE($4, cep),
               city = COALESCE($5, city),
               state = COALESCE($6, state),
               address_line = COALESCE($7, address_line),
               communication_preferences = COALESCE($8::jsonb, communication_preferences)
           WHERE id = $1`,
          [
            session.customerId,
            d.fullName ?? null,
            d.phone ?? null,
            d.cep ?? null,
            d.city ?? null,
            d.state ?? null,
            d.addressLine ?? null,
            d.communicationPreferences ? JSON.stringify(d.communicationPreferences) : null,
          ]
        );
      }

      if (d.communicationPreferences) {
        await recordConsent(client, {
          profileId: session.userId,
          customerId: session.customerId,
          consentType: 'marketing_email',
          granted: d.communicationPreferences.marketing,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
        await recordConsent(client, {
          profileId: session.userId,
          customerId: session.customerId,
          consentType: 'whatsapp_notifications',
          granted: d.communicationPreferences.whatsapp,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
      }

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        action: 'client.profile_updated',
        entityType: 'profile',
        entityId: session.userId,
        newState: d,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[api/client/overview PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar perfil e preferências.' }, { status: 500 });
  }
}
