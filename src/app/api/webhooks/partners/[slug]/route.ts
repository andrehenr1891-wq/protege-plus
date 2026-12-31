import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { databaseUnavailablePayload, isDatabaseConfigured, withSystemContext } from '@/lib/db';
import { verifyHmacSignature } from '@/lib/crypto';
import { recordAuditLog } from '@/lib/auth';

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const { slug } = await context.params;
  const rawBody = await request.text();
  const signature = request.headers.get('x-protege-signature') || request.headers.get('x-hub-signature-256');

  try {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(rawBody || '{}');
    } catch {
      return NextResponse.json({ error: 'JSON inválido no webhook.' }, { status: 400 });
    }

    const outcome = await withSystemContext(async (client) => {
      const { rows } = await client.query<{
        id: string;
        partner_id: string | null;
        organization_id: string;
        webhook_secret_hash: string | null;
        is_demo: boolean;
      }>(
        `SELECT id, partner_id, organization_id, webhook_secret_hash, is_demo
         FROM public.integrations WHERE provider_slug = $1 LIMIT 1`,
        [slug]
      );
      if (rows.length === 0) {
        return { status: 404, body: { error: 'Integração não localizada.' } };
      }
      const integ = rows[0];

      // Se houver segredo HMAC configurado via env para o slug, validar assinatura estritamente
      const envSecret = process.env[`WEBHOOK_SECRET_${slug.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`];
      if (envSecret && !verifyHmacSignature(rawBody, signature, envSecret)) {
        await client.query(
          `INSERT INTO public.integration_logs (integration_id, partner_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, success, error_message, is_demo)
           VALUES ($1,$2,'inbound_webhook','POST',$3,$4,401,'{"error":"invalid_hmac"}'::jsonb,FALSE,'Assinatura HMAC inválida',$5)`,
          [integ.id, integ.partner_id, `/api/webhooks/partners/${slug}`, JSON.stringify(payload), integ.is_demo]
        );
        return { status: 401, body: { error: 'Assinatura HMAC inválida.' } };
      }

      await client.query(
        `INSERT INTO public.integration_logs (integration_id, partner_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, is_demo)
         VALUES ($1,$2,'inbound_webhook','POST',$3,$4,200,'{"received":true}'::jsonb,12,TRUE,$5)`,
        [integ.id, integ.partner_id, `/api/webhooks/partners/${slug}`, JSON.stringify(payload), integ.is_demo]
      );

      await recordAuditLog(client, {
        actorRole: 'webhook',
        organizationId: integ.organization_id,
        partnerId: integ.partner_id,
        action: 'webhook.partner_event_received',
        entityType: 'integration',
        entityId: integ.id,
        newState: { event: payload.event ?? 'unknown', slug },
      });

      return { status: 200, body: { ok: true, received: true, provider: slug } };
    });

    metric('webhooks.received', 1, { provider: slug, outcome: outcome.status === 200 ? 'success' : 'rejected' });
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (err) {
    console.error('[api/webhooks/partners]', err);
    return NextResponse.json({ error: 'Erro ao processar webhook de parceiro.' }, { status: 500 });
  }
}
