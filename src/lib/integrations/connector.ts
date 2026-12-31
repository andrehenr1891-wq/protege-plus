import type { PoolClient } from 'pg';
import { decryptCredentials } from '../crypto';

export interface IntegrationDispatchResult {
  executed: boolean;
  mode: 'manual_assisted' | 'api_automated' | 'partner_redirect';
  status: 'received' | 'pending' | 'error' | 'unavailable';
  redirectUrl?: string | null;
  message: string;
  latencyMs?: number;
}

function sanitizePayload(obj: Record<string, unknown>): Record<string, unknown> {
  const clone: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/secret|token|password|key|authorization|cpf|cnpj/i.test(k)) {
      clone[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      clone[k] = sanitizePayload(v as Record<string, unknown>);
    } else {
      clone[k] = v;
    }
  }
  return clone;
}

/**
 * Executa roteamento modular de cotação respeitando as 3 modalidades reais:
 * - manual_assisted: encaminha ao CRM/mesa de cotação sem simular API.
 * - partner_redirect: registra evento autorizado e devolve URL oficial do parceiro.
 * - api_automated: chama endpoint configurado com credenciais descriptografadas apenas em servidor;
 *   se a integração não estiver ativa ou homologada, recua explicitamente para processo manual assistido.
 */
export async function dispatchPartnerQuote(
  client: PoolClient,
  params: {
    quoteRequestId: string;
    protocolNumber: string;
    partnerId: string | null;
    productId: string | null;
    requestedModality: 'manual_assisted' | 'api_automated' | 'partner_redirect';
    redirectUrl: string | null;
    payload: Record<string, unknown>;
    isDemo: boolean;
  }
): Promise<IntegrationDispatchResult> {
  if (!params.partnerId || params.requestedModality === 'manual_assisted') {
    return {
      executed: false,
      mode: 'manual_assisted',
      status: 'pending',
      message:
        'Solicitação registrada para cotação manual assistida pela equipe comercial e corretor/consultor habilitado.',
    };
  }

  // Buscar integração configurada para o parceiro
  const { rows: integrations } = await client.query<{
    id: string;
    name: string;
    modality: string;
    endpoint_url: string | null;
    auth_type: string;
    encrypted_credentials: string | null;
    availability_status: string;
    timeout_ms: number;
    is_active: boolean;
  }>(
    `SELECT id, name, modality, endpoint_url, auth_type, encrypted_credentials, availability_status, timeout_ms, is_active
     FROM public.integrations
     WHERE partner_id = $1 AND modality = $2
     ORDER BY is_active DESC, created_at DESC
     LIMIT 1`,
    [params.partnerId, params.requestedModality]
  );

  const integration = integrations[0];

  if (params.requestedModality === 'partner_redirect') {
    const targetUrl = params.redirectUrl || integration?.endpoint_url || null;
    if (!targetUrl) {
      return {
        executed: false,
        mode: 'manual_assisted',
        status: 'pending',
        message: 'Link de contratação do parceiro indisponível; solicitação direcionada para atendimento manual assistido.',
      };
    }

    const trackedUrl = `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}protocolo=${encodeURIComponent(params.protocolNumber)}&origem=protegemais`;
    if (integration) {
      await client.query(
        `INSERT INTO public.integration_logs
         (integration_id, partner_id, quote_request_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, is_demo)
         VALUES ($1,$2,$3,'redirect','GET',$4,$5,200,$6,15,TRUE,$7)`,
        [
          integration.id,
          params.partnerId,
          params.quoteRequestId,
          targetUrl,
          JSON.stringify(sanitizePayload({ protocol: params.protocolNumber, ...params.payload })),
          JSON.stringify({ redirect_generated: true }),
          params.isDemo,
        ]
      );
    }

    await client.query(
      `INSERT INTO public.quote_responses
       (quote_request_id, partner_id, integration_id, response_mode, status, latency_ms, external_reference, payload_summary, is_demo)
       VALUES ($1,$2,$3,'partner_redirect','pending',15,$4,$5,$6)`,
      [
        params.quoteRequestId,
        params.partnerId,
        integration?.id ?? null,
        params.protocolNumber,
        JSON.stringify({ redirect_url: trackedUrl }),
        params.isDemo,
      ]
    );

    return {
      executed: true,
      mode: 'partner_redirect',
      status: 'pending',
      redirectUrl: trackedUrl,
      message: 'Redirecionamento autorizado preparado para o ambiente oficial do parceiro.',
    };
  }

  // Modalidade api_automated — nunca simular API inexistente!
  if (!integration || !integration.is_active || !integration.endpoint_url) {
    return {
      executed: false,
      mode: 'manual_assisted',
      status: 'pending',
      message:
        'Integração por API ainda não está homologada/ativa para este parceiro. Solicitação encaminhada automaticamente para cotação manual assistida (sem simulação fictícia).',
    };
  }

  const startedAt = Date.now();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Protege-Protocol': params.protocolNumber,
  };

  try {
    if (integration.encrypted_credentials) {
      const creds = decryptCredentials(integration.encrypted_credentials);
      if (integration.auth_type === 'bearer' && typeof creds.token === 'string') {
        headers.Authorization = `Bearer ${creds.token}`;
      } else if (integration.auth_type === 'api_key' && typeof creds.apiKey === 'string') {
        const headerName = typeof creds.headerName === 'string' ? creds.headerName : 'X-API-Key';
        headers[headerName] = creds.apiKey;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), integration.timeout_ms || 10000);
    const res = await fetch(integration.endpoint_url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        protocol: params.protocolNumber,
        product_id: params.productId,
        data: params.payload,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const latencyMs = Date.now() - startedAt;
    const rawText = await res.text();
    let parsedBody: Record<string, unknown> = {};
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      parsedBody = { raw: rawText.slice(0, 500) };
    }

    await client.query(
      `INSERT INTO public.integration_logs
       (integration_id, partner_id, quote_request_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, error_message, is_demo)
       VALUES ($1,$2,$3,'outbound','POST',$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        integration.id,
        params.partnerId,
        params.quoteRequestId,
        integration.endpoint_url,
        JSON.stringify(sanitizePayload(params.payload)),
        res.status,
        JSON.stringify(sanitizePayload(parsedBody)),
        latencyMs,
        res.ok,
        res.ok ? null : `HTTP ${res.status}`,
        params.isDemo,
      ]
    );

    await client.query(
      `INSERT INTO public.quote_responses
       (quote_request_id, partner_id, integration_id, response_mode, status, latency_ms, external_reference, error_message, payload_summary, is_demo)
       VALUES ($1,$2,$3,'api_automated',$4,$5,$6,$7,$8,$9)`,
      [
        params.quoteRequestId,
        params.partnerId,
        integration.id,
        res.ok ? 'received' : 'error',
        latencyMs,
        typeof parsedBody.reference === 'string' ? parsedBody.reference : null,
        res.ok ? null : `Parceiro retornou HTTP ${res.status}`,
        JSON.stringify(sanitizePayload(parsedBody)),
        params.isDemo,
      ]
    );

    return {
      executed: true,
      mode: 'api_automated',
      status: res.ok ? 'received' : 'error',
      latencyMs,
      message: res.ok
        ? 'Requisição enviada à API do parceiro e resposta registrada.'
        : `Falha de comunicação com API do parceiro (HTTP ${res.status}); equipe assumirá cotação assistida.`,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const msg = err instanceof Error ? err.message : 'Erro desconhecido ao contatar API do parceiro';

    await client.query(
      `INSERT INTO public.integration_logs
       (integration_id, partner_id, quote_request_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, error_message, is_demo)
       VALUES ($1,$2,$3,'outbound','POST',$4,$5,0,'{}'::jsonb,$6,FALSE,$7,$8)`,
      [
        integration.id,
        params.partnerId,
        params.quoteRequestId,
        integration.endpoint_url,
        JSON.stringify(sanitizePayload(params.payload)),
        latencyMs,
        msg,
        params.isDemo,
      ]
    );

    return {
      executed: false,
      mode: 'manual_assisted',
      status: 'error',
      latencyMs,
      message: `API do parceiro indisponível (${msg}). Solicitação preservada para cotação manual assistida.`,
    };
  }
}

/**
 * Emite notificação respeitando as preferências de comunicação e consentimento LGPD do usuário.
 */
export async function sendConsentAwareNotification(
  client: PoolClient,
  params: {
    recipientProfileId: string;
    eventType: string;
    title: string;
    body: string;
    linkUrl?: string | null;
    requestedChannels?: Array<'in_app' | 'email' | 'whatsapp'>;
    isDemo?: boolean;
  }
): Promise<void> {
  const { rows } = await client.query<{ communication_preferences: Record<string, boolean> | null }>(
    `SELECT communication_preferences FROM public.profiles WHERE id = $1 LIMIT 1`,
    [params.recipientProfileId]
  );
  const prefs = rows[0]?.communication_preferences ?? { email: true, whatsapp: false };
  const channels = params.requestedChannels ?? ['in_app'];

  for (const ch of channels) {
    let deliveryStatus: 'delivered' | 'queued' | 'skipped_opt_out' = 'delivered';
    if (ch === 'email' && prefs.email === false) {
      deliveryStatus = 'skipped_opt_out';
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
  }
}
