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
import { encryptCredentials, hashToken } from '@/lib/crypto';
import { runRealIntegrationHealthCheck } from '@/lib/integrations/engine';

const saveIntegrationSchema = z.object({
  integrationId: z.string().uuid().optional(),
  partnerId: z.string().uuid().nullable().optional(),
  name: z.string().min(3, 'Informe o nome da integração'),
  providerSlug: z.string().min(2).regex(/^[a-z0-9-_]+$/i, 'Slug deve conter apenas letras, números, hífen ou underscore'),
  providerType: z.enum([
    'insurer_api',
    'broker_partner',
    'multicalculo',
    'consortium_admin_api',
    'authorized_distributor',
    'commercial_api',
    'open_insurance',
    'whatsapp_business',
    'email_provider',
  ]).default('insurer_api'),
  environment: z.enum(['homologacao', 'producao']).default('homologacao'),
  modality: z.enum(['api_automated', 'partner_redirect', 'whatsapp_business', 'webhook_inbound', 'manual_assisted']),
  endpointUrl: z.string().optional().nullable(),
  endpointsConfig: z.record(z.string(), z.string()).default({}),
  productMapping: z.record(z.string(), z.string()).default({}),
  fieldMapping: z.record(z.string(), z.string()).default({}),
  validationRules: z.record(z.string(), z.unknown()).default({}),
  authType: z.enum(['none', 'api_key', 'bearer', 'oauth2', 'hmac_webhook']),
  credentialsSecret: z.string().optional().nullable(),
  credentialsExtra: z.record(z.string(), z.string()).optional(),
  webhookSecret: z.string().optional().nullable(),
  timeoutMs: z.coerce.number().min(1000).max(60000).default(10000),
  retryMax: z.coerce.number().min(0).max(5).default(2),
  rateLimitPerMin: z.coerce.number().min(1).max(6000).default(60),
  credentialsExpiresAt: z.string().optional().nullable(),
  technicalOwner: z.string().max(120).optional().nullable(),
  documentationUrl: z.string().optional().nullable(),
  technicalNotes: z.string().optional().nullable(),
  isActive: z.boolean().default(false),
});

