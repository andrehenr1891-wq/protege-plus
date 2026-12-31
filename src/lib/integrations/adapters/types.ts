export type ProviderType =
  | 'insurer_api'
  | 'broker_partner'
  | 'multicalculo'
  | 'consortium_admin_api'
  | 'authorized_distributor'
  | 'commercial_api'
  | 'open_insurance'
  | 'whatsapp_business'
  | 'email_provider';

export type IntegrationEnvironment = 'homologacao' | 'producao';

export interface IntegrationRecord {
  id: string;
  organization_id: string;
  partner_id: string | null;
  partner_name?: string | null;
  name: string;
  provider_slug: string;
  provider_type: ProviderType;
  environment: IntegrationEnvironment;
  modality: 'api_automated' | 'partner_redirect' | 'whatsapp_business' | 'webhook_inbound' | 'manual_assisted';
  endpoint_url: string | null;
  endpoints_config: Record<string, string>;
  product_mapping: Record<string, string>;
  field_mapping: Record<string, string>;
  validation_rules: Record<string, unknown>;
  auth_type: 'none' | 'api_key' | 'bearer' | 'oauth2' | 'hmac_webhook';
  encrypted_credentials: string | null;
  availability_status: string;
  timeout_ms: number;
  retry_max: number;
  rate_limit_per_min: number;
  credentials_expires_at: string | null;
  technical_owner: string | null;
  is_active: boolean;
  is_demo: boolean;
}

export interface ProviderQuoteInput {
  quoteRequestId: string;
  protocolNumber: string;
  categorySlug: string;
  segment: 'seguros' | 'consorcios' | 'solucoes_financeiras';
  productId: string | null;
  productSlug: string | null;
  partnerId: string;
  payload: Record<string, unknown>;
  isDemo: boolean;
}

export interface NormalizedQuoteOption {
  insurerOrAdminName: string;
  productName: string;
  title: string;
  proposalType: 'official_partner_proposal' | 'consortium_estimate';
  totalPriceCents: number;
  monthlyInstallmentCents: number;
  periodicity: string;
  paymentOptions: string[];
  coverages: string[];
  indemnityLimits: Record<string, string>;
  deductibleCents: number | null;
  deductibleNotes: string | null;
  waitingPeriods: string[];
  assistances: string[];
  relevantExclusions: string[];
  specialConditions: string | null;
  validUntil: string;
  originType: 'api_automated' | 'manual_assisted' | 'partner_portal' | 'partner_redirect';
  externalReference: string | null;
  contractingUrl: string | null;
  updatedAt: string;
  consortiumBreakdown?: Record<string, unknown> | null;
}

export interface ProviderAdapterResult {
  success: boolean;
  httpStatus: number;
  latencyMs: number;
  endpointUsed: string;
  externalReference: string | null;
  options: NormalizedQuoteOption[];
  rawSummary: Record<string, unknown>;
  errorMessage: string | null;
  status: 'received' | 'pending' | 'error' | 'timeout' | 'declined';
}

export interface ProviderHealthResult {
  ok: boolean;
  availabilityStatus:
    | 'healthy'
    | 'degraded'
    | 'unavailable'
    | 'credentials_expired'
    | 'awaiting_credentials'
    | 'in_homologation'
    | 'manual_only';
  httpStatus: number;
  latencyMs: number;
  endpointTested: string;
  message: string;
  responsePreview: Record<string, unknown>;
}

export interface ProviderAdapter {
  readonly supportedTypes: ProviderType[];
  executeQuote(integration: IntegrationRecord, input: ProviderQuoteInput): Promise<ProviderAdapterResult>;
}
