import type { PoolClient } from 'pg';
import { executeMultiProviderQuote, runRealIntegrationHealthCheck } from './engine';

export { executeMultiProviderQuote, runRealIntegrationHealthCheck };

export interface IntegrationDispatchResult {
  executed: boolean;
  mode: 'manual_assisted' | 'api_automated' | 'partner_redirect';
  status: 'received' | 'pending' | 'error' | 'unavailable';
  redirectUrl?: string | null;
  message: string;
  latencyMs?: number;
}

/**
 * Emite notificação respeitando as preferências de comunicação e consentimento LGPD do usuário,
 * enfileirando canais externos (e-mail / WhatsApp) na notification_queue com controle de duplicidade.
 */
export async function sendConsentAwareNotification(
  client: PoolClient,
  params: {
    recipientProfileId: string;
    organizationId?: string | null;
    eventType: string;
    title: string;
    body: string;
    linkUrl?: string | null;
    requestedChannels?: Array<'in_app' | 'email' | 'whatsapp'>;
    dedupKeyBase?: string;
    isDemo?: boolean;
  }
): Promise<void> {
  const { rows } = await client.query<{
    email: string;
    phone: string | null;
    organization_id: string;
    communication_preferences: Record<string, boolean> | null;
  }>(
    `SELECT email, phone, organization_id, communication_preferences FROM public.profiles WHERE id = $1 LIMIT 1`,
    [params.recipientProfileId]
  );
  const profile = rows[0];
  const prefs = profile?.communication_preferences ?? { email: true, whatsapp: false };
  const channels = params.requestedChannels ?? ['in_app'];
  const orgId = params.organizationId ?? profile?.organization_id ?? null;

  for (const ch of channels) {
    let deliveryStatus: 'delivered' | 'queued' | 'skipped_opt_out' = 'delivered';
    if (ch === 'email') {
      deliveryStatus = prefs.email === false ? 'skipped_opt_out' : 'queued';
    } else if (ch === 'whatsapp') {
      deliveryStatus = prefs.whatsapp ? 'queued' : 'skipped_opt_out';
    }

    await client.query(
      `INSERT INTO public.notifications
       (recipient_profile_id, channel, event_type, title, body, link_url, delivery_status, is_demo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        params.recipientProfileId,
        ch,
        params.eventType,
        params.title,
        params.body,
        params.linkUrl ?? null,
        deliveryStatus,
        params.isDemo ?? false,
      ]
    );

    // Enfileirar canais externos na notification_queue com prevenção de duplicidade
    if ((ch === 'email' || ch === 'whatsapp') && deliveryStatus === 'queued') {
      const address = ch === 'email' ? profile?.email : profile?.phone;
      const dedupKey = `${params.dedupKeyBase || `${params.eventType}:${params.recipientProfileId}:${Date.now()}`}:${ch}`;
      await client.query(
        `INSERT INTO public.notification_queue
         (organization_id, dedup_key, recipient_profile_id, recipient_address, channel, event_type, subject, body, link_url, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'queued')
         ON CONFLICT (dedup_key) DO NOTHING`,
        [
          orgId,
          dedupKey,
          params.recipientProfileId,
          address ?? null,
          ch,
          params.eventType,
          params.title,
          params.body,
          params.linkUrl ?? null,
        ]
      );
    }
  }
}
