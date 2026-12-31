import { decryptCredentials } from '@/lib/crypto';
import type {
  IntegrationRecord,
  NormalizedQuoteOption,
  ProviderAdapter,
  ProviderAdapterResult,
  ProviderQuoteInput,
} from './types';

const PRIVATE_IP_PATTERNS = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\./,
  /^::1$/,
  /^fc00:/i,
  /^fe80:/i,
];

/**
 * Proteção anti-SSRF: valida que o endpoint externo é HTTPS (ou HTTP apenas em homologação controlada)
 * e bloqueia destinos internos/metadata de nuvem.
 */
export function assertSafeOutboundUrl(rawUrl: string): { safe: boolean; reason?: string; parsed?: URL } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: false, reason: 'URL de endpoint inválida.' };
  }

  const allowLocalTest = process.env.ALLOW_LOCAL_INTEGRATION_TEST === '1';
  const host = parsed.hostname.toLowerCase();

  if (parsed.protocol !== 'https:' && !(allowLocalTest && parsed.protocol === 'http:')) {
    return { safe: false, reason: 'Apenas endpoints HTTPS oficiais são permitidos em integrações externas.' };
  }

  if (!allowLocalTest) {
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return { safe: false, reason: 'Host interno bloqueado por política anti-SSRF.' };
    }
    if (PRIVATE_IP_PATTERNS.some((re) => re.test(host))) {
      return { safe: false, reason: 'Endereço IP privado/metadata bloqueado por política anti-SSRF.' };
    }
  }

  return { safe: true, parsed };
}

export function sanitizePayload(obj: unknown): Record<string, unknown> {
  if (!obj || typeof obj !== 'object') return {};
  if (Array.isArray(obj)) return { itemsCount: obj.length };
  const clone: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (/secret|token|password|key|authorization|cpf|cnpj|card|cvv/i.test(k)) {
      clone[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      clone[k] = sanitizePayload(v);
    } else {
      clone[k] = v;
    }
  }
  return clone;
}

export async function buildAuthHeaders(integration: IntegrationRecord): Promise<{
  headers: Record<string, string>;
  error?: string;
}> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': 'PROTEGE-Plus-Integration-Engine/2.0',
  };

  if (integration.auth_type === 'none') return { headers };

  if (!integration.encrypted_credentials) {
    return { headers, error: 'Credenciais não cadastradas no cofre criptografado do servidor.' };
  }

  let creds: Record<string, unknown>;
  try {
    creds = decryptCredentials(integration.encrypted_credentials);
  } catch {
    return { headers, error: 'Falha ao descriptografar credenciais do servidor (verifique CREDENTIALS_ENCRYPTION_KEY).' };
  }

  if (integration.auth_type === 'bearer') {
    const token = typeof creds.token === 'string' ? creds.token : typeof creds.apiKey === 'string' ? creds.apiKey : '';
    if (!token) return { headers, error: 'Bearer token ausente nas credenciais salvas.' };
    headers.Authorization = `Bearer ${token}`;
    return { headers };
  }

  if (integration.auth_type === 'api_key') {
    const apiKey = typeof creds.apiKey === 'string' ? creds.apiKey : typeof creds.token === 'string' ? creds.token : '';
    if (!apiKey) return { headers, error: 'API Key ausente nas credenciais salvas.' };
    const headerName = typeof creds.headerName === 'string' && creds.headerName ? creds.headerName : 'X-API-Key';
    headers[headerName] = apiKey;
    return { headers };
  }

  if (integration.auth_type === 'oauth2') {
    // Suporte real a OAuth2 client_credentials quando tokenUrl + clientId + clientSecret estiverem configurados
    const tokenUrl = typeof creds.tokenUrl === 'string' ? creds.tokenUrl : integration.endpoints_config?.token;
    const clientId = typeof creds.clientId === 'string' ? creds.clientId : '';
    const clientSecret = typeof creds.clientSecret === 'string' ? creds.clientSecret : '';
    const staticToken = typeof creds.accessToken === 'string' ? creds.accessToken : typeof creds.token === 'string' ? creds.token : '';

    if (tokenUrl && clientId && clientSecret) {
      const safeTokenUrl = assertSafeOutboundUrl(tokenUrl);
      if (!safeTokenUrl.safe) {
        return { headers, error: `Token URL OAuth2 inválida: ${safeTokenUrl.reason}` };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(integration.timeout_ms || 10000, 10000));
      try {
        const res = await fetch(tokenUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'client_credentials',
            client_id: clientId,
            client_secret: clientSecret,
            ...(typeof creds.scope === 'string' && creds.scope ? { scope: creds.scope } : {}),
          }).toString(),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) {
          return { headers, error: `Falha ao obter token OAuth2 do provedor (HTTP ${res.status}).` };
        }
        const tokenJson = (await res.json()) as Record<string, unknown>;
        const accessToken = typeof tokenJson.access_token === 'string' ? tokenJson.access_token : '';
        if (!accessToken) {
          return { headers, error: 'Resposta OAuth2 sem campo access_token.' };
        }
        headers.Authorization = `Bearer ${accessToken}`;
        return { headers };
      } catch (err) {
        clearTimeout(timer);
        return {
          headers,
          error: `Erro de rede na autenticação OAuth2: ${err instanceof Error ? err.message : 'timeout'}`,
        };
      }
    }

    if (staticToken) {
      headers.Authorization = `Bearer ${staticToken}`;
      return { headers };
    }
    return {
      headers,
      error: 'Integração OAuth2 requer tokenUrl + clientId + clientSecret (ou accessToken) configurados.',
    };
  }

  return { headers };
}

