import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withSystemContext } from '@/lib/db';
import { verifyHmacSignature } from '@/lib/crypto';
import { recordFinancialAuditLog } from '@/lib/revenue/audit';

/**
 * Receptor oficial de webhooks de cobrança SaaS (Stripe / Mercado Pago — Seção 10).
 * Valida assinatura HMAC-SHA256 quando o segredo do provedor está configurado,
 * garante idempotência absoluta por external_event_id e atualiza assinaturas/pagamentos.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ provider: string }> }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }

  const { provider } = await context.params;
  if (!['stripe', 'mercado_pago'].includes(provider)) {
    return NextResponse.json({ error: 'Provedor de cobrança não suportado.' }, { status: 400 });
  }

  const rawBody = await request.text();
  const secret =
    provider === 'stripe'
      ? process.env.STRIPE_WEBHOOK_SECRET || process.env.SESSION_SECRET || ''
      : process.env.MERCADO_PAGO_WEBHOOK_SECRET || process.env.SESSION_SECRET || '';

  const providedSig =
    request.headers.get('x-billing-signature') ||
    request.headers.get('stripe-signature') ||
    request.headers.get('x-signature') ||
    '';

  if (!providedSig || !secret || !verifyHmacSignature(rawBody, providedSig, secret)) {
    return NextResponse.json({ error: 'Assinatura HMAC-SHA256 do webhook de cobrança inválida.' }, { status: 401 });
  }

  let payload: {
    id?: string;
    type?: string;
    subscriptionId?: string;
    externalPaymentId?: string;
    amountCents?: number;
    failureReason?: string;
  };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'JSON inválido.' }, { status: 400 });
  }

  const externalEventId = payload.id || `${provider}-${Date.now()}`;
  const eventType = payload.type || 'unknown';

  try {
    const outcome = await withSystemContext(async (client) => {
      // Idempotência por external_event_id
      const exists = await client.query<{ id: string }>(
        `SELECT id FROM public.billing_events WHERE external_event_id = $1 LIMIT 1`,
        [externalEventId]
      );
      if (exists.rows.length > 0) {
        return { ok: true, idempotentReplay: true, eventId: exists.rows[0].id };
      }

      let sub: { id: string; organization_id: string; billing_cycle: string; effective_amount_cents: string } | null = null;
      if (payload.subscriptionId && /^[0-9a-f-]{36}$/i.test(payload.subscriptionId)) {
        const sRes = await client.query<{ id: string; organization_id: string; billing_cycle: string; effective_amount_cents: string }>(
          `SELECT id, organization_id, billing_cycle, effective_amount_cents FROM public.subscriptions WHERE id = $1 LIMIT 1`,
          [payload.subscriptionId]
        );
        sub = sRes.rows[0] ?? null;
      }

      let notes = `Evento ${eventType} recebido via ${provider}`;

      if (sub) {
        if (eventType === 'invoice.paid' || eventType === 'payment.approved') {
          const periodDays = sub.billing_cycle === 'annual' ? 365 : 30;
          await client.query(
            `UPDATE public.subscriptions
             SET status = 'active',
                 current_period_start = NOW(),
                 current_period_end = NOW() + ($2 || ' days')::interval
             WHERE id = $1`,
            [sub.id, periodDays]
          );
          await client.query(
            `INSERT INTO public.subscription_payments
             (organization_id, subscription_id, amount_cents, billing_cycle, status, gateway_provider, external_payment_id, attempt_count, paid_at)
             VALUES ($1,$2,$3,$4,'paid',$5,$6,1,NOW())`,
            [
              sub.organization_id,
              sub.id,
              payload.amountCents ?? Number(sub.effective_amount_cents),
              sub.billing_cycle,
              provider,
              payload.externalPaymentId || externalEventId,
            ]
          );
          notes = 'Pagamento confirmado via webhook e assinatura renovada como ativa.';
        } else if (eventType === 'invoice.payment_failed' || eventType === 'payment.rejected') {
          await client.query(`UPDATE public.subscriptions SET status = 'past_due' WHERE id = $1`, [sub.id]);
          await client.query(
            `INSERT INTO public.subscription_payments
             (organization_id, subscription_id, amount_cents, billing_cycle, status, gateway_provider, external_payment_id, attempt_count, next_retry_at, failure_reason)
             VALUES ($1,$2,$3,$4,'failed',$5,$6,1,NOW() + INTERVAL '3 days',$7)`,
            [
              sub.organization_id,
              sub.id,
              payload.amountCents ?? Number(sub.effective_amount_cents),
              sub.billing_cycle,
              provider,
              payload.externalPaymentId || externalEventId,
              payload.failureReason || 'Falha de cobrança reportada pelo gateway',
            ]
          );
          notes = 'Falha de cobrança registrada; assinatura movida para inadimplente (past_due) com nova tentativa agendada.';
        } else if (eventType === 'customer.subscription.deleted' || eventType === 'subscription.cancelled') {
          await client.query(
            `UPDATE public.subscriptions SET status = 'cancelled', cancelled_at = NOW(), cancellation_reason = $2 WHERE id = $1`,
            [sub.id, payload.failureReason || `Cancelada via webhook ${provider}`]
          );
          notes = 'Assinatura cancelada conforme evento do gateway.';
        }

        await recordFinancialAuditLog(client, {
          organizationId: sub.organization_id,
          actorProfileId: null,
          actorRole: 'system',
          action: `billing_webhook.${eventType}`,
          entityType: 'subscription',
          entityId: sub.id,
          newState: { provider, externalEventId, eventType, notes },
          reason: notes,
        });
      }

      const evIns = await client.query<{ id: string }>(
        `INSERT INTO public.billing_events
         (organization_id, subscription_id, gateway_provider, external_event_id, event_type, signature_valid, processed, processing_notes, payload, processed_at)
         VALUES ($1,$2,$3,$4,$5,TRUE,TRUE,$6,$7::jsonb,NOW())
         RETURNING id`,
        [sub?.organization_id ?? null, sub?.id ?? null, provider, externalEventId, eventType, notes, JSON.stringify(payload)]
      );

      return { ok: true, idempotentReplay: false, eventId: evIns.rows[0].id, notes };
    });

    return NextResponse.json(outcome, { status: 200 });
  } catch (err) {
    console.error('[api/webhooks/billing POST]', err);
    return NextResponse.json({ error: 'Erro ao processar webhook de cobrança.' }, { status: 500 });
  }
}
