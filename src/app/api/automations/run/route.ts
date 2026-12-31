import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext, withSystemContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  hasPermission,
  recordAuditLog,
  toRlsContext,
} from '@/lib/auth';
import { sendTransactionalEmail } from '@/lib/mailer';
import { sendWhatsAppMessage } from '@/lib/whatsapp';

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'notifications.run') && !hasPermission(session, 'dashboard.read')) {
    return NextResponse.json({ error: 'Sem permissão para consultar fila de notificações.' }, { status: 403 });
  }

  const data = await withRlsContext(toRlsContext(session), async (client) => {
    const queueRes = await client.query(
      `SELECT id, dedup_key, channel, event_type, recipient_address, subject, status, attempts, max_attempts,
              next_retry_at, last_error, provider_message_id, sent_at, created_at
       FROM public.notification_queue
       ORDER BY created_at DESC
       LIMIT 80`
    );
    const countsRes = await client.query(
      `SELECT status, COUNT(*)::int AS count FROM public.notification_queue GROUP BY status`
    );
    const counts: Record<string, number> = {};
    for (const r of countsRes.rows) counts[r.status] = r.count;

    return {
      queue: queueRes.rows,
      counts,
      providers: {
        emailConfigured: Boolean(
          process.env.RESEND_API_KEY || process.env.POSTMARK_SERVER_TOKEN || process.env.SMTP_WEBHOOK_URL
        ),
        whatsappConfigured: Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
      },
    };
  });

  return NextResponse.json(data);
}

/**
 * Executa o motor real de automações e processamento da fila de notificações (Seções 3.4 e 3.12):
 * 1. Follow-up automático de cotações solicitadas sem contratação (> 48h) sem duplicar via dedup_key.
 * 2. Alertas de renovação de apólices próximas (≤ 60 dias).
 * 3. Alertas operacionais de integrações indisponíveis ou credenciais expiradas.
 * 4. Processamento da notification_queue com retry controlado e entrega real via e-mail/WhatsApp.
 */
