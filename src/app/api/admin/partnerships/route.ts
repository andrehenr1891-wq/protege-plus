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
import { buildPartnershipInviteEmail, sendTransactionalEmail } from '@/lib/mailer';

export const PARTNERSHIP_STAGES = [
  'prospectado',
  'primeiro_contato',
  'aguardando_retorno',
  'em_negociacao',
  'documentacao_pendente',
  'em_homologacao',
  'ativo',
  'suspenso',
  'encerrado',
] as const;

const partnershipActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_prospect'),
    name: z.string().min(2),
    legalName: z.string().min(3),
    cnpj: z.string().min(14),
    partnerType: z.enum([
      'insurer',
      'consortium_admin',
      'financial_partner',
      'brokerage_partner',
      'assistance_provider',
      'commercial_representative',
      'multicalculo_platform',
      'authorized_distributor',
    ]),
    regulatoryAuthority: z.enum(['susep', 'bcb', 'cvm', 'none']).default('susep'),
    regulatoryCode: z.string().optional().nullable(),
    address: z.string().optional().nullable(),
    website: z.string().optional().nullable(),
    contactName: z.string().optional().nullable(),
    contactEmail: z.string().email(),
    contactPhone: z.string().optional().nullable(),
    productsOfferedNotes: z.string().optional().nullable(),
    commercialTerms: z.string().optional().nullable(),
    negotiatedCommissionPct: z.coerce.number().min(0).max(100).optional().nullable(),
    partnershipStage: z.enum(PARTNERSHIP_STAGES).default('prospectado'),
    contractStartDate: z.string().optional().nullable(),
    contractRenewalDate: z.string().optional().nullable(),
    slaHours: z.coerce.number().min(1).max(240).default(24),
  }),
  z.object({
    action: z.literal('update_partner'),
    partnerId: z.string().uuid(),
    partnershipStage: z.enum(PARTNERSHIP_STAGES).optional(),
    internalOwnerProfileId: z.string().uuid().nullable().optional(),
    contactName: z.string().optional().nullable(),
    contactEmail: z.string().email().optional(),
    contactPhone: z.string().optional().nullable(),
    address: z.string().optional().nullable(),
    website: z.string().optional().nullable(),
    regulatoryCode: z.string().optional().nullable(),
    productsOfferedNotes: z.string().optional().nullable(),
    commercialTerms: z.string().optional().nullable(),
    negotiatedCommissionPct: z.coerce.number().min(0).max(100).optional().nullable(),
    commercialContractSigned: z.boolean().optional(),
    contractStartDate: z.string().optional().nullable(),
    contractRenewalDate: z.string().optional().nullable(),
    homologationChecklist: z.record(z.string(), z.boolean()).optional(),
  }),
  z.object({
    action: z.literal('log_activity'),
    partnerId: z.string().uuid(),
    activityType: z.enum([
      'prospeccao',
      'convite_email',
      'resposta_parceiro',
      'reuniao',
      'negociacao',
      'documento',
      'homologacao',
      'tarefa',
    ]),
    subject: z.string().min(3).max(200),
    body: z.string().max(3000).optional().nullable(),
    scheduledAt: z.string().optional().nullable(),
    completed: z.boolean().default(false),
  }),
  z.object({
    action: z.literal('send_invite'),
    partnerId: z.string().uuid(),
    recipientEmail: z.string().email().optional(),
    customNote: z.string().max(1000).optional().nullable(),
  }),
]);

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'partners.read')) {
    return NextResponse.json({ error: 'Sem permissão para acessar a Central de Parcerias.' }, { status: 403 });
  }

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const partnersRes = await client.query(
        `SELECT pt.*,
                owner.full_name AS internal_owner_name,
                (SELECT COUNT(*)::int FROM public.products pr WHERE pr.partner_id = pt.id AND pr.active = TRUE) AS products_count,
                (SELECT COUNT(*)::int FROM public.integrations i WHERE i.partner_id = pt.id) AS integrations_count,
                (SELECT COUNT(*)::int FROM public.documents d WHERE d.partner_id = pt.id) AS documents_count
         FROM public.partners pt
         LEFT JOIN public.profiles owner ON owner.id = pt.internal_owner_profile_id
         ORDER BY pt.updated_at DESC, pt.created_at DESC`
      );

      const activitiesRes = await client.query(
        `SELECT a.*, pt.name AS partner_name, pr.full_name AS author_name
         FROM public.partner_prospect_activities a
         JOIN public.partners pt ON pt.id = a.partner_id
         LEFT JOIN public.profiles pr ON pr.id = a.author_profile_id
         ORDER BY a.created_at DESC
         LIMIT 120`
      );

      const docsRes = await client.query(
        `SELECT d.id, d.partner_id, pt.name AS partner_name, d.document_type, d.file_name, d.file_size_bytes, d.verification_status, d.created_at
         FROM public.documents d
         JOIN public.partners pt ON pt.id = d.partner_id
         WHERE d.partner_id IS NOT NULL
         ORDER BY d.created_at DESC
         LIMIT 100`
      );

      const ownersRes = await client.query(
        `SELECT p.id, p.full_name, r.code AS role_code
         FROM public.profiles p
         JOIN public.roles r ON r.id = p.role_id
         WHERE p.organization_id = $1 AND r.code IN ('super_admin','admin','commercial_manager','broker_susep') AND p.active = TRUE
         ORDER BY p.full_name ASC`,
        [session.organizationId]
      );

      const stageCounts: Record<string, number> = {};
      for (const st of PARTNERSHIP_STAGES) stageCounts[st] = 0;
      for (const pt of partnersRes.rows) {
        stageCounts[pt.partnership_stage] = (stageCounts[pt.partnership_stage] || 0) + 1;
      }

      return {
        partners: partnersRes.rows,
        activities: activitiesRes.rows,
        documents: docsRes.rows,
        internalOwners: ownersRes.rows,
        stageCounts,
        emailProviderConfigured: Boolean(
          process.env.RESEND_API_KEY || process.env.POSTMARK_SERVER_TOKEN || process.env.SMTP_WEBHOOK_URL
        ),
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/admin/partnerships GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar Central de Parcerias.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'partners.write')) {
    return NextResponse.json({ error: 'Sem permissão para gerenciar a Central de Parcerias.' }, { status: 403 });
  }

  try {
    const parsed = partnershipActionSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados inválidos.', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const outcome = await withRlsContext(toRlsContext(session), async (client) => {
      switch (d.action) {
        case 'create_prospect': {
          const approvalStatus =
            d.partnershipStage === 'ativo'
              ? 'approved'
              : d.partnershipStage === 'suspenso'
                ? 'suspended'
                : d.partnershipStage === 'encerrado'
                  ? 'rejected'
                  : 'pending';

          const ins = await client.query<{ id: string }>(
            `INSERT INTO public.partners
             (organization_id, name, legal_name, cnpj, partner_type, regulatory_authority, regulatory_code, approval_status, partnership_stage, contact_name, commercial_contact_name, contact_email, contact_phone, address, website, products_offered_notes, commercial_terms, negotiated_commission_pct, contract_start_date, contract_renewal_date, internal_owner_profile_id, sla_hours, active, is_demo)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,TRUE,FALSE)
             RETURNING id`,
            [
              session.organizationId,
              d.name,
              d.legalName,
              d.cnpj,
              d.partnerType,
              d.regulatoryAuthority,
              d.regulatoryCode ?? null,
              approvalStatus,
              d.partnershipStage,
              d.contactName ?? null,
              d.contactEmail,
              d.contactPhone ?? null,
              d.address ?? null,
              d.website ?? null,
              d.productsOfferedNotes ?? null,
              d.commercialTerms ?? null,
              d.negotiatedCommissionPct ?? null,
              d.contractStartDate || null,
              d.contractRenewalDate || null,
              session.userId,
              d.slaHours,
            ]
          );
          const partnerId = ins.rows[0].id;

          await client.query(
            `INSERT INTO public.partner_prospect_activities
             (organization_id, partner_id, author_profile_id, activity_type, subject, body, recipient_email, delivery_status)
             VALUES ($1,$2,$3,'prospeccao',$4,$5,$6,'recorded')`,
            [
              session.organizationId,
              partnerId,
              `Parceiro prospectado (${d.partnershipStage})`,
              d.productsOfferedNotes || 'Cadastro inicial na Central de Parcerias.',
              d.contactEmail,
            ]
          );

          await recordAuditLog(client, {
            actorProfileId: session.userId,
            actorRole: session.role,
            organizationId: session.organizationId,
            partnerId,
            action: 'partnership.prospect_created',
            entityType: 'partner',
            entityId: partnerId,
            newState: { name: d.name, stage: d.partnershipStage, partnerType: d.partnerType },
            ipAddress: meta.ipAddress,
          });
          return { ok: true, id: partnerId };
        }

        case 'update_partner': {
          const prevRes = await client.query<{
            id: string;
            partnership_stage: string;
            homologation_checklist: Record<string, boolean> | null;
          }>(`SELECT id, partnership_stage, homologation_checklist FROM public.partners WHERE id = $1 LIMIT 1`, [
            d.partnerId,
          ]);
          if (prevRes.rows.length === 0) {
            return { error: 'Parceiro não encontrado.', status: 404 } as const;
          }
          const prev = prevRes.rows[0];
          const mergedChecklist = d.homologationChecklist
            ? { ...(prev.homologation_checklist || {}), ...d.homologationChecklist }
            : prev.homologation_checklist;

          const approvalStatus =
            d.partnershipStage === 'ativo'
              ? 'approved'
              : d.partnershipStage === 'suspenso'
                ? 'suspended'
                : d.partnershipStage === 'encerrado'
                  ? 'rejected'
                  : undefined;

          await client.query(
            `UPDATE public.partners
             SET partnership_stage = COALESCE($2, partnership_stage),
                 approval_status = COALESCE($3, approval_status),
                 approved_at = CASE WHEN $3 = 'approved' THEN COALESCE(approved_at, NOW()) ELSE approved_at END,
                 internal_owner_profile_id = CASE WHEN $4::boolean THEN $5 ELSE internal_owner_profile_id END,
                 contact_name = COALESCE($6, contact_name),
                 commercial_contact_name = COALESCE($6, commercial_contact_name),
                 contact_email = COALESCE($7, contact_email),
                 contact_phone = COALESCE($8, contact_phone),
                 address = COALESCE($9, address),
                 website = COALESCE($10, website),
                 regulatory_code = COALESCE($11, regulatory_code),
                 products_offered_notes = COALESCE($12, products_offered_notes),
                 commercial_terms = COALESCE($13, commercial_terms),
                 negotiated_commission_pct = COALESCE($14, negotiated_commission_pct),
                 commercial_contract_signed = COALESCE($15, commercial_contract_signed),
                 contract_signed_at = CASE WHEN $15 = TRUE THEN COALESCE(contract_signed_at, NOW()) ELSE contract_signed_at END,
                 contract_start_date = COALESCE($16::date, contract_start_date),
                 contract_renewal_date = COALESCE($17::date, contract_renewal_date),
                 homologation_checklist = $18::jsonb
             WHERE id = $1`,
            [
              d.partnerId,
              d.partnershipStage ?? null,
              approvalStatus ?? null,
              d.internalOwnerProfileId !== undefined,
              d.internalOwnerProfileId ?? null,
              d.contactName ?? null,
              d.contactEmail ?? null,
              d.contactPhone ?? null,
              d.address ?? null,
              d.website ?? null,
              d.regulatoryCode ?? null,
              d.productsOfferedNotes ?? null,
              d.commercialTerms ?? null,
              d.negotiatedCommissionPct ?? null,
              d.commercialContractSigned ?? null,
              d.contractStartDate || null,
              d.contractRenewalDate || null,
              JSON.stringify(mergedChecklist || {}),
            ]
          );

          if (d.partnershipStage && d.partnershipStage !== prev.partnership_stage) {
            await client.query(
              `INSERT INTO public.partner_prospect_activities
               (organization_id, partner_id, author_profile_id, activity_type, subject, delivery_status)
               VALUES ($1,$2,$3,'mudanca_status',$4,'recorded')`,
              [
                session.organizationId,
                d.partnerId,
                session.userId,
                `Estágio atualizado: ${prev.partnership_stage} → ${d.partnershipStage}`,
              ]
            );
          }

          await recordAuditLog(client, {
            actorProfileId: session.userId,
            actorRole: session.role,
            organizationId: session.organizationId,
            partnerId: d.partnerId,
            action: 'partnership.updated',
            entityType: 'partner',
            entityId: d.partnerId,
            previousState: { stage: prev.partnership_stage },
            newState: { stage: d.partnershipStage ?? prev.partnership_stage, checklist: mergedChecklist },
            ipAddress: meta.ipAddress,
          });

          return { ok: true };
        }

        case 'log_activity': {
          const ins = await client.query<{ id: string }>(
            `INSERT INTO public.partner_prospect_activities
             (organization_id, partner_id, author_profile_id, activity_type, subject, body, scheduled_at, completed_at, delivery_status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             RETURNING id`,
            [
              session.organizationId,
              d.partnerId,
              session.userId,
              d.activityType,
              d.subject,
              d.body ?? null,
              d.scheduledAt || null,
              d.completed ? new Date() : null,
              d.completed ? 'completed' : d.scheduledAt ? 'scheduled' : 'recorded',
            ]
          );
          return { ok: true, id: ins.rows[0].id };
        }

        case 'send_invite': {
          const ptRes = await client.query<{
            id: string;
            name: string;
            contact_name: string | null;
            contact_email: string;
            partnership_stage: string;
          }>(
            `SELECT id, name, contact_name, contact_email, partnership_stage FROM public.partners WHERE id = $1 LIMIT 1`,
            [d.partnerId]
          );
          if (ptRes.rows.length === 0) return { error: 'Parceiro não encontrado.', status: 404 } as const;
          const pt = ptRes.rows[0];
          const to = d.recipientEmail || pt.contact_email;
          const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://protege-plus-seven.vercel.app';
          const template = buildPartnershipInviteEmail({
            partnerName: pt.name,
            contactName: pt.contact_name,
            customNote: d.customNote,
            appUrl,
          });

          const mailRes = await sendTransactionalEmail({
            to,
            subject: template.subject,
            text: template.text,
            html: template.html,
          });

          await client.query(
            `INSERT INTO public.partner_prospect_activities
             (organization_id, partner_id, author_profile_id, activity_type, subject, body, recipient_email, delivery_status)
             VALUES ($1,$2,$3,'convite_email',$4,$5,$6,$7)`,
            [
              session.organizationId,
              pt.id,
              session.userId,
              template.subject,
              mailRes.error ? `${template.text}\n\n[Status envio: ${mailRes.error}]` : template.text,
              to,
              mailRes.status,
            ]
          );

          await client.query(
            `INSERT INTO public.notification_queue
             (organization_id, dedup_key, recipient_address, channel, event_type, subject, body, status, attempts, provider_message_id, last_error, sent_at)
             VALUES ($1,$2,$3,'email','partnership_invite',$4,$5,$6,1,$7,$8,$9)
             ON CONFLICT (dedup_key) DO NOTHING`,
            [
              session.organizationId,
              `partner-invite:${pt.id}:${Date.now()}`,
              to,
              template.subject,
              template.text,
              mailRes.status === 'sent' ? 'delivered' : mailRes.status,
              mailRes.messageId,
              mailRes.error,
              mailRes.status === 'sent' ? new Date() : null,
            ]
          );

          if (pt.partnership_stage === 'prospectado') {
            await client.query(
              `UPDATE public.partners SET partnership_stage = 'primeiro_contato' WHERE id = $1`,
              [pt.id]
            );
          }

          await recordAuditLog(client, {
            actorProfileId: session.userId,
            actorRole: session.role,
            organizationId: session.organizationId,
            partnerId: pt.id,
            action: 'partnership.invite_dispatched',
            entityType: 'partner',
            entityId: pt.id,
            newState: { to, status: mailRes.status, provider: mailRes.provider },
            ipAddress: meta.ipAddress,
          });

          return {
            ok: true,
            deliveryStatus: mailRes.status,
            provider: mailRes.provider,
            note:
              mailRes.status === 'sent'
                ? `Convite comercial enviado com sucesso para ${to} via ${mailRes.provider}.`
                : mailRes.error || 'Convite registrado na fila aguardando credenciais do provedor de e-mail.',
          };
        }
      }
    });

    if ('error' in outcome) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }
    return NextResponse.json(outcome);
  } catch (err) {
    console.error('[api/admin/partnerships POST]', err);
    return NextResponse.json({ error: 'Erro na Central de Parcerias.' }, { status: 500 });
  }
}
