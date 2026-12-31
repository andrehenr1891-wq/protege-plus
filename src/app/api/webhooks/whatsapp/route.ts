import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { databaseUnavailablePayload, isDatabaseConfigured, withSystemContext } from '@/lib/db';
import { verifyHmacSignature } from '@/lib/crypto';

/**
 * Verificação de desafio (hub.challenge) exigida pela Meta WhatsApp Business Cloud API.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');
  const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || 'protege_whatsapp_verify_2026';

  if (mode === 'subscribe' && token === expected && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }
  return NextResponse.json({ error: 'Falha na verificação do webhook WhatsApp.' }, { status: 403 });
}

/**
 * Recepção de eventos da WhatsApp Business Cloud API (Fase 2 — preparado para produção).
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get('x-hub-signature-256');
  const appSecret = process.env.WHATSAPP_APP_SECRET;

  if (appSecret && !verifyHmacSignature(rawBody, signature, appSecret)) {
    metric('webhooks.received', 1, { provider: 'whatsapp', outcome: 'unauthorized' });
    return NextResponse.json({ error: 'Assinatura X-Hub-Signature-256 inválida.' }, { status: 401 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }

  try {
    const payload = JSON.parse(rawBody || '{}');
    await withSystemContext(async (client) => {
      const intRes = await client.query<{ id: string }>(
        `SELECT id FROM public.integrations WHERE provider_slug = 'whatsapp-business-cloud' LIMIT 1`
      );
      if (intRes.rows[0]) {
        await client.query(
          `INSERT INTO public.integration_logs (integration_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, is_demo)
           VALUES ($1,'inbound_webhook','POST','/api/webhooks/whatsapp',$2,200,'{"ack":true}'::jsonb,10,TRUE,FALSE)`,
          [intRes.rows[0].id, JSON.stringify(payload)]
        );
      }
    });

    metric('webhooks.received', 1, { provider: 'whatsapp', outcome: 'success' });
    return NextResponse.json({ ok: true, received: true });
  } catch (err) {
    console.error('[api/webhooks/whatsapp POST]', err);
    return NextResponse.json({ error: 'Payload inválido.' }, { status: 400 });
  }
}