export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }

  const cronHeader = request.headers.get('authorization');
  const isVercelCron = Boolean(process.env.CRON_SECRET && cronHeader === `Bearer ${process.env.CRON_SECRET}`);
  const session = isVercelCron ? null : await getCurrentSession();

  if (!isVercelCron) {
    if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
    if (!hasPermission(session, 'notifications.run')) {
      return NextResponse.json({ error: 'Sem permissão para executar automações.' }, { status: 403 });
    }
  }

  const meta = extractRequestMeta(request);
  const todayKey = new Date().toISOString().slice(0, 10);

  try {
    const summary = await withSystemContext(async (client) => {
      let followUpsQueued = 0;
      let renewalsQueued = 0;
      let integrationAlertsQueued = 0;
      let queueProcessed = 0;
      let queueDelivered = 0;
      let queueAwaitingProvider = 0;
      let queueFailed = 0;

      // 1. Acompanhamento de clientes que solicitaram cotação mas não finalizaram (> 48h)
      const staleQuotes = await client.query<{
        id: string;
        organization_id: string;
        protocol_number: string;
        lead_id: string;
        email: string;
        full_name: string;
        seller_profile_id: string | null;
        customer_profile_id: string | null;
      }>(
        `SELECT qr.id, qr.organization_id, qr.protocol_number, qr.lead_id, l.email, l.full_name,
                s.profile_id AS seller_profile_id, c.profile_id AS customer_profile_id
         FROM public.quote_requests qr
         JOIN public.leads l ON l.id = qr.lead_id
         LEFT JOIN public.sellers s ON s.id = l.assigned_seller_id
         LEFT JOIN public.customers c ON c.id = qr.customer_id
         WHERE qr.status IN ('submitted', 'awaiting_partner', 'proposals_received')
           AND l.stage NOT IN ('venda_efetivada', 'perdido', 'pos_venda')
           AND qr.created_at < NOW() - INTERVAL '48 hours'
         LIMIT 50`
      );

      for (const sq of staleQuotes.rows) {
        const dedup = `followup:${sq.id}:${todayKey}`;
        const ins = await client.query<{ id: string }>(
          `INSERT INTO public.notification_queue
           (organization_id, dedup_key, recipient_profile_id, recipient_address, channel, event_type, subject, body, link_url, status)
           VALUES ($1,$2,$3,$4,'email','abandoned_quote_followup',$5,$6,'/comparador','queued')
           ON CONFLICT (dedup_key) DO NOTHING
           RETURNING id`,
          [
            sq.organization_id,
            dedup,
            sq.customer_profile_id,
            sq.email,
            `Acompanhamento da sua cotação ${sq.protocol_number} — PROTEGE+`,
            `Olá ${sq.full_name}, notamos que sua solicitação ${sq.protocol_number} ainda está aberta. Nossa equipe habilitada pode ajudar a revisar condições, franquias e coberturas sem compromisso.`,
          ]
        );
        if (ins.rows.length > 0) {
          followUpsQueued += 1;
          await client.query(
            `INSERT INTO public.lead_activities (lead_id, activity_type, title, description)
             VALUES ($1,'reminder',$2,$3)`,
            [
              sq.lead_id,
              `Follow-up automático agendado (${sq.protocol_number})`,
              'Cotação sem contratação há mais de 48h — notificação enfileirada automaticamente.',
            ]
          );
          if (sq.seller_profile_id) {
            await client.query(
              `INSERT INTO public.notifications (recipient_profile_id, channel, event_type, title, body, link_url, delivery_status)
               VALUES ($1,'in_app','followup_reminder',$2,$3,'/vendedor','delivered')`,
              [
                sq.seller_profile_id,
                `Retomar cotação ${sq.protocol_number}`,
                `Cliente ${sq.full_name} sem conclusão há mais de 48h.`,
              ]
            );
          }
        }
      }

      // 2. Lembretes de renovação próximos (vencimento em até 60 dias)
      const dueRenewals = await client.query<{
        id: string;
        policy_end_date: string;
        customer_name: string;
        customer_email: string;
        customer_profile_id: string | null;
        organization_id: string;
        policy_number: string | null;
      }>(
        `SELECT rr.id, rr.policy_end_date::text, c.full_name AS customer_name, c.email AS customer_email,
                c.profile_id AS customer_profile_id, c.organization_id, pr.policy_number
         FROM public.renewal_reminders rr
         JOIN public.customers c ON c.id = rr.customer_id
         LEFT JOIN public.policy_records pr ON pr.id = rr.policy_record_id
         WHERE rr.status = 'scheduled' AND rr.remind_at <= CURRENT_DATE + 7
         LIMIT 50`
      );
      for (const ren of dueRenewals.rows) {
        const dedup = `renewal:${ren.id}`;
        const ins = await client.query<{ id: string }>(
          `INSERT INTO public.notification_queue
           (organization_id, dedup_key, recipient_profile_id, recipient_address, channel, event_type, subject, body, link_url, status)
           VALUES ($1,$2,$3,$4,'email','policy_renewal_alert',$5,$6,'/cliente','queued')
           ON CONFLICT (dedup_key) DO NOTHING
           RETURNING id`,
          [
            ren.organization_id,
            dedup,
            ren.customer_profile_id,
            ren.customer_email,
            `Renovação de seguro próxima (${ren.policy_number || 'Apólice'}) — PROTEGE+`,
            `Olá ${ren.customer_name}, sua apólice vence em ${ren.policy_end_date}. Solicite sua comparação de renovação com antecedência para manter sua cobertura contínua.`,
          ]
        );
        if (ins.rows.length > 0) {
          renewalsQueued += 1;
          await client.query(`UPDATE public.renewal_reminders SET status = 'sent' WHERE id = $1`, [ren.id]);
        }
      }

      // 3. Alertas operacionais de integrações indisponíveis ou com credenciais expiradas
      const failingIntegrations = await client.query<{
        id: string;
        organization_id: string;
        name: string;
        availability_status: string;
        last_error_message: string | null;
      }>(
        `SELECT id, organization_id, name, availability_status, last_error_message
         FROM public.integrations
         WHERE availability_status IN ('unavailable', 'degraded', 'credentials_expired')
            OR (credentials_expires_at IS NOT NULL AND credentials_expires_at < NOW())`
      );
      if (failingIntegrations.rows.length > 0) {
        const admins = await client.query<{ id: string; email: string; organization_id: string }>(
          `SELECT p.id, p.email, p.organization_id
           FROM public.profiles p JOIN public.roles r ON r.id = p.role_id
           WHERE r.code IN ('super_admin','admin') AND p.active = TRUE LIMIT 5`
        );
        for (const integ of failingIntegrations.rows) {
          for (const adm of admins.rows) {
            if (adm.organization_id !== integ.organization_id) continue;
            const dedup = `integ-alert:${integ.id}:${adm.id}:${todayKey}`;
            const ins = await client.query<{ id: string }>(
              `INSERT INTO public.notification_queue
               (organization_id, dedup_key, recipient_profile_id, recipient_address, channel, event_type, subject, body, link_url, status)
               VALUES ($1,$2,$3,$4,'in_app','integration_unavailable_alert',$5,$6,'/admin?tab=integracoes','delivered')
               ON CONFLICT (dedup_key) DO NOTHING
               RETURNING id`,
              [
                integ.organization_id,
                dedup,
                adm.id,
                adm.email,
                `Alerta de integração: ${integ.name} (${integ.availability_status})`,
                integ.last_error_message || 'Verifique a Central de Integrações para restabelecer o conector.',
              ]
            );
            if (ins.rows.length > 0) {
              integrationAlertsQueued += 1;
              await client.query(
                `INSERT INTO public.notifications (recipient_profile_id, channel, event_type, title, body, link_url, delivery_status)
                 VALUES ($1,'in_app','integration_alert',$2,$3,'/admin?tab=integracoes','delivered')`,
                [
                  adm.id,
                  `Integração indisponível: ${integ.name}`,
                  integ.last_error_message || `Status atual: ${integ.availability_status}`,
                ]
              );
            }
          }
        }
      }

      // 4. Processar itens pendentes da notification_queue (respeitando max_attempts e next_retry_at)
      const pendingItems = await client.query<{
        id: string;
        channel: 'in_app' | 'email' | 'whatsapp';
        recipient_address: string | null;
        subject: string;
        body: string;
        attempts: number;
        max_attempts: number;
      }>(
        `SELECT id, channel, recipient_address, subject, body, attempts, max_attempts
         FROM public.notification_queue
         WHERE status IN ('queued', 'failed')
           AND attempts < max_attempts
           AND next_retry_at <= NOW()
         ORDER BY created_at ASC
         LIMIT 25`
      );

      for (const item of pendingItems.rows) {
        queueProcessed += 1;
        if (item.channel === 'in_app') {
          await client.query(
            `UPDATE public.notification_queue SET status = 'delivered', attempts = attempts + 1, sent_at = NOW() WHERE id = $1`,
            [item.id]
          );
          queueDelivered += 1;
          continue;
        }

        if (!item.recipient_address) {
          await client.query(
            `UPDATE public.notification_queue SET status = 'failed', attempts = max_attempts, last_error = 'Destinatário sem endereço/telefone cadastrado.' WHERE id = $1`,
            [item.id]
          );
          queueFailed += 1;
          continue;
        }

        if (item.channel === 'email') {
          const res = await sendTransactionalEmail({
            to: item.recipient_address,
            subject: item.subject,
            text: item.body,
          });
          if (res.status === 'sent') {
            await client.query(
              `UPDATE public.notification_queue SET status = 'delivered', attempts = attempts + 1, provider_message_id = $2, sent_at = NOW(), last_error = NULL WHERE id = $1`,
              [item.id, res.messageId]
            );
            queueDelivered += 1;
          } else if (res.status === 'awaiting_provider') {
            await client.query(
              `UPDATE public.notification_queue SET status = 'awaiting_provider', attempts = attempts + 1, last_error = $2 WHERE id = $1`,
              [item.id, res.error]
            );
            queueAwaitingProvider += 1;
          } else {
            await client.query(
              `UPDATE public.notification_queue SET status = 'failed', attempts = attempts + 1, next_retry_at = NOW() + INTERVAL '15 minutes', last_error = $2 WHERE id = $1`,
              [item.id, res.error]
            );
            queueFailed += 1;
          }
        } else if (item.channel === 'whatsapp') {
          const res = await sendWhatsAppMessage({
            toPhone: item.recipient_address,
            body: `${item.subject}\n${item.body}`,
          });
          if (res.status === 'sent') {
            await client.query(
              `UPDATE public.notification_queue SET status = 'delivered', attempts = attempts + 1, provider_message_id = $2, sent_at = NOW(), last_error = NULL WHERE id = $1`,
              [item.id, res.messageId]
            );
            queueDelivered += 1;
          } else if (res.status === 'awaiting_provider') {
            await client.query(
              `UPDATE public.notification_queue SET status = 'awaiting_provider', attempts = attempts + 1, last_error = $2 WHERE id = $1`,
              [item.id, res.error]
            );
            queueAwaitingProvider += 1;
          } else {
            await client.query(
              `UPDATE public.notification_queue SET status = 'failed', attempts = attempts + 1, next_retry_at = NOW() + INTERVAL '15 minutes', last_error = $2 WHERE id = $1`,
              [item.id, res.error]
            );
            queueFailed += 1;
          }
        }
      }

      await recordAuditLog(client, {
        actorProfileId: session?.userId ?? null,
        actorRole: session?.role ?? 'cron_system',
        organizationId: session?.organizationId ?? null,
        action: 'automations.run_completed',
        entityType: 'notification_queue',
        newState: {
          followUpsQueued,
          renewalsQueued,
          integrationAlertsQueued,
          queueProcessed,
          queueDelivered,
          queueAwaitingProvider,
          queueFailed,
        },
        ipAddress: meta.ipAddress,
      });

      return {
        followUpsQueued,
        renewalsQueued,
        integrationAlertsQueued,
        queueProcessed,
        queueDelivered,
        queueAwaitingProvider,
        queueFailed,
      };
    });

    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    console.error('[api/automations/run POST]', err);
    return NextResponse.json({ error: 'Erro ao executar motor de automações e fila.' }, { status: 500 });
  }
}
