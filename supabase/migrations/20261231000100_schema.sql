-- ============================================================================
-- PROTEGE+ — Schema Relacional Completo (PostgreSQL 16 / Supabase Compatible)
-- 34 tabelas obrigatórias do domínio + tabelas auxiliares de autenticação,
-- permissões, regras comerciais, atividades de CRM e blog educativo.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Função auxiliar de atualização de timestamp
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. MULTI-TENANCY, RBAC E AUTENTICAÇÃO
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  legal_name TEXT NOT NULL,
  cnpj TEXT UNIQUE,
  susep_brokerage_code TEXT,
  susep_status TEXT NOT NULL DEFAULT 'pending' CHECK (susep_status IN ('pending', 'verified', 'suspended', 'not_applicable')),
  organization_type TEXT NOT NULL DEFAULT 'marketplace_operator' CHECK (organization_type IN ('marketplace_operator', 'brokerage', 'partner_tenant')),
  email TEXT,
  phone TEXT,
  website TEXT,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE CHECK (code IN ('super_admin', 'admin', 'broker_susep', 'seller', 'partner_admin', 'partner_agent', 'customer')),
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  is_system BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  module TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.role_permissions (
  role_id UUID NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES public.permissions(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS public.auth_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  legal_name TEXT NOT NULL,
  cnpj TEXT NOT NULL UNIQUE,
  partner_type TEXT NOT NULL CHECK (partner_type IN ('insurer', 'consortium_admin', 'financial_partner', 'brokerage_partner', 'assistance_provider')),
  regulatory_authority TEXT NOT NULL DEFAULT 'none' CHECK (regulatory_authority IN ('susep', 'bcb', 'cvm', 'none')),
  regulatory_code TEXT,
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected', 'suspended')),
  approved_at TIMESTAMPTZ,
  contact_name TEXT,
  contact_email TEXT NOT NULL,
  contact_phone TEXT,
  website TEXT,
  portal_url TEXT,
  description TEXT,
  sla_hours INTEGER NOT NULL DEFAULT 24 CHECK (sla_hours > 0),
  commercial_contract_signed BOOLEAN NOT NULL DEFAULT FALSE,
  contract_signed_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES public.auth_users(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  role_id UUID NOT NULL REFERENCES public.roles(id) ON DELETE RESTRICT,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  cpf_cnpj TEXT,
  phone TEXT,
  avatar_url TEXT,
  -- Habilitação regulatória SUSEP (Resolução CNSP 493/2026 - habilitação por segmento)
  susep_code TEXT,
  susep_segments TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  susep_status TEXT NOT NULL DEFAULT 'not_applicable' CHECK (susep_status IN ('not_applicable', 'pending', 'verified', 'expired', 'suspended')),
  susep_valid_until DATE,
  communication_preferences JSONB NOT NULL DEFAULT '{"email": true, "whatsapp": false, "sms": false, "renewal_alerts": true, "marketing": false}'::jsonb,
  lgpd_anonymized_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.auth_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.auth_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  ip_address TEXT,
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.auth_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. CLIENTES, VENDEDORES, SEGURADORAS E ADMINISTRADORAS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  profile_id UUID UNIQUE REFERENCES public.profiles(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  person_type TEXT NOT NULL DEFAULT 'PF' CHECK (person_type IN ('PF', 'PJ')),
  cpf_cnpj TEXT,
  email TEXT NOT NULL,
  phone TEXT,
  birth_date DATE,
  cep TEXT,
  city TEXT,
  state TEXT,
  address_line TEXT,
  referral_code TEXT NOT NULL UNIQUE,
  referred_by_code TEXT,
  communication_preferences JSONB NOT NULL DEFAULT '{"email": true, "whatsapp": false, "sms": false, "renewal_alerts": true, "marketing": false}'::jsonb,
  lgpd_deletion_requested_at TIMESTAMPTZ,
  lgpd_anonymized_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sellers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  profile_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  display_name TEXT NOT NULL,
  susep_code TEXT,
  susep_segments TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  susep_verified BOOLEAN NOT NULL DEFAULT FALSE,
  susep_valid_until DATE,
  default_repasse_pct NUMERIC(7,4) NOT NULL DEFAULT 30.0000 CHECK (default_repasse_pct >= 0 AND default_repasse_pct <= 100),
  lead_distribution_weight INTEGER NOT NULL DEFAULT 1 CHECK (lead_distribution_weight >= 0 AND lead_distribution_weight <= 100),
  monthly_goal_cents BIGINT NOT NULL DEFAULT 0 CHECK (monthly_goal_cents >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.insurers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cnpj TEXT NOT NULL UNIQUE,
  susep_registration_code TEXT NOT NULL,
  authorized_lines TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  assistance_phone TEXT,
  claims_portal_url TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.consortium_administrators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cnpj TEXT NOT NULL UNIQUE,
  bcb_authorization_code TEXT NOT NULL,
  segments TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  default_adjustment_index TEXT NOT NULL DEFAULT 'INCC',
  default_admin_fee_pct NUMERIC(7,4) NOT NULL DEFAULT 16.0000 CHECK (default_admin_fee_pct >= 0),
  default_reserve_fund_pct NUMERIC(7,4) NOT NULL DEFAULT 2.0000 CHECK (default_reserve_fund_pct >= 0),
  default_insurance_pct NUMERIC(7,4) NOT NULL DEFAULT 0.0350 CHECK (default_insurance_pct >= 0),
  min_term_months INTEGER NOT NULL DEFAULT 36 CHECK (min_term_months > 0),
  max_term_months INTEGER NOT NULL DEFAULT 200 CHECK (max_term_months >= min_term_months),
  bid_rules_summary TEXT NOT NULL DEFAULT 'Contemplação por sorteio (obrigatório antes do lance, conforme Resolução BCB nº 285/2023) e lance livre, fixo ou embutido conforme regulamento do grupo.',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 3. CATÁLOGO MODULAR DE PRODUTOS E CATEGORIAS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.product_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  segment TEXT NOT NULL CHECK (segment IN ('seguros', 'consorcios', 'solucoes_financeiras')),
  short_description TEXT NOT NULL,
  full_description TEXT NOT NULL,
  icon_name TEXT NOT NULL DEFAULT 'Shield',
  requires_susep_broker BOOLEAN NOT NULL DEFAULT FALSE,
  dynamic_form_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
  commercial_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  seo_title TEXT,
  seo_description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  category_id UUID NOT NULL REFERENCES public.product_categories(id) ON DELETE RESTRICT,
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  insurer_id UUID REFERENCES public.insurers(id) ON DELETE SET NULL,
  consortium_administrator_id UUID REFERENCES public.consortium_administrators(id) ON DELETE SET NULL,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  summary TEXT NOT NULL,
  quoting_modality TEXT NOT NULL DEFAULT 'manual_assisted' CHECK (quoting_modality IN ('manual_assisted', 'api_automated', 'partner_redirect')),
  partner_redirect_url TEXT,
  availability_status TEXT NOT NULL DEFAULT 'available' CHECK (availability_status IN ('available', 'unavailable', 'coming_soon')),
  coverages_info JSONB NOT NULL DEFAULT '[]'::jsonb,
  exclusions_info JSONB NOT NULL DEFAULT '[]'::jsonb,
  consortium_params JSONB NOT NULL DEFAULT '{}'::jsonb,
  financial_params JSONB NOT NULL DEFAULT '{}'::jsonb,
  susep_process_number TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Regras múltiplas de comissão por parceiro e produto (Seção 10)
CREATE TABLE IF NOT EXISTS public.partner_commission_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.products(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.product_categories(id) ON DELETE CASCADE,
  rule_name TEXT NOT NULL,
  rule_type TEXT NOT NULL CHECK (rule_type IN ('percentage', 'fixed')),
  commission_pct NUMERIC(7,4) CHECK (commission_pct IS NULL OR (commission_pct >= 0 AND commission_pct <= 100)),
  fixed_amount_cents BIGINT CHECK (fixed_amount_cents IS NULL OR fixed_amount_cents >= 0),
  installments_count INTEGER NOT NULL DEFAULT 1 CHECK (installments_count >= 1 AND installments_count <= 60),
  clawback_window_days INTEGER NOT NULL DEFAULT 90 CHECK (clawback_window_days >= 0),
  default_seller_repasse_pct NUMERIC(7,4) NOT NULL DEFAULT 30.0000 CHECK (default_seller_repasse_pct >= 0 AND default_seller_repasse_pct <= 100),
  requires_susep_broker BOOLEAN NOT NULL DEFAULT FALSE,
  contract_reference TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. MARKETING, CAMPANHAS, INDICAÇÕES E CRM COMERCIAL
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  coupon_code TEXT,
  budget_cents BIGINT NOT NULL DEFAULT 0 CHECK (budget_cents >= 0),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  product_category_id UUID NOT NULL REFERENCES public.product_categories(id) ON DELETE RESTRICT,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  assigned_seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  campaign_id UUID REFERENCES public.campaigns(id) ON DELETE SET NULL,
  dedup_key TEXT NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  cpf_cnpj TEXT,
  stage TEXT NOT NULL DEFAULT 'novo_lead' CHECK (stage IN (
    'novo_lead',
    'primeiro_contato',
    'qualificacao',
    'cotacao_solicitada',
    'proposta_recebida',
    'proposta_apresentada',
    'negociacao',
    'aguardando_contratacao',
    'venda_efetivada',
    'perdido',
    'pos_venda'
  )),
  priority TEXT NOT NULL DEFAULT 'media' CHECK (priority IN ('baixa', 'media', 'alta', 'urgente')),
  estimated_value_cents BIGINT NOT NULL DEFAULT 0 CHECK (estimated_value_cents >= 0),
  source_channel TEXT NOT NULL DEFAULT 'organico',
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  referral_code_used TEXT,
  loss_reason TEXT,
  next_follow_up_at TIMESTAMPTZ,
  notes TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.lead_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES public.sellers(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  distribution_rule TEXT NOT NULL DEFAULT 'weighted_round_robin',
  notes TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.lead_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  author_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  activity_type TEXT NOT NULL CHECK (activity_type IN ('note', 'call', 'whatsapp', 'email', 'meeting', 'task', 'reminder', 'stage_change')),
  title TEXT NOT NULL,
  description TEXT,
  due_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  referrer_customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  referred_customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  referral_code TEXT NOT NULL,
  origin_url TEXT,
  referred_name TEXT,
  referred_email TEXT,
  legal_validation_status TEXT NOT NULL DEFAULT 'pending_legal_review' CHECK (legal_validation_status IN ('pending_legal_review', 'approved', 'ineligible_regulated_product', 'rejected')),
  legal_validation_notes TEXT,
  reward_rule_description TEXT NOT NULL DEFAULT 'Premiação sujeita à validação jurídica/contratual prévia e regras do parceiro.',
  reward_amount_cents BIGINT NOT NULL DEFAULT 0 CHECK (reward_amount_cents >= 0),
  status TEXT NOT NULL DEFAULT 'registered' CHECK (status IN ('clicked', 'registered', 'converted', 'reward_pending', 'reward_paid', 'rejected')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 5. MOTOR DE COTAÇÃO, INTEGRAÇÕES, PROPOSTAS E CONTRATOS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  partner_id UUID REFERENCES public.partners(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  provider_slug TEXT NOT NULL UNIQUE,
  modality TEXT NOT NULL CHECK (modality IN ('api_automated', 'partner_redirect', 'whatsapp_business', 'webhook_inbound', 'manual_assisted')),
  endpoint_url TEXT,
  auth_type TEXT NOT NULL DEFAULT 'none' CHECK (auth_type IN ('none', 'api_key', 'bearer', 'oauth2', 'hmac_webhook')),
  encrypted_credentials TEXT,
  webhook_path TEXT,
  webhook_secret_hash TEXT,
  documentation_url TEXT,
  technical_notes TEXT,
  availability_status TEXT NOT NULL DEFAULT 'manual_only' CHECK (availability_status IN ('healthy', 'degraded', 'unavailable', 'configured_untested', 'manual_only')),
  timeout_ms INTEGER NOT NULL DEFAULT 10000 CHECK (timeout_ms >= 1000 AND timeout_ms <= 60000),
  last_health_check_at TIMESTAMPTZ,
  last_error_message TEXT,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.quote_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  protocol_number TEXT NOT NULL UNIQUE,
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  product_category_id UUID NOT NULL REFERENCES public.product_categories(id) ON DELETE RESTRICT,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  assigned_broker_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  quoting_modality TEXT NOT NULL DEFAULT 'manual_assisted' CHECK (quoting_modality IN ('manual_assisted', 'api_automated', 'partner_redirect')),
  form_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('draft', 'submitted', 'routing', 'awaiting_partner', 'proposals_received', 'selected', 'contracted', 'expired', 'cancelled')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.quote_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_request_id UUID NOT NULL REFERENCES public.quote_requests(id) ON DELETE CASCADE,
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  integration_id UUID REFERENCES public.integrations(id) ON DELETE SET NULL,
  response_mode TEXT NOT NULL DEFAULT 'manual_assisted' CHECK (response_mode IN ('manual_assisted', 'api_automated', 'partner_redirect')),
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('pending', 'received', 'declined', 'error', 'timeout')),
  latency_ms INTEGER,
  external_reference TEXT,
  error_message TEXT,
  payload_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS public.integration_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id UUID NOT NULL REFERENCES public.integrations(id) ON DELETE CASCADE,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  quote_request_id UUID REFERENCES public.quote_requests(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('outbound', 'inbound_webhook', 'health_check', 'redirect')),
  http_method TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  request_payload_sanitized JSONB NOT NULL DEFAULT '{}'::jsonb,
  response_status INTEGER,
  response_body_sanitized JSONB NOT NULL DEFAULT '{}'::jsonb,
  latency_ms INTEGER,
  success BOOLEAN NOT NULL DEFAULT FALSE,
  error_message TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  quote_request_id UUID NOT NULL REFERENCES public.quote_requests(id) ON DELETE CASCADE,
  quote_response_id UUID REFERENCES public.quote_responses(id) ON DELETE SET NULL,
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  insurer_id UUID REFERENCES public.insurers(id) ON DELETE SET NULL,
  consortium_administrator_id UUID REFERENCES public.consortium_administrators(id) ON DELETE SET NULL,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  responsible_broker_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  proposal_code TEXT NOT NULL UNIQUE,
  proposal_type TEXT NOT NULL DEFAULT 'official_partner_proposal' CHECK (proposal_type IN ('official_partner_proposal', 'consortium_estimate')),
  title TEXT NOT NULL,
  total_price_cents BIGINT NOT NULL CHECK (total_price_cents >= 0),
  monthly_installment_cents BIGINT NOT NULL CHECK (monthly_installment_cents >= 0),
  payment_options JSONB NOT NULL DEFAULT '[]'::jsonb,
  coverages JSONB NOT NULL DEFAULT '[]'::jsonb,
  deductible_cents BIGINT CHECK (deductible_cents IS NULL OR deductible_cents >= 0),
  deductible_notes TEXT,
  indemnity_limits JSONB NOT NULL DEFAULT '{}'::jsonb,
  assistances JSONB NOT NULL DEFAULT '[]'::jsonb,
  relevant_exclusions JSONB NOT NULL DEFAULT '[]'::jsonb,
  special_conditions TEXT,
  consortium_breakdown JSONB,
  valid_until DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('draft', 'sent', 'viewed', 'accepted', 'rejected', 'expired')),
  accepted_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.contracts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  proposal_id UUID REFERENCES public.proposals(id) ON DELETE SET NULL,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  responsible_broker_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  contract_number TEXT NOT NULL UNIQUE,
  segment TEXT NOT NULL CHECK (segment IN ('seguros', 'consorcios', 'solucoes_financeiras')),
  total_value_cents BIGINT NOT NULL CHECK (total_value_cents >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending_docs', 'active', 'cancelled', 'expired', 'renewed')),
  signed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  starts_at DATE NOT NULL,
  ends_at DATE,
  cancellation_reason TEXT,
  cancelled_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.policy_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id UUID NOT NULL UNIQUE REFERENCES public.contracts(id) ON DELETE CASCADE,
  insurer_id UUID NOT NULL REFERENCES public.insurers(id) ON DELETE RESTRICT,
  policy_number TEXT NOT NULL UNIQUE,
  susep_process_number TEXT,
  insured_asset_description TEXT NOT NULL,
  coverage_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  deductible_cents BIGINT NOT NULL DEFAULT 0 CHECK (deductible_cents >= 0),
  premium_cents BIGINT NOT NULL CHECK (premium_cents >= 0),
  starts_at DATE NOT NULL,
  ends_at DATE NOT NULL,
  renewal_status TEXT NOT NULL DEFAULT 'active' CHECK (renewal_status IN ('active', 'upcoming_renewal', 'renewed', 'not_renewed', 'cancelled')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.consortium_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id UUID NOT NULL UNIQUE REFERENCES public.contracts(id) ON DELETE CASCADE,
  consortium_administrator_id UUID NOT NULL REFERENCES public.consortium_administrators(id) ON DELETE RESTRICT,
  credit_value_cents BIGINT NOT NULL CHECK (credit_value_cents > 0),
  term_months INTEGER NOT NULL CHECK (term_months > 0),
  monthly_installment_cents BIGINT NOT NULL CHECK (monthly_installment_cents > 0),
  admin_fee_pct NUMERIC(7,4) NOT NULL CHECK (admin_fee_pct >= 0),
  reserve_fund_pct NUMERIC(7,4) NOT NULL DEFAULT 0 CHECK (reserve_fund_pct >= 0),
  insurance_pct NUMERIC(7,4) NOT NULL DEFAULT 0 CHECK (insurance_pct >= 0),
  adjustment_index TEXT NOT NULL,
  group_code TEXT,
  quota_number TEXT,
  contemplation_status TEXT NOT NULL DEFAULT 'participating' CHECK (contemplation_status IN ('participating', 'contemplated_draw', 'contemplated_bid', 'cancelled')),
  bid_conditions TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 6. GESTÃO FINANCEIRA E COMISSÕES (5 ESTADOS + PARCELAS + ESTORNOS)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.commissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  responsible_broker_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  commission_rule_id UUID REFERENCES public.partner_commission_rules(id) ON DELETE SET NULL,
  sale_value_cents BIGINT NOT NULL CHECK (sale_value_cents >= 0),
  rule_type TEXT NOT NULL CHECK (rule_type IN ('percentage', 'fixed')),
  commission_rate_pct NUMERIC(7,4),
  contracted_amount_cents BIGINT NOT NULL CHECK (contracted_amount_cents >= 0),
  expected_amount_cents BIGINT NOT NULL DEFAULT 0 CHECK (expected_amount_cents >= 0),
  approved_amount_cents BIGINT NOT NULL DEFAULT 0 CHECK (approved_amount_cents >= 0),
  received_amount_cents BIGINT NOT NULL DEFAULT 0 CHECK (received_amount_cents >= 0),
  clawback_amount_cents BIGINT NOT NULL DEFAULT 0 CHECK (clawback_amount_cents >= 0),
  seller_repasse_pct NUMERIC(7,4) NOT NULL DEFAULT 0 CHECK (seller_repasse_pct >= 0 AND seller_repasse_pct <= 100),
  seller_repasse_cents BIGINT NOT NULL DEFAULT 0 CHECK (seller_repasse_cents >= 0),
  net_amount_cents BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'contratada' CHECK (status IN ('contratada', 'prevista', 'aprovada', 'recebida', 'estornada')),
  expected_payment_date DATE,
  effective_payment_date DATE,
  notes TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.commission_installments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  commission_id UUID NOT NULL REFERENCES public.commissions(id) ON DELETE CASCADE,
  installment_number INTEGER NOT NULL CHECK (installment_number >= 1),
  total_installments INTEGER NOT NULL CHECK (total_installments >= installment_number),
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
  expected_date DATE NOT NULL,
  paid_date DATE,
  status TEXT NOT NULL DEFAULT 'prevista' CHECK (status IN ('prevista', 'aprovada', 'recebida', 'estornada')),
  reference_code TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (commission_id, installment_number)
);

CREATE TABLE IF NOT EXISTS public.commission_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  commission_id UUID NOT NULL REFERENCES public.commissions(id) ON DELETE CASCADE,
  adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('estorno', 'cancelamento', 'bonus', 'correcao', 'repasse_vendedor')),
  amount_cents BIGINT NOT NULL,
  reason TEXT NOT NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 7. ATENDIMENTO, CHAT/IA, DOCUMENTOS, NOTIFICAÇÕES, RENOVAÇÕES E CONFORMIDADE
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  customer_id UUID REFERENCES public.customers(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  assigned_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  channel TEXT NOT NULL DEFAULT 'web_chat' CHECK (channel IN ('web_chat', 'ai_assistant', 'whatsapp_business', 'email')),
  subject TEXT NOT NULL DEFAULT 'Atendimento PROTEGE+',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'waiting_human', 'resolved')),
  handoff_reason TEXT,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'consultant', 'ai_assistant', 'system')),
  sender_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app', 'email', 'whatsapp')),
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link_url TEXT,
  read_at TIMESTAMPTZ,
  delivery_status TEXT NOT NULL DEFAULT 'delivered' CHECK (delivery_status IN ('queued', 'delivered', 'failed', 'skipped_opt_out')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  owner_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  customer_id UUID REFERENCES public.customers(id) ON DELETE CASCADE,
  contract_id UUID REFERENCES public.contracts(id) ON DELETE SET NULL,
  quote_request_id UUID REFERENCES public.quote_requests(id) ON DELETE SET NULL,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  document_type TEXT NOT NULL CHECK (document_type IN ('apolice', 'proposta', 'contrato_consorcio', 'identidade', 'comprovante_residencia', 'crlv', 'termo_lgpd', 'outro')),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes >= 0),
  storage_path TEXT NOT NULL,
  sha256_hash TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  consent_type TEXT NOT NULL CHECK (consent_type IN (
    'terms_of_use',
    'privacy_policy',
    'marketing_email',
    'whatsapp_notifications',
    'data_sharing_partners',
    'lgpd_data_export',
    'lgpd_deletion_request'
  )),
  policy_version TEXT NOT NULL DEFAULT '2026.1',
  granted BOOLEAN NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role TEXT,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  previous_state JSONB,
  new_state JSONB,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.renewal_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  policy_record_id UUID REFERENCES public.policy_records(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  policy_end_date DATE NOT NULL,
  remind_at DATE NOT NULL,
  days_before_expiry INTEGER NOT NULL CHECK (days_before_expiry >= 0),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'sent', 'renewed', 'dismissed')),
  notification_id UUID REFERENCES public.notifications(id) ON DELETE SET NULL,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  contract_id UUID REFERENCES public.contracts(id) ON DELETE SET NULL,
  assigned_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  protocol_number TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (category IN ('cotacao', 'sinistro', 'renovacao', 'consorcio_lance', 'cobranca', 'lgpd', 'suporte_geral')),
  priority TEXT NOT NULL DEFAULT 'media' CHECK (priority IN ('baixa', 'media', 'alta', 'urgente')),
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'waiting_customer', 'resolved', 'closed')),
  resolution_notes TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.blog_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  category_tag TEXT NOT NULL,
  read_time_minutes INTEGER NOT NULL DEFAULT 5,
  excerpt TEXT NOT NULL,
  content_markdown TEXT NOT NULL,
  seo_title TEXT NOT NULL,
  seo_description TEXT NOT NULL,
  published BOOLEAN NOT NULL DEFAULT TRUE,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 8. ÍNDICES DE PERFORMANCE, ISOLAMENTO E CONSULTAS ANALÍTICAS
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_profiles_org_role ON public.profiles(organization_id, role_id);
CREATE INDEX IF NOT EXISTS idx_profiles_partner ON public.profiles(partner_id) WHERE partner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_profile ON public.customers(profile_id);
CREATE INDEX IF NOT EXISTS idx_customers_email ON public.customers(LOWER(email));
CREATE INDEX IF NOT EXISTS idx_products_category_status ON public.products(category_id, availability_status, active);
CREATE INDEX IF NOT EXISTS idx_products_partner ON public.products(partner_id);
CREATE INDEX IF NOT EXISTS idx_leads_stage_demo ON public.leads(stage, is_demo, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_partner ON public.leads(partner_id) WHERE partner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_seller ON public.leads(assigned_seller_id) WHERE assigned_seller_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_dedup ON public.leads(dedup_key, product_category_id);
CREATE INDEX IF NOT EXISTS idx_quote_requests_customer ON public.quote_requests(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quote_requests_partner ON public.quote_requests(partner_id) WHERE partner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_proposals_quote ON public.proposals(quote_request_id, status);
CREATE INDEX IF NOT EXISTS idx_proposals_partner ON public.proposals(partner_id, status);
CREATE INDEX IF NOT EXISTS idx_contracts_customer ON public.contracts(customer_id, status);
CREATE INDEX IF NOT EXISTS idx_contracts_partner ON public.contracts(partner_id, status);
CREATE INDEX IF NOT EXISTS idx_commissions_status_demo ON public.commissions(status, is_demo, expected_payment_date);
CREATE INDEX IF NOT EXISTS idx_commissions_partner ON public.commissions(partner_id, status);
CREATE INDEX IF NOT EXISTS idx_commissions_seller ON public.commissions(seller_id) WHERE seller_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_commission_installments_comm ON public.commission_installments(commission_id, status);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON public.notifications(recipient_profile_id, read_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_customer ON public.documents(customer_id);
CREATE INDEX IF NOT EXISTS idx_documents_partner ON public.documents(partner_id) WHERE partner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs(entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON public.audit_logs(actor_profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_logs_int ON public.integration_logs(integration_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_renewal_reminders_date ON public.renewal_reminders(remind_at, status);
CREATE INDEX IF NOT EXISTS idx_support_tickets_customer ON public.support_tickets(customer_id, status);

-- Triggers updated_at
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'organizations','auth_users','partners','profiles','customers','sellers',
    'insurers','consortium_administrators','product_categories','products',
    'partner_commission_rules','campaigns','leads','referrals','integrations',
    'quote_requests','proposals','contracts','policy_records','consortium_records',
    'commissions','commission_installments','conversations','renewal_reminders',
    'support_tickets','blog_posts'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_updated_at_%I ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE TRIGGER trg_updated_at_%I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();', tbl, tbl);
  END LOOP;
END $$;
