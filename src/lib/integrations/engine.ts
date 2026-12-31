import type { PoolClient } from 'pg';
import { checkRateLimit } from '@/lib/rate-limit';
import { assertSafeOutboundUrl, buildAuthHeaders, resolveAdapter, sanitizePayload } from './adapters/adapters';
import type { IntegrationRecord, ProviderHealthResult, ProviderQuoteInput } from './adapters/types';

export interface ProviderExecutionSummary {
  partnerId: string;
  partnerName: string;
  productId: string | null;
  mode: 'api_automated' | 'partner_redirect' | 'manual_assisted';
  status: 'received' | 'pending' | 'error' | 'timeout' | 'unavailable';
  proposalsCreated: number;
  redirectUrl?: string | null;
  latencyMs?: number;
  message: string;
}

export interface MultiProviderDispatchResult {
  executedCount: number;
  automatedProposalsCount: number;
  primaryMode: 'api_automated' | 'partner_redirect' | 'manual_assisted';
  redirectUrl: string | null;
  message: string;
  providers: ProviderExecutionSummary[];
}

/**
 * Teste REAL de conectividade HTTP para a Central de Integrações.
 * Executa chamada de rede verdadeira ao endpoint configurado, valida validade das credenciais,
 * mede latência real e grava o resultado verdadeiro em integration_logs.
 */
