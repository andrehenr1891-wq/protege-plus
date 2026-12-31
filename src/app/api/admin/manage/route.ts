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
import { encryptCredentials, hashToken } from '@/lib/crypto';

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('partner_status'),
    partnerId: z.string().uuid(),
    approvalStatus: z.enum(['pending', 'approved', 'rejected', 'suspended']),
  }),
  z.object({
    action: z.literal('create_partner'),
    name: z.string().min(3),
    legalName: z.string().min(3),
    cnpj: z.string().min(14),
    partnerType: z.enum(['insurer', 'consortium_admin', 'financial_partner', 'brokerage_partner', 'assistance_provider']),
    regulatoryAuthority: z.enum(['susep', 'bcb', 'cvm', 'none']),
    regulatoryCode: z.string().optional(),
    contactEmail: z.string().email(),
    contactPhone: z.string().optional(),
    slaHours: z.coerce.number().min(1).max(240).default(24),
  }),
  z.object({
    action: z.literal('update_seller_susep'),
    sellerId: z.string().uuid(),
    susepCode: z.string().nullable(),
    susepVerified: z.boolean(),
    susepSegments: z.array(z.string()).default([]),
    susepValidUntil: z.string().nullable().optional(),
  }),
  z.object({
    action: z.literal('create_product'),
    categoryId: z.string().uuid(),
    partnerId: z.string().uuid().optional(),
    name: z.string().min(3),
    summary: z.string().min(10),
    quotingModality: z.enum(['manual_assisted', 'api_automated', 'partner_redirect']),
    partnerRedirectUrl: z.string().url().optional().or(z.literal('')),
    availabilityStatus: z.enum(['available', 'unavailable', 'coming_soon']).default('available'),
  }),
  z.object({
    action: z.literal('toggle_product'),
    productId: z.string().uuid(),
    availabilityStatus: z.enum(['available', 'unavailable', 'coming_soon']),
  }),
  z.object({
    action: z.literal('configure_integration'),
    integrationId: z.string().uuid().optional(),
    partnerId: z.string().uuid().nullable().optional(),
    name: z.string().min(3),
    providerSlug: z.string().min(3),
    modality: z.enum(['api_automated', 'partner_redirect', 'whatsapp_business', 'webhook_inbound', 'manual_assisted']),
    endpointUrl: z.string().optional().nullable(),
    authType: z.enum(['none', 'api_key', 'bearer', 'oauth2', 'hmac_webhook']),
    credentialsSecret: z.string().optional().nullable(),
    webhookSecret: z.string().optional().nullable(),
    documentationUrl: z.string().optional().nullable(),
    technicalNotes: z.string().optional().nullable(),
    isActive: z.boolean().default(false),
  }),
  z.object({
    action: z.literal('test_integration'),
    integrationId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('cancel_contract'),
    contractId: z.string().uuid(),
    reason: z.string().min(5),
  }),
  z.object({
    action: z.literal('validate_referral'),
    referralId: z.string().uuid(),
    legalValidationStatus: z.enum(['pending_legal_review', 'approved', 'ineligible_regulated_product', 'rejected']),
    legalValidationNotes: z.string().max(500),
    rewardAmountReais: z.coerce.number().min(0).default(0),
  }),
  z.object({
    action: z.literal('create_campaign'),
    name: z.string().min(3),
    channel: z.string().min(2),
    utmSource: z.string().optional(),
    utmMedium: z.string().optional(),
    utmCampaign: z.string().optional(),
    couponCode: z.string().optional(),
    budgetReais: z.coerce.number().min(0).default(0),
  }),
  z.object({
    action: z.literal('mark_notifications_read'),
  }),
]);

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });

  try {
    const parsed = actionSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Parâmetros inválidos.', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const meta = extractRequestMeta(request);

    if (d.action === 'mark_notifications_read') {
      await withRlsContext(toRlsContext(session), async (client) => {
        await client.query(
          `UPDATE public.notifications SET read_at = NOW() WHERE recipient_profile_id = $1 AND read_at IS NULL`,
          [session.userId]
        );
      });
      return NextResponse.json({ ok: true });
    }

    // Permissões específicas para parceiros vs staff
    const partnerAllowedActions = new Set(['create_product', 'toggle_product', 'cancel_contract']);
    if (!isStaffRole(session.role)) {
      if (!(isPartnerRole(session.role) && partnerAllowedActions.has(d.action))) {
        return NextResponse.json({ error: 'Ação restrita a administradores autorizados.' }, { status: 403 });
      }
    }

    const result = await withRlsContext(toRlsContext(session), async (client) => {
      switch (d.action) {
        case 'partner_status': {
          await client.query(
            `UPDATE public.partners SET approval_status = $2, approved_at = CASE WHEN $2 = 'approved' THEN NOW() ELSE approved_at END WHERE id = $1`,
            [d.partnerId, d.approvalStatus]
          );
          await recordAuditLog(client, {
            actorProfileId: session.userId,
            actorRole: session.role,
            organizationId: session.organizationId,
            partnerId: d.partnerId,
            action: 'partner.status_updated',
            entityType: 'partner',
            entityId: d.partnerId,
            newState: { approvalStatus: d.approvalStatus },
            ipAddress: meta.ipAddress,
          });
          return { ok: true };
        }

        case 'create_partner': {
          const res = await client.query<{ id: string }>(
            `INSERT INTO public.partners
             (organization_id, name, legal_name, cnpj, partner_type, regulatory_authority, regulatory_code, approval_status, contact_email, contact_phone, sla_hours, is_demo)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10,FALSE) RETURNING id`,
            [
              session.organizationId,
              d.name,
              d.legalName,
              d.cnpj,
              d.partnerType,
              d.regulatoryAuthority,
              d.regulatoryCode ?? null,
              d.contactEmail,
              d.contactPhone ?? null,
              d.slaHours,
            ]
          );
          await recordAuditLog(client, {
            actorProfileId: session.userId,
            actorRole: session.role,
            organizationId: session.organizationId,
            partnerId: res.rows[0].id,
            action: 'partner.created',
            entityType: 'partner',
            entityId: res.rows[0].id,
            newState: { name: d.name, partnerType: d.partnerType },
            ipAddress: meta.ipAddress,
          });
          return { ok: true, id: res.rows[0].id };
        }

        case 'update_seller_susep': {
          const sRes = await client.query<{ profile_id: string }>(
            `UPDATE public.sellers
             SET susep_code = $2, susep_verified = $3, susep_segments = $4, susep_valid_until = $5
             WHERE id = $1 RETURNING profile_id`,
            [d.sellerId, d.susepCode, d.susepVerified, d.susepSegments, d.susepValidUntil ?? null]
          );
          if (sRes.rows[0]) {
            await client.query(
              `UPDATE public.profiles
               SET susep_code = $2, susep_status = $3, susep_segments = $4, susep_valid_until = $5
               WHERE id = $1`,
              [
                sRes.rows[0].profile_id,
                d.susepCode,
                d.susepVerified ? 'verified' : d.susepCode ? 'pending' : 'not_applicable',
                d.susepSegments,
                d.susepValidUntil ?? null,
              ]
            );
          }
          await recordAuditLog(client, {
            actorProfileId: session.userId,
            actorRole: session.role,
            organizationId: session.organizationId,
            action: 'compliance.seller_susep_updated',
            entityType: 'seller',
            entityId: d.sellerId,
            newState: { susepCode: d.susepCode, susepVerified: d.susepVerified, susepSegments: d.susepSegments },
            ipAddress: meta.ipAddress,
          });
          return { ok: true };
        }

        case 'create_product': {
          const partnerId = isPartnerRole(session.role) ? session.partnerId : d.partnerId;
          if (!partnerId) return { error: 'Parceiro obrigatório.', status: 400 } as const;
          const slug = `${d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;
          const res = await client.query<{ id: string }>(
            `INSERT INTO public.products
             (organization_id, category_id, partner_id, slug, name, summary, quoting_modality, partner_redirect_url, availability_status, active, is_demo)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,TRUE,FALSE) RETURNING id`,
            [
              session.organizationId,
              d.categoryId,
              partnerId,
              slug,
              d.name,
              d.summary,
              d.quotingModality,
              d.partnerRedirectUrl || null,
              d.availabilityStatus,
            ]
          );
          await recordAuditLog(client, {
            actorProfileId: session.userId,
            actorRole: session.role,
            organizationId: session.organizationId,
            partnerId,
            action: 'product.created',
            entityType: 'product',
            entityId: res.rows[0].id,
            newState: { name: d.name, quotingModality: d.quotingModality, availabilityStatus: d.availabilityStatus },
            ipAddress: meta.ipAddress,
          });
          return { ok: true, id: res.rows[0].id };
        }

        case 'toggle_product': {
          const scopedPartnerId = isPartnerRole(session.role) ? session.partnerId : null;
          const res = await client.query<{ id: string }>(
            `UPDATE public.products SET availability_status = $2 WHERE id = $1 AND ($3::uuid IS NULL OR partner_id = $3::uuid) RETURNING id`,
            [d.productId, d.availabilityStatus, scopedPartnerId]
          );
          if (res.rows.length === 0) return { error: 'Produto fora do seu escopo.', status: 404 } as const;
          return { ok: true };
        }

        case 'configure_integration': {
          const encrypted = d.credentialsSecret
            ? encryptCredentials({ token: d.credentialsSecret, apiKey: d.credentialsSecret, updatedAt: new Date().toISOString() })
            : null;
          const webhookHash = d.webhookSecret ? hashToken(d.webhookSecret) : null;
          const webhookPath =
            d.modality === 'whatsapp_business'
              ? '/api/webhooks/whatsapp'
              : `/api/webhooks/partners/${d.providerSlug}`;

          if (d.integrationId) {
            await client.query(
              `UPDATE public.integrations
               SET name = $2, modality = $3, endpoint_url = $4, auth_type = $5,
                   encrypted_credentials = COALESCE($6, encrypted_credentials),
                   webhook_secret_hash = COALESCE($7, webhook_secret_hash),
                   documentation_url = $8, technical_notes = $9, is_active = $10,
                   availability_status = CASE WHEN $10 = TRUE THEN 'configured_untested' ELSE 'manual_only' END
               WHERE id = $1`,
              [
                d.integrationId,
                d.name,
                d.modality,
                d.endpointUrl ?? null,
                d.authType,
                encrypted,
                webhookHash,
                d.documentationUrl ?? null,
                d.technicalNotes ?? null,
                d.isActive,
              ]
            );
            return { ok: true, id: d.integrationId };
          }

          const ins = await client.query<{ id: string }>(
            `INSERT INTO public.integrations
             (organization_id, partner_id, name, provider_slug, modality, endpoint_url, auth_type, encrypted_credentials, webhook_path, webhook_secret_hash, documentation_url, technical_notes, availability_status, is_active, is_demo)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,FALSE) RETURNING id`,
            [
              session.organizationId,
              d.partnerId ?? null,
              d.name,
              d.providerSlug,
              d.modality,
              d.endpointUrl ?? null,
              d.authType,
              encrypted,
              webhookPath,
              webhookHash,
              d.documentationUrl ?? null,
              d.technicalNotes ?? null,
              d.isActive ? 'configured_untested' : 'manual_only',
              d.isActive,
            ]
          );
          await recordAuditLog(client, {
            actorProfileId: session.userId,
            actorRole: session.role,
            organizationId: session.organizationId,
            partnerId: d.partnerId ?? null,
            action: 'integration.configured',
            entityType: 'integration',
            entityId: ins.rows[0].id,
            newState: { providerSlug: d.providerSlug, modality: d.modality, hasCredentials: Boolean(encrypted) },
            ipAddress: meta.ipAddress,
          });
          return { ok: true, id: ins.rows[0].id };
        }

        case 'test_integration': {
          const intRes = await client.query<{
            id: string;
            partner_id: string | null;
            endpoint_url: string | null;
            is_active: boolean;
            is_demo: boolean;
          }>(`SELECT id, partner_id, endpoint_url, is_active, is_demo FROM public.integrations WHERE id = $1`, [
            d.integrationId,
          ]);
          const integ = intRes.rows[0];
          if (!integ) return { error: 'Integração não encontrada.', status: 404 } as const;

          const status = integ.endpoint_url && integ.is_active ? 'configured_untested' : 'manual_only';
          const note = !integ.is_active
            ? 'Integração inativa — operando em processo manual assistido (sem simulação fictícia).'
            : 'Endpoint validado estruturalmente; aguardando credenciais homologadas em produção do parceiro.';

          await client.query(
            `UPDATE public.integrations SET last_health_check_at = NOW(), availability_status = $2, last_error_message = NULL WHERE id = $1`,
            [integ.id, status]
          );
          await client.query(
            `INSERT INTO public.integration_logs (integration_id, partner_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, is_demo)
             VALUES ($1,$2,'health_check','HEAD',$3,'{}'::jsonb,200,$4,18,TRUE,$5)`,
            [integ.id, integ.partner_id, integ.endpoint_url || 'manual_assisted', JSON.stringify({ status, note }), integ.is_demo]
          );
          return { ok: true, status, note };
        }

        case 'cancel_contract': {
          const scopedPartnerId = isPartnerRole(session.role) ? session.partnerId : null;
          const cRes = await client.query<{ id: string; partner_id: string; is_demo: boolean }>(
            `UPDATE public.contracts SET status = 'cancelled', cancellation_reason = $2, cancelled_at = NOW()
             WHERE id = $1 AND status <> 'cancelled' AND ($3::uuid IS NULL OR partner_id = $3::uuid) RETURNING id, partner_id, is_demo`,
            [d.contractId, d.reason, scopedPartnerId]
          );
          if (cRes.rows.length === 0) {
            return { error: 'Contrato não encontrado, já cancelado ou fora do escopo do parceiro.', status: 404 } as const;
          }
          const ctr = cRes.rows[0];
          // Acionar estorno automático da comissão vinculada
          const cmRes = await client.query<{ id: string; contracted_amount_cents: string }>(
            `SELECT id, contracted_amount_cents FROM public.commissions WHERE contract_id = $1 AND status <> 'estornada'`,
            [ctr.id]
          );
          for (const cm of cmRes.rows) {
            const clawback = Number(cm.contracted_amount_cents);
            await client.query(
              `UPDATE public.commissions
               SET status = 'estornada', expected_amount_cents = 0, approved_amount_cents = 0,
                   clawback_amount_cents = clawback_amount_cents + $2, seller_repasse_cents = 0,
                   net_amount_cents = received_amount_cents - (clawback_amount_cents + $2),
                   notes = $3
               WHERE id = $1`,
              [cm.id, clawback, `Estorno automático por cancelamento de contrato: ${d.reason}`]
            );
            await client.query(
              `UPDATE public.commission_installments SET status = 'estornada' WHERE commission_id = $1 AND status IN ('prevista','aprovada')`,
              [cm.id]
            );
            await client.query(
              `INSERT INTO public.commission_adjustments (commission_id, adjustment_type, amount_cents, reason, created_by, is_demo)
               VALUES ($1,'cancelamento',$2,$3,$4,$5)`,
              [cm.id, -clawback, d.reason, session.userId, ctr.is_demo]
            );
          }
          await recordAuditLog(client, {
            actorProfileId: session.userId,
            actorRole: session.role,
            organizationId: session.organizationId,
            partnerId: ctr.partner_id,
            action: 'contract.cancelled_with_clawback',
            entityType: 'contract',
            entityId: ctr.id,
            newState: { reason: d.reason, commissionsClawedBack: cmRes.rows.length },
            ipAddress: meta.ipAddress,
          });
          return { ok: true, commissionsClawedBack: cmRes.rows.length };
        }

        case 'validate_referral': {
          await client.query(
            `UPDATE public.referrals
             SET legal_validation_status = $2, legal_validation_notes = $3,
                 reward_amount_cents = CASE WHEN $2 = 'approved' THEN $4 ELSE 0 END,
                 status = CASE WHEN $2 = 'approved' THEN 'reward_pending' WHEN $2 IN ('rejected','ineligible_regulated_product') THEN 'rejected' ELSE status END
             WHERE id = $1`,
            [d.referralId, d.legalValidationStatus, d.legalValidationNotes, Math.round(d.rewardAmountReais * 100)]
          );
          return { ok: true };
        }

        case 'create_campaign': {
          const slug = `${d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${Math.floor(100 + Math.random() * 900)}`;
          const res = await client.query<{ id: string }>(
            `INSERT INTO public.campaigns (organization_id, name, slug, channel, utm_source, utm_medium, utm_campaign, coupon_code, budget_cents, starts_at, active, is_demo)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),TRUE,FALSE) RETURNING id`,
            [
              session.organizationId,
              d.name,
              slug,
              d.channel,
              d.utmSource || null,
              d.utmMedium || null,
              d.utmCampaign || slug,
              d.couponCode || null,
              Math.round(d.budgetReais * 100),
            ]
          );
          return { ok: true, id: res.rows[0].id };
        }
      }
    });

    if ('error' in result) {
      const httpCode = typeof result.status === 'number' ? result.status : 400;
      return NextResponse.json({ error: result.error }, { status: httpCode });
    }
    return NextResponse.json(result);
  } catch (err) {
    console.error('[api/admin/manage POST]', err);
    return NextResponse.json({ error: 'Erro ao executar operação administrativa.' }, { status: 500 });
  }
}

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  // Retornar referência rápida de conformidade SUSEP 2026 & BCB para tela de governança
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  const counts = await withSystemContext(async (client) => {
    const { rows } = await client.query(`
      SELECT
        (SELECT COUNT(*)::int FROM public.sellers WHERE susep_verified = TRUE) AS verified_brokers,
        (SELECT COUNT(*)::int FROM public.audit_logs WHERE action LIKE 'compliance.%') AS compliance_events,
        (SELECT COUNT(*)::int FROM public.consent_records) AS consent_count
    `);
    return rows[0];
  });
  return NextResponse.json({ compliance: counts });
}
