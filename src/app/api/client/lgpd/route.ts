import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withSystemContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, recordAuditLog, recordConsent } from '@/lib/auth';

const deleteReqSchema = z.object({
  reason: z.string().min(5, 'Informe o motivo ou escopo da solicitação LGPD').max(500),
});

/**
 * LGPD Art. 18, V — Portabilidade e acesso completo aos dados pessoais do titular.
 */
export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  const meta = extractRequestMeta(request);

  try {
    const exportPayload = await withSystemContext(async (client) => {
      const profile = await client.query(`SELECT id, full_name, email, cpf_cnpj, phone, communication_preferences, created_at FROM public.profiles WHERE id = $1`, [session.userId]);
      const customer = await client.query(`SELECT * FROM public.customers WHERE profile_id = $1`, [session.userId]);
      const quotes = await client.query(`SELECT protocol_number, quoting_modality, form_data, status, created_at FROM public.quote_requests WHERE customer_id = $1`, [session.customerId]);
      const contracts = await client.query(`SELECT contract_number, segment, total_value_cents, status, starts_at, ends_at FROM public.contracts WHERE customer_id = $1`, [session.customerId]);
      const consents = await client.query(`SELECT consent_type, policy_version, granted, granted_at, revoked_at FROM public.consent_records WHERE profile_id = $1 ORDER BY granted_at DESC`, [session.userId]);
      const documents = await client.query(`SELECT document_type, file_name, mime_type, created_at FROM public.documents WHERE customer_id = $1`, [session.customerId]);
      const tickets = await client.query(`SELECT protocol_number, category, subject, status, created_at FROM public.support_tickets WHERE customer_id = $1`, [session.customerId]);

      await recordConsent(client, {
        profileId: session.userId,
        customerId: session.customerId,
        consentType: 'lgpd_data_export',
        granted: true,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        action: 'lgpd.data_exported',
        entityType: 'profile',
        entityId: session.userId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return {
        exportedAt: new Date().toISOString(),
        legalBasis: 'LGPD — Lei nº 13.709/2018, Art. 18 (Acesso e Portabilidade de Dados Pessoais)',
        controller: 'PROTEGE+ Tecnologia e Distribuição Comercial',
        profile: profile.rows[0] ?? null,
        customer: customer.rows[0] ?? null,
        quoteRequests: quotes.rows,
        contracts: contracts.rows,
        consentHistory: consents.rows,
        documents: documents.rows,
        supportTickets: tickets.rows,
      };
    });

    return NextResponse.json(exportPayload);
  } catch (err) {
    console.error('[api/client/lgpd GET]', err);
    return NextResponse.json({ error: 'Erro ao exportar dados pessoais.' }, { status: 500 });
  }
}

/**
 * LGPD Art. 18, VI — Solicitação formal de eliminação/anonimização de dados pessoais
 * (preservando apenas guarda obrigatória regulatória SUSEP/BCB/Fiscal prevista no Art. 16).
 */
export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  const meta = extractRequestMeta(request);

  try {
    const parsed = deleteReqSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Motivo inválido.' }, { status: 400 });
    }

    const protocol = `LGPD-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
    await withSystemContext(async (client) => {
      if (session.customerId) {
        await client.query(
          `UPDATE public.customers SET lgpd_deletion_requested_at = NOW() WHERE id = $1`,
          [session.customerId]
        );
        await client.query(
          `INSERT INTO public.support_tickets
           (organization_id, customer_id, protocol_number, category, priority, subject, description, status, is_demo)
           VALUES ($1,$2,$3,'lgpd','alta','Solicitação de Exclusão/Anonimização de Dados (LGPD Art. 18)',$4,'open',$5)`,
          [session.organizationId, session.customerId, protocol, parsed.data.reason, session.isDemo]
        );
      }

      await recordConsent(client, {
        profileId: session.userId,
        customerId: session.customerId,
        consentType: 'lgpd_deletion_request',
        granted: true,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        action: 'lgpd.deletion_requested',
        entityType: 'customer',
        entityId: session.customerId ?? session.userId,
        newState: { protocol, reason: parsed.data.reason },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    });

    return NextResponse.json(
      {
        ok: true,
        protocol,
        message:
          'Solicitação LGPD registrada com protocolo oficial. Dados não sujeitos à guarda regulatória legal (SUSEP/BCB/Fiscal — Art. 16 LGPD) serão eliminados/anonimizados em até 15 dias.',
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[api/client/lgpd POST]', err);
    return NextResponse.json({ error: 'Erro ao registrar solicitação LGPD.' }, { status: 500 });
  }
}