const testIntegrationSchema = z.object({
  integrationId: z.string().uuid(),
});

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'integrations.read')) {
    return NextResponse.json({ error: 'Sem permissão para acessar a Central de Integrações.' }, { status: 403 });
  }

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const integrationsRes = await client.query(
        `SELECT
          i.id, i.organization_id, i.partner_id, pt.name AS partner_name,
          i.name, i.provider_slug, i.provider_type, i.environment, i.modality,
          i.endpoint_url, i.endpoints_config, i.product_mapping, i.field_mapping, i.validation_rules,
          i.auth_type, (i.encrypted_credentials IS NOT NULL) AS has_credentials,
          i.webhook_path, i.documentation_url, i.technical_notes, i.availability_status,
          i.timeout_ms, i.retry_max, i.rate_limit_per_min, i.credentials_expires_at,
          (i.credentials_expires_at IS NOT NULL AND i.credentials_expires_at < NOW()) AS credentials_expired,
          i.technical_owner, i.last_health_check_at, i.last_sync_at, i.last_error_message,
          i.is_active, i.is_demo, i.created_at, i.updated_at,
          COALESCE(stats.total_requests, 0)::int AS total_requests,
          COALESCE(stats.success_count, 0)::int AS success_count,
          COALESCE(stats.error_count, 0)::int AS error_count,
          COALESCE(stats.avg_latency_ms, 0)::int AS avg_latency_ms,
          stats.last_query_at,
          COALESCE(qstats.quotes_count, 0)::int AS quotes_count
        FROM public.integrations i
        LEFT JOIN public.partners pt ON pt.id = i.partner_id
        LEFT JOIN LATERAL (
          SELECT
            COUNT(*) AS total_requests,
            COUNT(*) FILTER (WHERE success = TRUE) AS success_count,
            COUNT(*) FILTER (WHERE success = FALSE) AS error_count,
            ROUND(AVG(latency_ms))::int AS avg_latency_ms,
            MAX(created_at) AS last_query_at
          FROM public.integration_logs il
          WHERE il.integration_id = i.id
        ) stats ON TRUE
        LEFT JOIN LATERAL (
          SELECT COUNT(*) AS quotes_count
          FROM public.quote_responses qr
          WHERE qr.integration_id = i.id
        ) qstats ON TRUE
        ORDER BY i.is_active DESC, i.created_at DESC`
      );

      const errorsByEndpointRes = await client.query(
        `SELECT il.endpoint, i.name AS integration_name, COUNT(*)::int AS error_count,
                MAX(il.error_message) AS last_error, MAX(il.created_at) AS last_error_at
         FROM public.integration_logs il
         JOIN public.integrations i ON i.id = il.integration_id
         WHERE il.success = FALSE
         GROUP BY il.endpoint, i.name
         ORDER BY error_count DESC, last_error_at DESC
         LIMIT 20`
      );

      const recentLogsRes = await client.query(
        `SELECT il.*, i.name AS integration_name, i.provider_slug
         FROM public.integration_logs il
         JOIN public.integrations i ON i.id = il.integration_id
         ORDER BY il.created_at DESC
         LIMIT 60`
      );

      const rows = integrationsRes.rows;
      const summary = {
        total: rows.length,
        active: rows.filter((r) => r.is_active && r.availability_status === 'healthy').length,
        inHomologation: rows.filter((r) => r.environment === 'homologacao' || r.availability_status === 'in_homologation').length,
        pendingOrAwaiting: rows.filter((r) => ['awaiting_credentials', 'configured_untested', 'manual_only'].includes(r.availability_status)).length,
        failing: rows.filter((r) => ['unavailable', 'degraded'].includes(r.availability_status)).length,
        expiredCredentials: rows.filter((r) => r.credentials_expired || r.availability_status === 'credentials_expired').length,
      };

      return {
        summary,
        integrations: rows.map((r) => ({
          ...r,
          success_rate_pct: r.total_requests > 0 ? Number(((r.success_count / r.total_requests) * 100).toFixed(1)) : null,
        })),
        errorsByEndpoint: errorsByEndpointRes.rows,
        recentLogs: recentLogsRes.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/admin/integrations GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar Central de Integrações.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'integrations.write')) {
    return NextResponse.json({ error: 'Sem permissão para gerenciar integrações.' }, { status: 403 });
  }

  try {
    const parsed = saveIntegrationSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Parâmetros de integração inválidos.', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const meta = extractRequestMeta(request);

    let encrypted: string | null = null;
    if (d.credentialsSecret || (d.credentialsExtra && Object.keys(d.credentialsExtra).length > 0)) {
      const secretPayload: Record<string, unknown> = {
        ...(d.credentialsExtra || {}),
        ...(d.credentialsSecret ? { token: d.credentialsSecret, apiKey: d.credentialsSecret } : {}),
        updatedAt: new Date().toISOString(),
      };
      encrypted = encryptCredentials(secretPayload);
    }
    const webhookHash = d.webhookSecret ? hashToken(d.webhookSecret) : null;
    const webhookPath =
      d.modality === 'whatsapp_business' ? '/api/webhooks/whatsapp' : `/api/webhooks/partners/${d.providerSlug}`;

    const initialAvailability =
      d.modality === 'manual_assisted'
        ? 'manual_only'
        : !d.endpointUrl || (d.authType !== 'none' && !encrypted && !d.integrationId)
          ? 'awaiting_credentials'
          : d.environment === 'homologacao'
            ? 'in_homologation'
            : 'configured_untested';

    const saved = await withRlsContext(toRlsContext(session), async (client) => {
      if (d.integrationId) {
        await client.query(
          `UPDATE public.integrations
           SET partner_id = $2, name = $3, provider_type = $4, environment = $5, modality = $6,
               endpoint_url = $7, endpoints_config = $8, product_mapping = $9, field_mapping = $10,
               validation_rules = $11, auth_type = $12,
               encrypted_credentials = COALESCE($13, encrypted_credentials),
               webhook_secret_hash = COALESCE($14, webhook_secret_hash),
               timeout_ms = $15, retry_max = $16, rate_limit_per_min = $17,
               credentials_expires_at = $18, technical_owner = $19, documentation_url = $20,
               technical_notes = $21, is_active = $22, availability_status = $23
           WHERE id = $1`,
          [
            d.integrationId,
            d.partnerId ?? null,
            d.name,
            d.providerType,
            d.environment,
            d.modality,
            d.endpointUrl ?? null,
            JSON.stringify(d.endpointsConfig),
            JSON.stringify(d.productMapping),
            JSON.stringify(d.fieldMapping),
            JSON.stringify(d.validationRules),
            d.authType,
            encrypted,
            webhookHash,
            d.timeoutMs,
            d.retryMax,
            d.rateLimitPerMin,
            d.credentialsExpiresAt || null,
            d.technicalOwner ?? null,
            d.documentationUrl ?? null,
            d.technicalNotes ?? null,
            d.isActive,
            initialAvailability,
          ]
        );
        await recordAuditLog(client, {
          actorProfileId: session.userId,
          actorRole: session.role,
          organizationId: session.organizationId,
          partnerId: d.partnerId ?? null,
          action: 'integration.updated',
          entityType: 'integration',
          entityId: d.integrationId,
          newState: { providerSlug: d.providerSlug, providerType: d.providerType, environment: d.environment, isActive: d.isActive },
          ipAddress: meta.ipAddress,
        });
        return { id: d.integrationId };
      }

      const ins = await client.query<{ id: string }>(
        `INSERT INTO public.integrations
         (organization_id, partner_id, name, provider_slug, provider_type, environment, modality, endpoint_url, endpoints_config, product_mapping, field_mapping, validation_rules, auth_type, encrypted_credentials, webhook_path, webhook_secret_hash, documentation_url, technical_notes, availability_status, timeout_ms, retry_max, rate_limit_per_min, credentials_expires_at, technical_owner, is_active, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,FALSE)
         RETURNING id`,
        [
          session.organizationId,
          d.partnerId ?? null,
          d.name,
          d.providerSlug,
          d.providerType,
          d.environment,
          d.modality,
          d.endpointUrl ?? null,
          JSON.stringify(d.endpointsConfig),
          JSON.stringify(d.productMapping),
          JSON.stringify(d.fieldMapping),
          JSON.stringify(d.validationRules),
          d.authType,
          encrypted,
          webhookPath,
          webhookHash,
          d.documentationUrl ?? null,
          d.technicalNotes ?? null,
          initialAvailability,
          d.timeoutMs,
          d.retryMax,
          d.rateLimitPerMin,
          d.credentialsExpiresAt || null,
          d.technicalOwner ?? null,
          d.isActive,
        ]
      );
      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        partnerId: d.partnerId ?? null,
        action: 'integration.created',
        entityType: 'integration',
        entityId: ins.rows[0].id,
        newState: { providerSlug: d.providerSlug, providerType: d.providerType, environment: d.environment, hasCredentials: Boolean(encrypted) },
        ipAddress: meta.ipAddress,
      });
      return { id: ins.rows[0].id };
    });

    return NextResponse.json({ ok: true, id: saved.id }, { status: d.integrationId ? 200 : 201 });
  } catch (err) {
    console.error('[api/admin/integrations POST]', err);
    return NextResponse.json({ error: 'Erro ao salvar configuração da integração.' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'integrations.write')) {
    return NextResponse.json({ error: 'Sem permissão para testar integrações.' }, { status: 403 });
  }

  try {
    const parsed = testIntegrationSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'integrationId inválido.' }, { status: 400 });
    }
    const meta = extractRequestMeta(request);
    const result = await withRlsContext(toRlsContext(session), async (client) => {
      const check = await runRealIntegrationHealthCheck(client, parsed.data.integrationId);
      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        action: 'integration.health_tested',
        entityType: 'integration',
        entityId: parsed.data.integrationId,
        newState: {
          ok: check.ok,
          httpStatus: check.httpStatus,
          latencyMs: check.latencyMs,
          availabilityStatus: check.availabilityStatus,
        },
        ipAddress: meta.ipAddress,
      });
      return check;
    });

    return NextResponse.json(result);
  } catch (err) {
    console.error('[api/admin/integrations PUT]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Erro ao executar teste de conectividade.' },
      { status: 500 }
    );
  }
}