function applyFieldMapping(
  payload: Record<string, unknown>,
  fieldMapping: Record<string, string>
): Record<string, unknown> {
  if (!fieldMapping || Object.keys(fieldMapping).length === 0) return payload;
  const mapped: Record<string, unknown> = {};
  for (const [internalKey, value] of Object.entries(payload)) {
    const externalKey = fieldMapping[internalKey] || internalKey;
    mapped[externalKey] = value;
  }
  return mapped;
}

function parseToCents(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    // Valores já grandes em centavos ou decimais em reais
    return Number.isInteger(val) && val > 100000 ? val : Math.round(val * 100);
  }
  if (typeof val === 'string') {
    const clean = val.replace(/[^\d.,-]/g, '').replace(',', '.');
    const n = Number(clean);
    if (Number.isFinite(n)) return Math.round(n * 100);
  }
  return 0;
}

function defaultValidUntil(): string {
  return new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
}

function normalizeProviderQuoteArray(
  rawBody: Record<string, unknown>,
  integration: IntegrationRecord,
  input: ProviderQuoteInput
): NormalizedQuoteOption[] {
  const candidateList: unknown[] = Array.isArray(rawBody.quotes)
    ? rawBody.quotes
    : Array.isArray(rawBody.proposals)
      ? rawBody.proposals
      : Array.isArray(rawBody.ofertas)
        ? rawBody.ofertas
        : Array.isArray(rawBody.groups)
          ? rawBody.groups
          : rawBody.price || rawBody.total_price || rawBody.total_price_cents || rawBody.monthly_installment
            ? [rawBody]
            : [];

  const nowIso = new Date().toISOString();
  const options: NormalizedQuoteOption[] = [];

  for (const item of candidateList) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const isConsortium = input.segment === 'consorcios' || integration.provider_type === 'consortium_admin_api';

    const totalPriceCents =
      typeof row.total_price_cents === 'number'
        ? Math.round(row.total_price_cents)
        : parseToCents(row.total_price ?? row.credit_value ?? row.price ?? row.premio_total);
    const monthlyInstallmentCents =
      typeof row.monthly_installment_cents === 'number'
        ? Math.round(row.monthly_installment_cents)
        : parseToCents(row.monthly_installment ?? row.parcela ?? (totalPriceCents / 100 / 10));

    if (totalPriceCents <= 0 && monthlyInstallmentCents <= 0) continue;

    const coverages = Array.isArray(row.coverages)
      ? row.coverages.map(String)
      : Array.isArray(row.coberturas)
        ? row.coberturas.map(String)
        : isConsortium
          ? ['Carta de crédito conforme regulamento oficial do grupo da administradora']
          : ['Coberturas conforme retorno oficial da API do parceiro'];

    const exclusions = Array.isArray(row.relevant_exclusions)
      ? row.relevant_exclusions.map(String)
      : Array.isArray(row.exclusoes)
        ? row.exclusoes.map(String)
        : ['Consulte as condições gerais e exclusões integrais na proposta oficial do fornecedor.'];

    const waitingPeriods = Array.isArray(row.waiting_periods)
      ? row.waiting_periods.map(String)
      : Array.isArray(row.carencias)
        ? row.carencias.map(String)
        : [];

    const assistances = Array.isArray(row.assistances)
      ? row.assistances.map(String)
      : Array.isArray(row.assistencias)
        ? row.assistencias.map(String)
        : [];

    const paymentOptions = Array.isArray(row.payment_options)
      ? row.payment_options.map(String)
      : [isConsortium ? 'Boleto mensal conforme prazo do grupo' : 'Conforme condições oficiais do parceiro'];

    const deductibleRaw = row.deductible_cents ?? row.deductible ?? row.franquia;
    const deductibleCents =
      deductibleRaw !== undefined && deductibleRaw !== null
        ? typeof row.deductible_cents === 'number'
          ? Math.round(row.deductible_cents)
          : parseToCents(deductibleRaw)
        : null;

    options.push({
      insurerOrAdminName: String(row.insurer_name || row.administrator_name || row.provider || integration.partner_name || integration.name),
      productName: String(row.product_name || row.plan_name || integration.name),
      title: String(row.title || `${row.product_name || integration.name} (${integration.environment})`),
      proposalType: isConsortium ? 'consortium_estimate' : 'official_partner_proposal',
      totalPriceCents,
      monthlyInstallmentCents,
      periodicity: String(row.periodicity || (isConsortium ? 'Mensal (Grupo Consórcio)' : 'Anual')),
      paymentOptions,
      coverages,
      indemnityLimits:
        row.indemnity_limits && typeof row.indemnity_limits === 'object' && !Array.isArray(row.indemnity_limits)
          ? (row.indemnity_limits as Record<string, string>)
          : {},
      deductibleCents,
      deductibleNotes: typeof row.deductible_notes === 'string' ? row.deductible_notes : null,
      waitingPeriods,
      assistances,
      relevantExclusions: exclusions,
      specialConditions: typeof row.special_conditions === 'string' ? row.special_conditions : null,
      validUntil:
        typeof row.valid_until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.valid_until)
          ? row.valid_until
          : defaultValidUntil(),
      originType: 'api_automated',
      externalReference: typeof row.reference === 'string' ? row.reference : typeof row.id === 'string' ? row.id : null,
      contractingUrl: typeof row.contracting_url === 'string' ? row.contracting_url : typeof row.checkout_url === 'string' ? row.checkout_url : null,
      updatedAt: nowIso,
      consortiumBreakdown: isConsortium
        ? {
            term_months: Number(row.term_months ?? 120),
            admin_fee_pct: Number(row.admin_fee_pct ?? 0),
            reserve_fund_pct: Number(row.reserve_fund_pct ?? 0),
            insurance_pct: Number(row.insurance_pct ?? 0),
            adjustment_index: String(row.adjustment_index ?? 'INCC'),
            group_code: typeof row.group_code === 'string' ? row.group_code : null,
            quota_number: typeof row.quota_number === 'string' ? row.quota_number : null,
          }
        : null,
    });
  }

  return options;
}

