import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withSystemContext } from '@/lib/db';
import { extractRequestMeta, recordAuditLog, recordConsent } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { sendConsentAwareNotification } from '@/lib/integrations/connector';

const applySchema = z.object({
  name: z.string().min(2, 'Informe o nome comercial'),
  legalName: z.string().min(3, 'Informe a razão social'),
  cnpj: z.string().min(14, 'Informe um CNPJ válido'),
  partnerType: z.enum([
    'insurer',
    'consortium_admin',
    'brokerage_partner',
    'commercial_representative',
    'multicalculo_platform',
    'authorized_distributor',
    'financial_partner',
    'assistance_provider',
  ]),
  regulatoryAuthority: z.enum(['susep', 'bcb', 'cvm', 'none']).default('susep'),
  regulatoryCode: z.string().max(80).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  website: z.string().max(200).optional().nullable(),
  contactName: z.string().min(2, 'Informe o contato comercial'),
  contactEmail: z.string().email('E-mail comercial inválido').transform((v) => v.toLowerCase().trim()),
  contactPhone: z.string().min(10, 'Informe telefone comercial com DDD'),
  productsOfferedNotes: z.string().min(5, 'Descreva os produtos oferecidos').max(1500),
  negotiatedCommissionPct: z.coerce.number().min(0).max(100).optional().nullable(),
  hasApi: z.boolean().default(false),
  apiDocumentationUrl: z.string().max(300).optional().nullable(),
  consentLgpd: z.literal(true, {
    message: 'É obrigatório aceitar os termos e autorizar o tratamento dos dados comerciais (LGPD).',
  }),
});

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const meta = extractRequestMeta(request);
  const rl = await checkRateLimit({
    key: `partner-apply:ip:${meta.ipAddress || 'unknown'}`,
    limit: 10,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Muitas solicitações. Aguarde alguns minutos.' }, { status: 429 });
  }

  try {
    const parsed = applySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Verifique os campos obrigatórios.', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const result = await withSystemContext(async (client) => {
      const orgRes = await client.query<{ id: string }>(
        `SELECT id FROM public.organizations WHERE active = TRUE ORDER BY created_at ASC LIMIT 1`
      );
      const orgId = orgRes.rows[0].id;

      const existing = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM public.partners WHERE cnpj = $1 LIMIT 1`,
        [d.cnpj.trim()]
      );
      if (existing.rows.length > 0) {
        return {
          errorStatus: 409,
          error: `Já existe um cadastro de parceria para o CNPJ informado (${existing.rows[0].name}). Nossa equipe comercial pode atualizar seu protocolo na Central de Parcerias.`,
        } as const;
      }

      const ins = await client.query<{ id: string }>(
        `INSERT INTO public.partners
         (organization_id, name, legal_name, cnpj, partner_type, regulatory_authority, regulatory_code, approval_status, partnership_stage, contact_name, commercial_contact_name, contact_email, contact_phone, address, website, description, products_offered_notes, negotiated_commission_pct, active, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'pending','prospectado',$8,$8,$9,$10,$11,$12,$13,$13,$14,TRUE,FALSE)
         RETURNING id`,
        [
          orgId,
          d.name.trim(),
          d.legalName.trim(),
          d.cnpj.trim(),
          d.partnerType,
          d.regulatoryAuthority,
          d.regulatoryCode || null,
          d.contactName.trim(),
          d.contactEmail,
          d.contactPhone.trim(),
          d.address || null,
          d.website || null,
          d.productsOfferedNotes.trim(),
          d.negotiatedCommissionPct ?? null,
        ]
      );
      const partnerId = ins.rows[0].id;

      await client.query(
        `INSERT INTO public.partner_prospect_activities
         (organization_id, partner_id, activity_type, subject, body, recipient_email, delivery_status)
         VALUES ($1,$2,'prospeccao','Cadastro espontâneo via página /seja-parceiro',$3,$4,'recorded')`,
        [
          orgId,
          partnerId,
          `Produtos: ${d.productsOfferedNotes}. API disponível: ${d.hasApi ? 'Sim' : 'Não'}${d.apiDocumentationUrl ? ` (${d.apiDocumentationUrl})` : ''}.`,
          d.contactEmail,
        ]
      );

      await recordConsent(client, {
        consentType: 'privacy_policy',
        granted: true,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      // Notificar administradores
      const admins = await client.query<{ id: string }>(
        `SELECT p.id FROM public.profiles p JOIN public.roles r ON r.id = p.role_id
         WHERE p.organization_id = $1 AND r.code IN ('super_admin','admin','commercial_manager') AND p.active = TRUE`,
        [orgId]
      );
      for (const adm of admins.rows) {
        await sendConsentAwareNotification(client, {
          recipientProfileId: adm.id,
          organizationId: orgId,
          eventType: 'partner_application_received',
          title: `Nova proposta de parceria: ${d.name}`,
          body: `${d.legalName} (${d.partnerType}) enviou solicitação de parceria pela página pública. Acesse a Central de Parcerias para homologação.`,
          linkUrl: '/admin?tab=parcerias',
          requestedChannels: ['in_app', 'email'],
          dedupKeyBase: `partner-apply:${partnerId}:${adm.id}`,
        });
      }

      await recordAuditLog(client, {
        actorRole: 'anonymous',
        organizationId: orgId,
        partnerId,
        action: 'partnership.public_application_submitted',
        entityType: 'partner',
        entityId: partnerId,
        newState: { name: d.name, partnerType: d.partnerType, cnpj: d.cnpj },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return { partnerId };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.errorStatus });
    }

    return NextResponse.json(
      {
        ok: true,
        partnerId: result.partnerId,
        message:
          'Solicitação de parceria registrada na Central de Parcerias PROTEGE+. Nossa equipe analisará a documentação regulatória e retornará pelo e-mail informado.',
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[api/partners/apply POST]', err);
    return NextResponse.json({ error: 'Erro ao registrar solicitação de parceria.' }, { status: 500 });
  }
}
