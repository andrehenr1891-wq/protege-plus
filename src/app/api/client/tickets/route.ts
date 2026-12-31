import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, isStaffRole, recordAuditLog, toRlsContext } from '@/lib/auth';

const createTicketSchema = z.object({
  contractId: z.string().uuid().optional().nullable(),
  category: z.enum(['cotacao', 'sinistro', 'renovacao', 'consorcio_lance', 'cobranca', 'lgpd', 'suporte_geral']),
  priority: z.enum(['baixa', 'media', 'alta', 'urgente']).default('media'),
  subject: z.string().min(4, 'Informe o assunto').max(180),
  description: z.string().min(10, 'Descreva sua solicitação').max(2000),
});

const patchTicketSchema = z.object({
  ticketId: z.string().uuid(),
  status: z.enum(['open', 'in_progress', 'waiting_customer', 'resolved', 'closed']),
  resolutionNotes: z.string().max(1500).optional(),
});

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session || !session.customerId) {
    return NextResponse.json({ error: 'Faça login com uma conta de cliente para abrir chamado.' }, { status: 401 });
  }

  try {
    const parsed = createTicketSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const protocol = `ATD-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
    const meta = extractRequestMeta(request);

    const created = await withRlsContext(toRlsContext(session), async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO public.support_tickets
         (organization_id, customer_id, contract_id, protocol_number, category, priority, subject, description, status, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'open',$9)
         RETURNING id`,
        [
          session.organizationId,
          session.customerId,
          d.contractId ?? null,
          protocol,
          d.category,
          d.priority,
          d.subject,
          d.description,
          session.isDemo,
        ]
      );
      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        action: 'ticket.created',
        entityType: 'support_ticket',
        entityId: rows[0].id,
        newState: { protocol, category: d.category },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      return { id: rows[0].id, protocol };
    });

    return NextResponse.json({ ok: true, ...created }, { status: 201 });
  } catch (err) {
    console.error('[api/client/tickets POST]', err);
    return NextResponse.json({ error: 'Erro ao abrir solicitação de atendimento.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session || !isStaffRole(session.role)) {
    return NextResponse.json({ error: 'Apenas equipe autorizada pode atualizar chamados.' }, { status: 403 });
  }

  try {
    const parsed = patchTicketSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    await withRlsContext(toRlsContext(session), async (client) => {
      await client.query(
        `UPDATE public.support_tickets SET status = $2, resolution_notes = COALESCE($3, resolution_notes) WHERE id = $1`,
        [d.ticketId, d.status, d.resolutionNotes ?? null]
      );
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[api/client/tickets PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar chamado.' }, { status: 500 });
  }
}
