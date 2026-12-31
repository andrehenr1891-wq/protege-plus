import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext, withSystemContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  hasPermission,
  recordAuditLog,
  recordConsent,
  toRlsContext,
} from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { sendConsentAwareNotification } from '@/lib/integrations/connector';

const createContactSchema = z.object({
  fullName: z.string().min(3, 'Informe seu nome completo'),
  email: z.string().email('Informe um e-mail válido').transform((v) => v.toLowerCase().trim()),
  phone: z.string().max(30).optional().nullable(),
  department: z.enum(['comercial', 'suporte', 'parcerias', 'ouvidoria', 'lgpd']).default('comercial'),
  subject: z.string().min(3, 'Informe o assunto').max(180),
  message: z.string().min(10, 'Descreva sua mensagem (mínimo 10 caracteres)').max(3000),
  consentLgpd: z.literal(true, {
    message: 'É necessário autorizar o tratamento dos dados para retorno do atendimento (LGPD).',
  }),
});

const updateContactSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['new', 'in_progress', 'answered', 'closed']),
  resolutionNotes: z.string().max(1500).optional().nullable(),
});

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'support.manage') && !hasPermission(session, 'crm.read')) {
    return NextResponse.json({ error: 'Sem permissão para listar mensagens de contato.' }, { status: 403 });
  }

  const messages = await withRlsContext(toRlsContext(session), async (client) => {
    const { rows } = await client.query(
      `SELECT cm.*, p.full_name AS handled_by_name
       FROM public.contact_messages cm
       LEFT JOIN public.profiles p ON p.id = cm.handled_by
       ORDER BY cm.created_at DESC
       LIMIT 100`
    );
    return rows;
  });

  return NextResponse.json({ messages });
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const meta = extractRequestMeta(request);
  const rl = await checkRateLimit({
    key: `contact:ip:${meta.ipAddress || 'unknown'}`,
    limit: 12,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Limite de mensagens atingido. Aguarde alguns minutos.' }, { status: 429 });
  }

  try {
    const parsed = createContactSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Verifique os campos do formulário.' },
        { status: 400 }
      );
    }
    const d = parsed.data;

    const outcome = await withSystemContext(async (client) => {
      const orgRes = await client.query<{ id: string }>(
        `SELECT id FROM public.organizations WHERE active = TRUE ORDER BY created_at ASC LIMIT 1`
      );
      const orgId = orgRes.rows[0].id;

      // Gerar oportunidade comercial no CRM quando o contato for comercial/parcerias
      let leadId: string | null = null;
      if (d.department === 'comercial') {
        const catRes = await client.query<{ id: string }>(
          `SELECT id FROM public.product_categories WHERE is_active = TRUE ORDER BY sort_order ASC LIMIT 1`
        );
        if (catRes.rows[0]) {
          const leadIns = await client.query<{ id: string }>(
            `INSERT INTO public.leads
             (organization_id, product_category_id, dedup_key, full_name, email, phone, stage, priority, source_channel, notes, is_demo)
             VALUES ($1,$2,$3,$4,$5,$6,'novo_lead','media','formulario_contato',$7,FALSE)
             RETURNING id`,
            [
              orgId,
              catRes.rows[0].id,
              `${d.email}|contato|${Date.now()}`,
              d.fullName,
              d.email,
              d.phone ?? null,
              `[${d.subject}] ${d.message}`,
            ]
          );
          leadId = leadIns.rows[0].id;
        }
      }

      const ins = await client.query<{ id: string }>(
        `INSERT INTO public.contact_messages
         (organization_id, lead_id, full_name, email, phone, subject, department, message, ip_address)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING id`,
        [orgId, leadId, d.fullName, d.email, d.phone ?? null, d.subject, d.department, d.message, meta.ipAddress]
      );
      const msgId = ins.rows[0].id;

      await recordConsent(client, {
        consentType: 'privacy_policy',
        granted: true,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      const staff = await client.query<{ id: string }>(
        `SELECT p.id FROM public.profiles p JOIN public.roles r ON r.id = p.role_id
         WHERE p.organization_id = $1 AND r.code IN ('super_admin','admin','support','commercial_manager') AND p.active = TRUE
         LIMIT 5`,
        [orgId]
      );
      for (const st of staff.rows) {
        await sendConsentAwareNotification(client, {
          recipientProfileId: st.id,
          organizationId: orgId,
          eventType: 'contact_message_received',
          title: `Novo contato (${d.department}): ${d.subject}`,
          body: `${d.fullName} (${d.email}) enviou uma mensagem pela página /contato.`,
          linkUrl: '/admin?tab=compliance',
          requestedChannels: ['in_app', 'email'],
          dedupKeyBase: `contact:${msgId}:${st.id}`,
        });
      }

      await recordAuditLog(client, {
        actorRole: 'anonymous',
        organizationId: orgId,
        action: 'contact.message_submitted',
        entityType: 'contact_message',
        entityId: msgId,
        newState: { department: d.department, leadCreated: Boolean(leadId) },
        ipAddress: meta.ipAddress,
      });

      return { id: msgId, leadId };
    });

    return NextResponse.json(
      {
        ok: true,
        ...outcome,
        message: 'Mensagem registrada com sucesso! Nossa equipe retornará pelo canal informado.',
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[api/contact POST]', err);
    return NextResponse.json({ error: 'Erro ao registrar mensagem de contato.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'support.manage')) {
    return NextResponse.json({ error: 'Sem permissão para atualizar mensagens de contato.' }, { status: 403 });
  }

  const parsed = updateContactSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: 'Dados inválidos.' }, { status: 400 });
  }
  const d = parsed.data;
  await withRlsContext(toRlsContext(session), async (client) => {
    await client.query(
      `UPDATE public.contact_messages
       SET status = $2, resolution_notes = COALESCE($3, resolution_notes), handled_by = $4
       WHERE id = $1`,
      [d.id, d.status, d.resolutionNotes ?? null, session.userId]
    );
  });
  return NextResponse.json({ ok: true });
}
