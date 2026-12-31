import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  hasPermission,
  recordAuditLog,
  toRlsContext,
} from '@/lib/auth';

const createCustomerSchema = z.object({
  fullName: z.string().min(3, 'Informe nome ou razão social'),
  personType: z.enum(['PF', 'PJ']).default('PF'),
  cpfCnpj: z.string().min(11, 'Informe CPF ou CNPJ válido').optional().nullable(),
  email: z.string().email('E-mail inválido').transform((v) => v.toLowerCase().trim()),
  phone: z.string().min(8).optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  state: z.string().max(2).optional().nullable(),
  addressLine: z.string().max(200).optional().nullable(),
  segmentTag: z.string().max(60).default('geral'),
});

const updateCustomerSchema = z.object({
  customerId: z.string().uuid(),
  fullName: z.string().min(3).optional(),
  personType: z.enum(['PF', 'PJ']).optional(),
  cpfCnpj: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  city: z.string().optional().nullable(),
  state: z.string().max(2).optional().nullable(),
  segmentTag: z.string().max(60).optional(),
});

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'crm.read')) {
    return NextResponse.json({ error: 'Sem permissão para consultar clientes.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const personType = searchParams.get('personType');
  const segmentTag = searchParams.get('segmentTag');
  const q = searchParams.get('q')?.trim();

  try {
    const customers = await withRlsContext(toRlsContext(session), async (client) => {
      const conds: string[] = ['c.organization_id = $1'];
      const params: unknown[] = [session.organizationId];
      if (personType === 'PF' || personType === 'PJ') {
        params.push(personType);
        conds.push(`c.person_type = $${params.length}`);
      }
      if (segmentTag) {
        params.push(segmentTag);
        conds.push(`c.segment_tag = $${params.length}`);
      }
      if (q) {
        params.push(`%${q}%`);
        conds.push(`(c.full_name ILIKE $${params.length} OR c.email ILIKE $${params.length} OR COALESCE(c.cpf_cnpj,'') ILIKE $${params.length})`);
      }

      const { rows } = await client.query(
        `SELECT c.*,
                (SELECT COUNT(*)::int FROM public.leads l WHERE l.customer_id = c.id) AS leads_count,
                (SELECT COUNT(*)::int FROM public.quote_requests qr WHERE qr.customer_id = c.id) AS quotes_count,
                (SELECT COUNT(*)::int FROM public.contracts ct WHERE ct.customer_id = c.id AND ct.status = 'active') AS active_contracts_count,
                (SELECT COUNT(*)::int FROM public.documents d WHERE d.customer_id = c.id) AS documents_count
         FROM public.customers c
         WHERE ${conds.join(' AND ')}
         ORDER BY c.created_at DESC
         LIMIT 150`,
        params
      );
      return rows;
    });

    return NextResponse.json({ customers });
  } catch (err) {
    console.error('[api/crm/customers GET]', err);
    return NextResponse.json({ error: 'Erro ao listar clientes.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'crm.write')) {
    return NextResponse.json({ error: 'Sem permissão para cadastrar clientes.' }, { status: 403 });
  }

  try {
    const parsed = createCustomerSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const created = await withRlsContext(toRlsContext(session), async (client) => {
      const refCode = `${d.fullName.replace(/[^A-Za-z]/g, '').slice(0, 6).toUpperCase() || 'CLI'}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const res = await client.query<{ id: string }>(
        `INSERT INTO public.customers
         (organization_id, full_name, person_type, cpf_cnpj, email, phone, city, state, address_line, segment_tag, referral_code, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,FALSE)
         RETURNING id`,
        [
          session.organizationId,
          d.fullName,
          d.personType,
          d.cpfCnpj ?? null,
          d.email,
          d.phone ?? null,
          d.city ?? null,
          d.state?.toUpperCase() ?? null,
          d.addressLine ?? null,
          d.segmentTag,
          refCode,
        ]
      );
      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        action: 'crm.customer_created',
        entityType: 'customer',
        entityId: res.rows[0].id,
        newState: { fullName: d.fullName, personType: d.personType, segmentTag: d.segmentTag },
        ipAddress: meta.ipAddress,
      });
      return res.rows[0];
    });

    return NextResponse.json({ ok: true, id: created.id }, { status: 201 });
  } catch (err) {
    console.error('[api/crm/customers POST]', err);
    return NextResponse.json({ error: 'Erro ao cadastrar cliente.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'crm.write')) {
    return NextResponse.json({ error: 'Sem permissão para editar clientes.' }, { status: 403 });
  }

  try {
    const parsed = updateCustomerSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    await withRlsContext(toRlsContext(session), async (client) => {
      await client.query(
        `UPDATE public.customers
         SET full_name = COALESCE($2, full_name),
             person_type = COALESCE($3, person_type),
             cpf_cnpj = COALESCE($4, cpf_cnpj),
             phone = COALESCE($5, phone),
             city = COALESCE($6, city),
             state = COALESCE($7, state),
             segment_tag = COALESCE($8, segment_tag)
         WHERE id = $1 AND organization_id = $9`,
        [
          d.customerId,
          d.fullName ?? null,
          d.personType ?? null,
          d.cpfCnpj ?? null,
          d.phone ?? null,
          d.city ?? null,
          d.state?.toUpperCase() ?? null,
          d.segmentTag ?? null,
          session.organizationId,
        ]
      );
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[api/crm/customers PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar cliente.' }, { status: 500 });
  }
}
