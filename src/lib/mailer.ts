export interface EmailSendResult {
  status: 'sent' | 'awaiting_provider' | 'failed';
  provider: string;
  messageId: string | null;
  error: string | null;
}

/**
 * Envia e-mail transacional real via provedor conectado (Resend, Postmark ou SMTP HTTP Webhook).
 * REGRA ABSOLUTA: nunca simula envio. Quando não há credencial de provedor configurada,
 * retorna explicitamente `awaiting_provider` para transparência e rastreabilidade na fila.
 */
export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
}): Promise<EmailSendResult> {
  const from = process.env.MAIL_FROM_ADDRESS || 'PROTEGE+ <nao-responder@protegemais.com.br>';

  // 1. Resend API (padrão recomendado em Vercel)
  if (process.env.RESEND_API_KEY) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [params.to],
          subject: params.subject,
          text: params.text,
          html: params.html || `<div style="font-family:sans-serif;line-height:1.6">${params.text.replace(/\n/g, '<br/>')}</div>`,
          ...(params.replyTo ? { reply_to: params.replyTo } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        return {
          status: 'failed',
          provider: 'resend',
          messageId: null,
          error: `Resend HTTP ${res.status}: ${String(json.message || json.error || 'erro desconhecido')}`,
        };
      }
      return {
        status: 'sent',
        provider: 'resend',
        messageId: typeof json.id === 'string' ? json.id : null,
        error: null,
      };
    } catch (err) {
      return {
        status: 'failed',
        provider: 'resend',
        messageId: null,
        error: err instanceof Error ? err.message : 'Erro de rede ao enviar via Resend',
      };
    }
  }

  // 2. Postmark API
  if (process.env.POSTMARK_SERVER_TOKEN) {
    try {
      const res = await fetch('https://api.postmarkapp.com/email', {
        method: 'POST',
        headers: {
          'X-Postmark-Server-Token': process.env.POSTMARK_SERVER_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          From: from,
          To: params.to,
          Subject: params.subject,
          TextBody: params.text,
          HtmlBody: params.html,
          ReplyTo: params.replyTo,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        return {
          status: 'failed',
          provider: 'postmark',
          messageId: null,
          error: `Postmark HTTP ${res.status}: ${String(json.Message || 'erro desconhecido')}`,
        };
      }
      return {
        status: 'sent',
        provider: 'postmark',
        messageId: typeof json.MessageID === 'string' ? json.MessageID : null,
        error: null,
      };
    } catch (err) {
      return {
        status: 'failed',
        provider: 'postmark',
        messageId: null,
        error: err instanceof Error ? err.message : 'Erro de rede ao enviar via Postmark',
      };
    }
  }

  // 3. Gateway SMTP HTTP customizado
  if (process.env.SMTP_WEBHOOK_URL) {
    try {
      const res = await fetch(process.env.SMTP_WEBHOOK_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.SMTP_WEBHOOK_TOKEN ? { Authorization: `Bearer ${process.env.SMTP_WEBHOOK_TOKEN}` } : {}),
        },
        body: JSON.stringify({ from, ...params }),
      });
      if (!res.ok) {
        return {
          status: 'failed',
          provider: 'smtp_webhook',
          messageId: null,
          error: `SMTP Webhook retornou HTTP ${res.status}`,
        };
      }
      return { status: 'sent', provider: 'smtp_webhook', messageId: `smtp-${Date.now()}`, error: null };
    } catch (err) {
      return {
        status: 'failed',
        provider: 'smtp_webhook',
        messageId: null,
        error: err instanceof Error ? err.message : 'Erro de rede no SMTP Webhook',
      };
    }
  }

  return {
    status: 'awaiting_provider',
    provider: 'unconfigured',
    messageId: null,
    error:
      'Provedor de e-mail transacional ainda não configurado neste ambiente (configure RESEND_API_KEY, POSTMARK_SERVER_TOKEN ou SMTP_WEBHOOK_URL nas variáveis da Vercel). Mensagem registrada na fila para reenvio assim que as credenciais forem ativadas.',
  };
}

export function buildPartnershipInviteEmail(params: {
  partnerName: string;
  contactName?: string | null;
  customNote?: string | null;
  appUrl: string;
}): { subject: string; text: string; html: string } {
  const greeting = params.contactName ? `Olá, ${params.contactName}` : `Equipe comercial ${params.partnerName}`;
  const subject = `Convite de Parceria Comercial e Integração — PROTEGE+ × ${params.partnerName}`;
  const text = [
    `${greeting},`,
    '',
    `Apresentamos a PROTEGE+, plataforma brasileira de cotação, comparação transparente e distribuição comercial de seguros, consórcios e soluções financeiras.`,
    '',
    'Nossa arquitetura oferece:',
    '- Portal exclusivo e isolado por parceiro (PostgreSQL Row-Level Security);',
    '- Integração via API oficial, plataforma de multicálculo, redirecionamento autorizado ou fluxo assistido com corretores habilitados SUSEP (Resolução CNSP nº 493/2026);',
    '- Trilha completa de auditoria, consentimento LGPD, confirmação verificável de emissão e controle transparente de comissões.',
    params.customNote ? `\nObservação comercial: ${params.customNote}` : '',
    '',
    `Conheça a apresentação institucional e formalize os dados de homologação em: ${params.appUrl}/seja-parceiro`,
    '',
    'Atenciosamente,',
    'Central de Parcerias — PROTEGE+',
  ]
    .filter((line) => line !== undefined)
    .join('\n');

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;color:#0B1F3A;max-width:600px;margin:0 auto;padding:24px;border:1px solid #E2E8F0;border-radius:16px">
      <p style="font-size:12px;font-weight:700;color:#0D9488;text-transform:uppercase;letter-spacing:0.06em">Central de Parcerias PROTEGE+</p>
      <h2 style="margin:8px 0 16px">${subject}</h2>
      <p>${greeting},</p>
      <p>Apresentamos a <strong>PROTEGE+</strong>, plataforma brasileira de cotação, comparação transparente e distribuição comercial de seguros, consórcios e soluções financeiras com conformidade LGPD, SUSEP 2026 e Banco Central.</p>
      <ul style="line-height:1.7">
        <li>Portal exclusivo e isolado por parceiro com PostgreSQL RLS;</li>
        <li>Suporte a API oficial, multicálculo, redirecionamento autorizado ou atendimento assistido;</li>
        <li>Gestão transparente de propostas, emissão verificável e comissões.</li>
      </ul>
      ${params.customNote ? `<p style="background:#F8FAFC;padding:12px;border-radius:8px;border:1px solid #E2E8F0"><strong>Nota comercial:</strong> ${params.customNote}</p>` : ''}
      <p style="margin-top:20px"><a href="${params.appUrl}/seja-parceiro" style="display:inline-block;background:#155EEF;color:#FFFFFF;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700">Acessar Portal de Parceria PROTEGE+</a></p>
    </div>
  `;

  return { subject, text, html };
}