async function fetchWithControlledRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  retryMax: number
): Promise<{ response: Response; latencyMs: number }> {
  let lastError: unknown = null;
  const maxAttempts = Math.max(1, Math.min(4, (retryMax || 0) + 1));

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1000, Math.min(30000, timeoutMs || 10000)));
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      // Retry somente em falhas transitórias 5xx ou 429
      if ((response.status >= 500 || response.status === 429) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 250 * attempt));
        continue;
      }
      return { response, latencyMs };
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 250 * attempt));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Falha de rede após tentativas controladas');
}

export const httpJsonAdapter: ProviderAdapter = {
  supportedTypes: [
    'insurer_api',
    'broker_partner',
    'multicalculo',
    'consortium_admin_api',
    'authorized_distributor',
    'commercial_api',
  ],

  async executeQuote(integration, input): Promise<ProviderAdapterResult> {
    const quoteEndpoint = integration.endpoints_config?.quote || integration.endpoint_url;
    if (!quoteEndpoint) {
      return {
        success: false,
        httpStatus: 0,
        latencyMs: 0,
        endpointUsed: 'unconfigured',
        externalReference: null,
        options: [],
        rawSummary: {},
        errorMessage: 'Endpoint de cotação não configurado na Central de Integrações.',
        status: 'error',
      };
    }

    const safeCheck = assertSafeOutboundUrl(quoteEndpoint);
    if (!safeCheck.safe) {
      return {
        success: false,
        httpStatus: 0,
        latencyMs: 0,
        endpointUsed: quoteEndpoint,
        externalReference: null,
        options: [],
        rawSummary: {},
        errorMessage: safeCheck.reason || 'Endpoint bloqueado por segurança.',
        status: 'error',
      };
    }

    const auth = await buildAuthHeaders(integration);
    if (auth.error) {
      return {
        success: false,
        httpStatus: 401,
        latencyMs: 0,
        endpointUsed: quoteEndpoint,
        externalReference: null,
        options: [],
        rawSummary: {},
        errorMessage: auth.error,
        status: 'error',
      };
    }

    const mappedProductCode =
      (input.productSlug && integration.product_mapping?.[input.productSlug]) ||
      integration.product_mapping?.[input.categorySlug] ||
      input.categorySlug;

    const mappedData = applyFieldMapping(input.payload, integration.field_mapping || {});
    const requestBody = {
      protocol: input.protocolNumber,
      environment: integration.environment,
      segment: input.segment,
      product_code: mappedProductCode,
      product_id: input.productId,
      data: mappedData,
    };

    try {
      const { response, latencyMs } = await fetchWithControlledRetry(
        quoteEndpoint,
        {
          method: 'POST',
          headers: {
            ...auth.headers,
            'X-Protege-Protocol': input.protocolNumber,
            'X-Protege-Environment': integration.environment,
          },
          body: JSON.stringify(requestBody),
        },
        integration.timeout_ms,
        integration.retry_max
      );

      const rawText = await response.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawText || '{}');
      } catch {
        parsed = { raw: rawText.slice(0, 500) };
      }

      if (!response.ok) {
        return {
          success: false,
          httpStatus: response.status,
          latencyMs,
          endpointUsed: quoteEndpoint,
          externalReference: typeof parsed.reference === 'string' ? parsed.reference : null,
          options: [],
          rawSummary: sanitizePayload(parsed),
          errorMessage: `Fornecedor retornou HTTP ${response.status}`,
          status: response.status === 408 || response.status === 504 ? 'timeout' : 'error',
        };
      }

      const options = normalizeProviderQuoteArray(parsed, integration, input);
      return {
        success: true,
        httpStatus: response.status,
        latencyMs,
        endpointUsed: quoteEndpoint,
        externalReference: typeof parsed.reference === 'string' ? parsed.reference : options[0]?.externalReference ?? null,
        options,
        rawSummary: sanitizePayload(parsed),
        errorMessage: null,
        status: 'received',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro desconhecido ao consultar fornecedor';
      const isTimeout = /abort|timeout/i.test(msg);
      return {
        success: false,
        httpStatus: 0,
        latencyMs: integration.timeout_ms,
        endpointUsed: quoteEndpoint,
        externalReference: null,
        options: [],
        rawSummary: {},
        errorMessage: msg,
        status: isTimeout ? 'timeout' : 'error',
      };
    }
  },
};