export async function runRealIntegrationHealthCheck(
  client: PoolClient,
  integrationId: string
): Promise<ProviderHealthResult> {
  const { rows } = await client.query<IntegrationRecord>(
    `SELECT i.*, pt.name AS partner_name
     FROM public.integrations i
     LEFT JOIN public.partners pt ON pt.id = i.partner_id
     WHERE i.id = $1 LIMIT 1`,
    [integrationId]
  );

  const integ = rows[0];
  if (!integ) {
    throw new Error('Integração não encontrada.');
  }

  // 1. Modo manual puro (sem API)
  if (integ.modality === 'manual_assisted') {
    const note = 'Conector marcado como processo manual assistido (sem endpoint de API). Nenhuma simulação realizada.';
    await client.query(
      `UPDATE public.integrations
       SET availability_status = 'manual_only', last_health_check_at = NOW(), last_error_message = NULL
       WHERE id = $1`,
      [integ.id]
    );
    await client.query(
      `INSERT INTO public.integration_logs
       (integration_id, partner_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, is_demo)
       VALUES ($1,$2,'health_check','NONE','manual_assisted','{}'::jsonb,0,$3,0,TRUE,$4)`,
      [integ.id, integ.partner_id, JSON.stringify({ note }), integ.is_demo]
    );
    return {
      ok: true,
      availabilityStatus: 'manual_only',
      httpStatus: 0,
      latencyMs: 0,
      endpointTested: 'manual_assisted',
      message: note,
      responsePreview: { note },
    };
  }

  // 2. Verificar expiração de credenciais
  if (integ.credentials_expires_at && new Date(integ.credentials_expires_at) < new Date()) {
    const errMsg = `Credenciais expiradas em ${new Date(integ.credentials_expires_at).toISOString().slice(0, 10)}. Renove na Central de Integrações.`;
    await client.query(
      `UPDATE public.integrations
       SET availability_status = 'credentials_expired', last_health_check_at = NOW(), last_error_message = $2
       WHERE id = $1`,
      [integ.id, errMsg]
    );
    await client.query(
      `INSERT INTO public.integration_logs
       (integration_id, partner_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, error_message, is_demo)
       VALUES ($1,$2,'health_check','GET',$3,'{}'::jsonb,401,'{}'::jsonb,0,FALSE,$4,$5)`,
      [integ.id, integ.partner_id, integ.endpoint_url || 'unconfigured', errMsg, integ.is_demo]
    );
    return {
      ok: false,
      availabilityStatus: 'credentials_expired',
      httpStatus: 401,
      latencyMs: 0,
      endpointTested: integ.endpoint_url || 'unconfigured',
      message: errMsg,
      responsePreview: {},
    };
  }

  const targetUrl = integ.endpoints_config?.health || integ.endpoint_url;
  if (!targetUrl) {
    const errMsg = 'URL base/health não configurada. Informe o endpoint oficial do fornecedor para testar.';
    await client.query(
      `UPDATE public.integrations
       SET availability_status = 'awaiting_credentials', last_health_check_at = NOW(), last_error_message = $2
       WHERE id = $1`,
      [integ.id, errMsg]
    );
    return {
      ok: false,
      availabilityStatus: 'awaiting_credentials',
      httpStatus: 0,
      latencyMs: 0,
      endpointTested: 'unconfigured',
      message: errMsg,
      responsePreview: {},
    };
  }

  const safeCheck = assertSafeOutboundUrl(targetUrl);
  if (!safeCheck.safe) {
    const errMsg = safeCheck.reason || 'Endpoint rejeitado por política de segurança.';
    await client.query(
      `UPDATE public.integrations
       SET availability_status = 'unavailable', last_health_check_at = NOW(), last_error_message = $2
       WHERE id = $1`,
      [integ.id, errMsg]
    );
    return {
      ok: false,
      availabilityStatus: 'unavailable',
      httpStatus: 0,
      latencyMs: 0,
      endpointTested: targetUrl,
      message: errMsg,
      responsePreview: {},
    };
  }

  const auth = await buildAuthHeaders(integ);
  if (auth.error) {
    await client.query(
      `UPDATE public.integrations
       SET availability_status = 'awaiting_credentials', last_health_check_at = NOW(), last_error_message = $2
       WHERE id = $1`,
      [integ.id, auth.error]
    );
    await client.query(
      `INSERT INTO public.integration_logs
       (integration_id, partner_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, error_message, is_demo)
       VALUES ($1,$2,'health_check','GET',$3,'{}'::jsonb,401,'{}'::jsonb,0,FALSE,$4,$5)`,
      [integ.id, integ.partner_id, targetUrl, auth.error, integ.is_demo]
    );
    return {
      ok: false,
      availabilityStatus: 'awaiting_credentials',
      httpStatus: 401,
      latencyMs: 0,
      endpointTested: targetUrl,
      message: auth.error,
      responsePreview: {},
    };
  }

  // 3. Execução REAL via fetch()
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(integ.timeout_ms || 10000, 12000));

  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      headers: auth.headers,
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - startedAt;
    const rawText = await res.text();
    let preview: Record<string, unknown> = {};
    try {
      preview = sanitizePayload(JSON.parse(rawText || '{}'));
    } catch {
      preview = { bodySnippet: rawText.slice(0, 220) };
    }

    const ok = res.ok;
    const availabilityStatus: ProviderHealthResult['availabilityStatus'] = ok
      ? integ.environment === 'homologacao'
        ? 'in_homologation'
        : 'healthy'
      : res.status === 401 || res.status === 403
        ? 'credentials_expired'
        : res.status >= 500
          ? 'degraded'
          : 'unavailable';

    const message = ok
      ? `Conexão real bem-sucedida (HTTP ${res.status} em ${latencyMs}ms — ambiente ${integ.environment}).`
      : `Endpoint respondeu HTTP ${res.status} em ${latencyMs}ms. Verifique autenticação/permissões junto ao fornecedor.`;

    await client.query(
      `UPDATE public.integrations
       SET availability_status = $2,
           last_health_check_at = NOW(),
           last_sync_at = CASE WHEN $3 THEN NOW() ELSE last_sync_at END,
           last_error_message = $4
       WHERE id = $1`,
      [integ.id, availabilityStatus, ok, ok ? null : message]
    );
    await client.query(
      `INSERT INTO public.integration_logs
       (integration_id, partner_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, error_message, is_demo)
       VALUES ($1,$2,'health_check','GET',$3,'{}'::jsonb,$4,$5,$6,$7,$8,$9)`,
      [
        integ.id,
        integ.partner_id,
        targetUrl,
        res.status,
        JSON.stringify(preview),
        latencyMs,
        ok,
        ok ? null : message,
        integ.is_demo,
      ]
    );

    return {
      ok,
      availabilityStatus,
      httpStatus: res.status,
      latencyMs,
      endpointTested: targetUrl,
      message,
      responsePreview: preview,
    };
  } catch (err) {
    clearTimeout(timer);
    const latencyMs = Date.now() - startedAt;
    const errMsg = `Falha real de conexão ao endpoint (${err instanceof Error ? err.message : 'erro de rede/DNS/timeout'}).`;

    await client.query(
      `UPDATE public.integrations
       SET availability_status = 'unavailable', last_health_check_at = NOW(), last_error_message = $2
       WHERE id = $1`,
      [integ.id, errMsg]
    );
    await client.query(
      `INSERT INTO public.integration_logs
       (integration_id, partner_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, error_message, is_demo)
       VALUES ($1,$2,'health_check','GET',$3,'{}'::jsonb,0,'{}'::jsonb,$4,FALSE,$5,$6)`,
      [integ.id, integ.partner_id, targetUrl, latencyMs, errMsg, integ.is_demo]
    );

    return {
      ok: false,
      availabilityStatus: 'unavailable',
      httpStatus: 0,
      latencyMs,
      endpointTested: targetUrl,
      message: errMsg,
      responsePreview: {},
    };
  }
}

