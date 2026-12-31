export interface WhatsAppSendResult {
  status: 'sent' | 'awaiting_provider' | 'failed';
  messageId: string | null;
  error: string | null;
}

/**
 * Integração oficial com WhatsApp Business Platform (Meta Cloud API v21.0).
 * Requer WHATSAPP_ACCESS_TOKEN e WHATSAPP_PHONE_NUMBER_ID aprovados na conta Meta.
 */
export async function sendWhatsAppMessage(params: {
  toPhone: string;
  body: string;
}): Promise<WhatsAppSendResult> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!token || !phoneNumberId) {
    return {
      status: 'awaiting_provider',
      messageId: null,
      error:
        'Conta WhatsApp Business Platform aguardando credenciais oficiais (WHATSAPP_ACCESS_TOKEN e WHATSAPP_PHONE_NUMBER_ID) e aprovação na Meta.',
    };
  }

  const digits = params.toPhone.replace(/\D/g, '');
  const e164 = digits.startsWith('55') ? digits : `55${digits}`;

  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: e164,
        type: 'text',
        text: { preview_url: false, body: params.body.slice(0, 4096) },
      }),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        status: 'failed',
        messageId: null,
        error: `Meta Cloud API HTTP ${res.status}: ${JSON.stringify(json.error || json).slice(0, 250)}`,
      };
    }
    const msgs = Array.isArray(json.messages) ? (json.messages as Array<{ id?: string }>) : [];
    return {
      status: 'sent',
      messageId: msgs[0]?.id ?? null,
      error: null,
    };
  } catch (err) {
    return {
      status: 'failed',
      messageId: null,
      error: err instanceof Error ? err.message : 'Erro de rede na WhatsApp Cloud API',
    };
  }
}