export const openInsuranceAdapter: ProviderAdapter = {
  supportedTypes: ['open_insurance'],
  async executeQuote(integration, input): Promise<ProviderAdapterResult> {
    // Open Insurance Brasil exige credenciais FAPI/OAuth2 + autorização do participante no Diretório SUSEP
    if (!integration.encrypted_credentials || !integration.endpoint_url) {
      return {
        success: false,
        httpStatus: 401,
        latencyMs: 0,
        endpointUsed: integration.endpoint_url || 'open-insurance-unconfigured',
        externalReference: null,
        options: [],
        rawSummary: { regulatoryNote: 'Requer credenciais FAPI/mTLS e autorização ativa no Diretório Open Insurance Brasil (SUSEP).' },
        errorMessage: 'Open Insurance aguardando credenciais FAPI/OAuth2 e homologação no diretório SUSEP.',
        status: 'error',
      };
    }
    return httpJsonAdapter.executeQuote(integration, input);
  },
};

const ALL_ADAPTERS: ProviderAdapter[] = [httpJsonAdapter, openInsuranceAdapter];

export function resolveAdapter(providerType: IntegrationRecord['provider_type']): ProviderAdapter {
  return ALL_ADAPTERS.find((a) => a.supportedTypes.includes(providerType)) || httpJsonAdapter;
}