/**
 * Motor Central Multi-Provedor de Cotações (Seção 3.2):
 * Identifica TODOS os fornecedores habilitados para a categoria/produto, dispara consultas simultâneas
 * para APIs ativas respeitando rate limit, normaliza propostas reais no banco e encaminha fornecedores
 * sem API ativa para atendimento comercial assistido (nunca simulando API inexistente).
 */
export async function executeMultiProviderQuote(
  client: PoolClient,
  params: {
    organizationId: string;
    quoteRequestId: string;
    protocolNumber: string;
    categoryId: string;
    categorySlug: string;
    segment: 'seguros' | 'consorcios' | 'solucoes_financeiras';
    requiresSusepBroker: boolean;
    assignedBrokerProfileId: string | null;
    selectedProductId: string | null;
    payload: Record<string, unknown>;
    isDemo: boolean;
  }
): Promise<MultiProviderDispatchResult> {
  // 1. Selecionar todos os produtos disponíveis e parceiros aprovados para a categoria (ou o produto específico)
  const { rows: eligibleProducts } = await client.query<{
    id: string;
    slug: string;
    name: string;
    partner_id: string;
    partner_name: string;
    insurer_id: string | null;
    consortium_administrator_id: string | null;
    quoting_modality: 'manual_assisted' | 'api_automated' | 'partner_redirect';
    partner_redirect_url: string | null;
  }>(
    `SELECT pr.id, pr.slug, pr.name, pr.partner_id, pt.name AS partner_name,
            pr.insurer_id, pr.consortium_administrator_id, pr.quoting_modality, pr.partner_redirect_url
     FROM public.products pr
     JOIN public.partners pt ON pt.id = pr.partner_id
     WHERE pr.active = TRUE
       AND pr.availability_status = 'available'
       AND pt.active = TRUE
       AND pt.approval_status = 'approved'
       AND ($1::uuid IS NOT NULL AND pr.id = $1::uuid OR ($1::uuid IS NULL AND pr.category_id = $2::uuid))
     ORDER BY pr.created_at ASC
     LIMIT 8`,
    [params.selectedProductId, params.categoryId]
  );

  if (eligibleProducts.length === 0) {
    return {
      executedCount: 0,
      automatedProposalsCount: 0,
      primaryMode: 'manual_assisted',
      redirectUrl: null,
      message:
        'Nenhum parceiro com API ativa está vinculado a esta categoria no momento. Solicitação registrada no CRM para atendimento comercial assistido (sem simulação fictícia).',
      providers: [],
    };
  }

  // 2. Carregar integrações ativas correspondentes aos parceiros elegíveis
  const partnerIds = Array.from(new Set(eligibleProducts.map((p) => p.partner_id)));
  const { rows: activeIntegrations } = await client.query<IntegrationRecord>(
    `SELECT i.*, pt.name AS partner_name
     FROM public.integrations i
     LEFT JOIN public.partners pt ON pt.id = i.partner_id
     WHERE i.partner_id = ANY($1::uuid[])
       AND i.modality IN ('api_automated', 'partner_redirect')
     ORDER BY i.is_active DESC, i.created_at DESC`,
    [partnerIds]
  );

  const integrationByPartner = new Map<string, IntegrationRecord>();
  for (const integ of activeIntegrations) {
    if (integ.partner_id && !integrationByPartner.has(integ.partner_id)) {
      integrationByPartner.set(integ.partner_id, integ);
    }
  }

  // 3. Separar chamadas de rede simultâneas (fora do client SQL durante await fetch)
  interface ApiTask {
    prod: (typeof eligibleProducts)[number];
    integ: IntegrationRecord;
  }
  const apiTasks: ApiTask[] = [];
  const otherProducts: Array<{ prod: (typeof eligibleProducts)[number]; integ?: IntegrationRecord }> = [];

  for (const prod of eligibleProducts) {
    const integ = integrationByPartner.get(prod.partner_id);
    const expired = integ?.credentials_expires_at && new Date(integ.credentials_expires_at) < new Date();
    if (prod.quoting_modality === 'api_automated' && integ && integ.is_active && integ.endpoint_url && !expired) {
      apiTasks.push({ prod, integ });
    } else {
      otherProducts.push({ prod, integ });
    }
  }

  const providers: ProviderExecutionSummary[] = [];
  let automatedProposalsCount = 0;
  let firstRedirectUrl: string | null = null;

  // 4. Executar chamadas HTTP em paralelo respeitando rate limit por fornecedor
  if (apiTasks.length > 0) {
    const parallelResults = await Promise.allSettled(
      apiTasks.map(async ({ prod, integ }) => {
        const rl = await checkRateLimit({
          key: `provider:${integ.id}`,
          limit: Math.max(1, integ.rate_limit_per_min || 60),
          windowSeconds: 60,
        });
        if (!rl.allowed) {
          return {
            prod,
            integ,
            result: {
              success: false,
              httpStatus: 429,
              latencyMs: 0,
              endpointUsed: integ.endpoint_url || 'rate_limited',
              externalReference: null,
              options: [],
              rawSummary: { rateLimitPerMin: integ.rate_limit_per_min },
              errorMessage: 'Limite de requisições/minuto deste fornecedor atingido. Encaminhado para fila manual assistida.',
              status: 'error' as const,
            },
          };
        }

        const adapter = resolveAdapter(integ.provider_type);
        const input: ProviderQuoteInput = {
          quoteRequestId: params.quoteRequestId,
          protocolNumber: params.protocolNumber,
          categorySlug: params.categorySlug,
          segment: params.segment,
          productId: prod.id,
          productSlug: prod.slug,
          partnerId: prod.partner_id,
          payload: params.payload,
          isDemo: params.isDemo,
        };
        const result = await adapter.executeQuote(integ, input);
        return { prod, integ, result };
      })
    );

    // 5. Persistir sequencialmente na transação PostgreSQL (evita aviso de concorrência no mesmo PoolClient)
    for (const settled of parallelResults) {
      if (settled.status !== 'fulfilled') continue;
      const { prod, integ, result } = settled.value;

      await client.query(
        `INSERT INTO public.integration_logs
         (integration_id, partner_id, quote_request_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, error_message, is_demo)
         VALUES ($1,$2,$3,'outbound','POST',$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          integ.id,
          prod.partner_id,
          params.quoteRequestId,
          result.endpointUsed,
          JSON.stringify(sanitizePayload(params.payload)),
          result.httpStatus,
          JSON.stringify(result.rawSummary),
          result.latencyMs,
          result.success,
          result.errorMessage,
          params.isDemo,
        ]
      );

      const qrResp = await client.query<{ id: string }>(
        `INSERT INTO public.quote_responses
         (quote_request_id, partner_id, integration_id, response_mode, status, latency_ms, external_reference, error_message, payload_summary, is_demo)
         VALUES ($1,$2,$3,'api_automated',$4,$5,$6,$7,$8,$9)
         RETURNING id`,
        [
          params.quoteRequestId,
          prod.partner_id,
          integ.id,
          result.status,
          result.latencyMs,
          result.externalReference,
          result.errorMessage,
          JSON.stringify(result.rawSummary),
          params.isDemo,
        ]
      );
      const quoteResponseId = qrResp.rows[0].id;

      let createdForThisProvider = 0;
      if (result.success && result.options.length > 0) {
        // Se for seguro, apenas gera proposta oficial se houver corretor SUSEP atribuído
        const canEmitProposal = !params.requiresSusepBroker || Boolean(params.assignedBrokerProfileId);
        if (canEmitProposal) {
          for (const opt of result.options) {
            const propCode = `API-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
            await client.query(
              `INSERT INTO public.proposals
               (organization_id, quote_request_id, quote_response_id, partner_id, insurer_id, consortium_administrator_id, product_id, responsible_broker_profile_id, proposal_code, proposal_type, title, total_price_cents, monthly_installment_cents, payment_options, coverages, deductible_cents, deductible_notes, indemnity_limits, assistances, relevant_exclusions, special_conditions, consortium_breakdown, valid_until, status, origin_type, external_reference, waiting_periods, contracting_url, updated_from_provider_at, analysis_status, is_demo)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,'sent','api_automated',$24,$25,$26,NOW(),'recebida',$27)`,
              [
                params.organizationId,
                params.quoteRequestId,
                quoteResponseId,
                prod.partner_id,
                prod.insurer_id,
                prod.consortium_administrator_id,
                prod.id,
                params.assignedBrokerProfileId,
                propCode,
                opt.proposalType,
                opt.title,
                opt.totalPriceCents,
                opt.monthlyInstallmentCents,
                JSON.stringify(opt.paymentOptions),
                JSON.stringify(opt.coverages),
                opt.deductibleCents,
                opt.deductibleNotes,
                JSON.stringify(opt.indemnityLimits),
                JSON.stringify(opt.assistances),
                JSON.stringify(opt.relevantExclusions),
                opt.specialConditions,
                opt.consortiumBreakdown ? JSON.stringify(opt.consortiumBreakdown) : null,
                opt.validUntil,
                opt.externalReference,
                JSON.stringify(opt.waitingPeriods),
                opt.contractingUrl,
                params.isDemo,
              ]
            );
            createdForThisProvider += 1;
            automatedProposalsCount += 1;
          }
        }
      }

      providers.push({
        partnerId: prod.partner_id,
        partnerName: prod.partner_name,
        productId: prod.id,
        mode: result.success ? 'api_automated' : 'manual_assisted',
        status: result.success ? 'received' : result.status === 'timeout' ? 'timeout' : 'error',
        proposalsCreated: createdForThisProvider,
        latencyMs: result.latencyMs,
        message: result.success
          ? createdForThisProvider > 0
            ? `${createdForThisProvider} proposta(s) oficial(is) normalizada(s) em ${result.latencyMs}ms.`
            : `Consulta enviada à API de ${prod.partner_name} (HTTP ${result.httpStatus}); retorno aguardando normalização.`
          : `API de ${prod.partner_name} indisponível (${result.errorMessage}). Cotação preservada para atendimento assistido.`,
      });
    }
  }

  // 6. Processar parceiros em redirecionamento autorizado ou manual assistido (sem simular API!)
  for (const { prod, integ } of otherProducts) {
    if (prod.quoting_modality === 'partner_redirect') {
      const targetUrl = prod.partner_redirect_url || integ?.endpoint_url || null;
      if (targetUrl) {
        const trackedUrl = `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}protocolo=${encodeURIComponent(params.protocolNumber)}&origem=protegemais`;
        if (!firstRedirectUrl) firstRedirectUrl = trackedUrl;
        if (integ) {
          await client.query(
            `INSERT INTO public.integration_logs
             (integration_id, partner_id, quote_request_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, is_demo)
             VALUES ($1,$2,$3,'redirect','GET',$4,$5,200,'{"redirect_generated":true}'::jsonb,10,TRUE,$6)`,
            [integ.id, prod.partner_id, params.quoteRequestId, targetUrl, JSON.stringify(sanitizePayload(params.payload)), params.isDemo]
          );
        }
        await client.query(
          `INSERT INTO public.quote_responses
           (quote_request_id, partner_id, integration_id, response_mode, status, latency_ms, external_reference, payload_summary, is_demo)
           VALUES ($1,$2,$3,'partner_redirect','pending',10,$4,$5,$6)`,
          [params.quoteRequestId, prod.partner_id, integ?.id ?? null, params.protocolNumber, JSON.stringify({ redirect_url: trackedUrl }), params.isDemo]
        );
        providers.push({
          partnerId: prod.partner_id,
          partnerName: prod.partner_name,
          productId: prod.id,
          mode: 'partner_redirect',
          status: 'pending',
          proposalsCreated: 0,
          redirectUrl: trackedUrl,
          message: `Redirecionamento autorizado preparado para ${prod.partner_name}.`,
        });
        continue;
      }
    }

    // Processo comercial assistido explícito (NUNCA rotulado como automático)
    await client.query(
      `INSERT INTO public.quote_responses
       (quote_request_id, partner_id, integration_id, response_mode, status, payload_summary, is_demo)
       VALUES ($1,$2,$3,'manual_assisted','pending',$4,$5)`,
      [
        params.quoteRequestId,
        prod.partner_id,
        integ?.id ?? null,
        JSON.stringify({ mode: 'manual_assisted', product: prod.name }),
        params.isDemo,
      ]
    );
    providers.push({
      partnerId: prod.partner_id,
      partnerName: prod.partner_name,
      productId: prod.id,
      mode: 'manual_assisted',
      status: 'pending',
      proposalsCreated: 0,
      message: `${prod.partner_name}: encaminhado para atendimento comercial assistido (sem API ativa homologada).`,
    });
  }

  if (automatedProposalsCount > 0) {
    await client.query(`UPDATE public.quote_requests SET status = 'proposals_received' WHERE id = $1`, [
      params.quoteRequestId,
    ]);
  }

  const primaryMode: MultiProviderDispatchResult['primaryMode'] =
    automatedProposalsCount > 0
      ? 'api_automated'
      : firstRedirectUrl
        ? 'partner_redirect'
        : 'manual_assisted';

  const message =
    automatedProposalsCount > 0
      ? `Motor consultou ${providers.length} fornecedor(es) e recebeu ${automatedProposalsCount} proposta(s) real(is) normalizada(s) prontas para comparação.`
      : firstRedirectUrl
        ? `Solicitação registrada para ${providers.length} parceiro(s), com redirecionamento autorizado disponível e acompanhamento no CRM.`
        : `Solicitação encaminhada para ${providers.length} parceiro(s) em atendimento comercial assistido (sem simulação fictícia de API).`;

  return {
    executedCount: providers.length,
    automatedProposalsCount,
    primaryMode,
    redirectUrl: firstRedirectUrl,
    message,
    providers,
  };
}
