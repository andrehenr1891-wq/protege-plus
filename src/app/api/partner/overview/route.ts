import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext, withSystemContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  isPartnerRole,
  isStaffRole,
  recordAuditLog,
  toRlsContext,
} from '@/lib/auth';
import { sendConsentAwareNotification } from '@/lib/integrations/connector';

const updateProfileSchema = z.object({
  contactName: z.string().min(2).max(120).optional(),
  contactEmail: z.string().email().optional(),
  contactPhone: z.string().max(40).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  website: z.string().max(200).optional().nullable(),
  slaHours: z.coerce.number().min(1).max(240).optional(),
});

const adminMessageSchema = z.object({
  subject: z.string().min(3).max(160),
  message: z.string().min(5).max(2000),
});

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!isPartnerRole(session.role) && !isStaffRole(session.role)) {
    return NextResponse.json({ error: 'Acesso restrito ao Portal de Parceiros.' }, { status: 403 });
  }

  if (isPartnerRole(session.role) && !session.partnerId) {
    return NextResponse.json({ error: 'Conta de parceiro sem organização parceira vinculada.' }, { status: 403 });
  }
  const scopedPartnerId = isPartnerRole(session.role) ? session.partnerId : null;

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      // Consultas sequenciais no PoolClient (sem aviso de concorrência do pg v9) + RLS + filtro explícito
      const partnerInfo = scopedPartnerId
        ? await client.query(`SELECT * FROM public.partners WHERE id = $1 LIMIT 1`, [scopedPartnerId])
        : await client.query(`SELECT * FROM public.partners ORDER BY name LIMIT 1`);

      const effectivePartnerId = scopedPartnerId || partnerInfo.rows[0]?.id || null;

      const leads = await client.query(
        `SELECT l.*, pc.name AS category_name, pc.segment, pr.name AS product_name
         FROM public.leads l
         JOIN public.product_categories pc ON pc.id = l.product_category_id
         LEFT JOIN public.products pr ON pr.id = l.product_id
         WHERE ($1::uuid IS NULL OR l.partner_id = $1::uuid)
         ORDER BY l.created_at DESC LIMIT 80`,
        [scopedPartnerId]
      );

      const quotes = await client.query(
        `SELECT qr.*, pc.name AS category_name, pc.segment, pc.requires_susep_broker, pr.name AS product_name, l.full_name AS lead_name, l.email AS lead_email
         FROM public.quote_requests qr
         JOIN public.product_categories pc ON pc.id = qr.product_category_id
         JOIN public.leads l ON l.id = qr.lead_id
         LEFT JOIN public.products pr ON pr.id = qr.product_id
         WHERE ($1::uuid IS NULL OR qr.partner_id = $1::uuid)
         ORDER BY qr.created_at DESC LIMIT 80`,
        [scopedPartnerId]
      );

      const proposals = await client.query(
        `SELECT p.*, qr.protocol_number, pr.name AS product_name
         FROM public.proposals p
         JOIN public.quote_requests qr ON qr.id = p.quote_request_id
         JOIN public.products pr ON pr.id = p.product_id
         WHERE ($1::uuid IS NULL OR p.partner_id = $1::uuid)
         ORDER BY p.created_at DESC LIMIT 80`,
        [scopedPartnerId]
      );

      const contracts = await client.query(
        `SELECT ct.*, cu.full_name AS customer_name, pr.name AS product_name
         FROM public.contracts ct
         JOIN public.customers cu ON cu.id = ct.customer_id
         JOIN public.products pr ON pr.id = ct.product_id
         WHERE ($1::uuid IS NULL OR ct.partner_id = $1::uuid)
         ORDER BY ct.created_at DESC LIMIT 80`,
        [scopedPartnerId]
      );

      const commissions = await client.query(
        `SELECT cm.*, ct.contract_number, pr.name AS product_name
         FROM public.commissions cm
         JOIN public.contracts ct ON ct.id = cm.contract_id
         JOIN public.products pr ON pr.id = cm.product_id
         WHERE ($1::uuid IS NULL OR cm.partner_id = $1::uuid)
         ORDER BY cm.created_at DESC LIMIT 80`,
        [scopedPartnerId]
      );

      const products = await client.query(
        `SELECT pr.*, pc.name AS category_name, pc.segment
         FROM public.products pr
         JOIN public.product_categories pc ON pc.id = pr.category_id
         WHERE ($1::uuid IS NULL OR pr.partner_id = $1::uuid)
         ORDER BY pr.name ASC`,
        [scopedPartnerId]
      );

      const documents = await client.query(
        `SELECT id, document_type, file_name, file_size_bytes, verification_status, created_at
         FROM public.documents
         WHERE ($1::uuid IS NULL OR partner_id = $1::uuid)
         ORDER BY created_at DESC LIMIT 60`,
        [scopedPartnerId]
      );

      const adminMessages = effectivePartnerId
        ? await client.query(
            `SELECT id, action, new_state, created_at
             FROM public.audit_logs
             WHERE partner_id = $1 AND action = 'partner.message_to_admin'
             ORDER BY created_at DESC LIMIT 30`,
            [effectivePartnerId]
          )
        : { rows: [] };

      const categories = await client.query(
        `SELECT id, name, slug, segment FROM public.product_categories WHERE is_active = TRUE ORDER BY sort_order ASC`
      );

      return {
        partner: partnerInfo.rows[0] ?? null,
        isolatedPartnerId: session.partnerId,
        leads: leads.rows,
        quotes: quotes.rows,
        proposals: proposals.rows,
        contracts: contracts.rows,
        commissions: commissions.rows,
        products: products.rows,
        documents: documents.rows,
        adminMessages: adminMessages.rows,
        categories: categories.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/partner/overview GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar portal do parceiro.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!isPartnerRole(session.role) && !isStaffRole(session.role)) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  const parsed = updateProfileSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
  }
  const d = parsed.data;
  const meta = extractRequestMeta(request);

  const partnerId = isPartnerRole(session.role) ? session.partnerId : null;
  if (!partnerId) {
    return NextResponse.json({ error: 'Use a Central de Parcerias para editar outros parceiros.' }, { status: 400 });
  }

  await withRlsContext(toRlsContext(session), async (client) => {
    await client.query(
      `UPDATE public.partners
       SET contact_name = COALESCE($2, contact_name),
           commercial_contact_name = COALESCE($2, commercial_contact_name),
           contact_email = COALESCE($3, contact_email),
           contact_phone = COALESCE($4, contact_phone),
           address = COALESCE($5, address),
           website = COALESCE($6, website),
           sla_hours = COALESCE($7, sla_hours)
       WHERE id = $1`,
      [
        partnerId,
        d.contactName ?? null,
        d.contactEmail ?? null,
        d.contactPhone ?? null,
        d.address ?? null,
        d.website ?? null,
        d.slaHours ?? null,
      ]
    );
    await recordAuditLog(client, {
      actorProfileId: session.userId,
      actorRole: session.role,
      organizationId: session.organizationId,
      partnerId,
      action: 'partner.profile_updated',
      entityType: 'partner',
      entityId: partnerId,
      newState: d,
      ipAddress: meta.ipAddress,
    });
  });

  return NextResponse.json({ ok: true });
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!isPartnerRole(session.role) && !isStaffRole(session.role)) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  const parsed = adminMessageSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Mensagem inválida.' }, { status: 400 });
  }
  const d = parsed.data;
  const meta = extractRequestMeta(request);

  await withRlsContext(toRlsContext(session), async (client) => {
    await recordAuditLog(client, {
      actorProfileId: session.userId,
      actorRole: session.role,
      organizationId: session.organizationId,
      partnerId: session.partnerId,
      action: 'partner.message_to_admin',
      entityType: 'partner',
      entityId: session.partnerId ?? session.userId,
      newState: { subject: d.subject, message: d.message, senderName: session.fullName },
      ipAddress: meta.ipAddress,
    });
  });

  await withSystemContext(async (client) => {
    const admins = await client.query<{ id: string }>(
      `SELECT p.id FROM public.profiles p JOIN public.roles r ON r.id = p.role_id
       WHERE p.organization_id = $1 AND r.code IN ('super_admin','admin','commercial_manager') AND p.active = TRUE LIMIT 5`,
      [session.organizationId]
    );
    for (const adm of admins.rows) {
      await sendConsentAwareNotification(client, {
        recipientProfileId: adm.id,
        organizationId: session.organizationId,
        eventType: 'partner_message',
        title: `Mensagem de Parceiro (${session.partnerName || session.fullName}): ${d.subject}`,
        body: d.message,
        linkUrl: '/admin?tab=parcerias',
        requestedChannels: ['in_app', 'email'],
        dedupKeyBase: `partner-msg:${session.userId}:${Date.now()}:${adm.id}`,
      });
    }
  });

  return NextResponse.json({ ok: true, message: 'Mensagem enviada e auditada para a Administração PROTEGE+.' }, { status: 201 });
}
