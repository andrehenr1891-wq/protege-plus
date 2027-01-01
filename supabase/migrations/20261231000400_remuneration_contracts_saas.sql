-- ============================================================================
-- PROTEGE+ — Migration 004: Motor Inteligente de Remuneração, Comissionamento,
-- Contratos Dinâmicos, Repasses, Conciliação, Auditoria Imutável e Planos SaaS
-- Idempotente (segura para PostgreSQL 16 local, Neon e Supabase).
-- ============================================================================

-- 1. NOVAS PERMISSÕES RBAC PARA REMUNERAÇÃO, CONTRATOS, REPASSES E PLANOS SAAS
INSERT INTO public.permissions (code, module, description)
VALUES
  ('remuneration.read', 'remuneration', 'Consultar visão financeira, regras e cálculos de remuneração no próprio escopo'),
  ('remuneration.manage', 'remuneration', 'Configurar modelos A-F, regras comerciais, versões e resolver conflitos do Revenue Engine'),
  ('contracts.manage_templates', 'contracts', 'Criar, versionar, publicar e gerenciar modelos dinâmicos de contratos de adesão'),
  ('contracts.accept', 'contracts', 'Visualizar, baixar e registrar aceite ou recusa eletrônica de contrato próprio'),
  ('payouts.read', 'payouts', 'Consultar contas de recebimento, solicitações e histórico de repasses no próprio escopo'),
  ('payouts.manage', 'payouts', 'Aprovar, agendar, conciliar e gerenciar repasses e contas financeiras'),
  ('saas_plans.manage', 'saas_plans', 'Criar e gerenciar planos de assinatura SaaS, cupons, assinantes e publicação privada'),
  ('financial_audit.read', 'financial_audit', 'Consultar e exportar trilha de auditoria financeira imutável')
ON CONFLICT (code) DO UPDATE SET module = EXCLUDED.module, description = EXCLUDED.description;

WITH mapping(role_code, perm_code) AS (
  VALUES
    ('super_admin', 'remuneration.read'), ('super_admin', 'remuneration.manage'),
    ('super_admin', 'contracts.manage_templates'), ('super_admin', 'contracts.accept'),
    ('super_admin', 'payouts.read'), ('super_admin', 'payouts.manage'),
    ('super_admin', 'saas_plans.manage'), ('super_admin', 'financial_audit.read'),
    ('admin', 'remuneration.read'), ('admin', 'remuneration.manage'),
    ('admin', 'contracts.manage_templates'), ('admin', 'contracts.accept'),
    ('admin', 'payouts.read'), ('admin', 'payouts.manage'),
    ('admin', 'saas_plans.manage'), ('admin', 'financial_audit.read'),
    ('finance', 'remuneration.read'), ('finance', 'payouts.read'), ('finance', 'payouts.manage'),
    ('finance', 'financial_audit.read'),
    ('commercial_manager', 'remuneration.read'),
    ('partner_admin', 'remuneration.read'), ('partner_admin', 'contracts.accept'), ('partner_admin', 'payouts.read'),
    ('partner_agent', 'remuneration.read'), ('partner_agent', 'contracts.accept'),
    ('broker_susep', 'remuneration.read'), ('broker_susep', 'contracts.accept'), ('broker_susep', 'payouts.read'),
    ('seller', 'remuneration.read'), ('seller', 'contracts.accept'), ('seller', 'payouts.read')
)
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM mapping m
JOIN public.roles r ON r.code = m.role_code
JOIN public.permissions p ON p.code = m.perm_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- 2. MODELOS DE REMUNERAÇÃO (MODELOS A..F — Seção 3)
CREATE TABLE IF NOT EXISTS public.remuneration_models (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK (code IN (
    'percent_received_remuneration', -- Modelo A
    'fixed_per_operation',           -- Modelo B
    'percent_on_sale',               -- Modelo C
    'monthly_license',               -- Modelo D
    'hybrid',                        -- Modelo E
    'custom_agreement'               -- Modelo F
  )),
  model_letter TEXT NOT NULL CHECK (model_letter IN ('A', 'B', 'C', 'D', 'E', 'F')),
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  allowed_calculation_bases TEXT[] NOT NULL DEFAULT ARRAY['distributor_remuneration']::TEXT[],
  requires_receipt_before_available BOOLEAN NOT NULL DEFAULT TRUE,
  legal_compliance_notes TEXT,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, code)
);

-- 3. CONFIGURAÇÕES GERAIS DE MONETIZAÇÃO, PAGAMENTOS E PUBLICAÇÃO SAAS (Submenu 19 & Seção 9/10)
CREATE TABLE IF NOT EXISTS public.monetization_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL UNIQUE REFERENCES public.organizations(id) ON DELETE RESTRICT,
  payout_calendar TEXT NOT NULL DEFAULT 'Dia 05 e Dia 20 de cada mês',
  min_payout_cents BIGINT NOT NULL DEFAULT 10000 CHECK (min_payout_cents >= 0),
  processing_days INTEGER NOT NULL DEFAULT 3 CHECK (processing_days >= 0),
  allowed_payment_methods TEXT[] NOT NULL DEFAULT ARRAY['pix', 'ted']::TEXT[],
  auto_approval_limit_cents BIGINT NOT NULL DEFAULT 0 CHECK (auto_approval_limit_cents >= 0),
  max_single_payout_cents BIGINT NOT NULL DEFAULT 50000000 CHECK (max_single_payout_cents > 0),
  require_titularity_validation BOOLEAN NOT NULL DEFAULT TRUE,
  require_active_contract_for_ops BOOLEAN NOT NULL DEFAULT TRUE,
  block_on_rule_conflict BOOLEAN NOT NULL DEFAULT TRUE,
  saas_publication_mode TEXT NOT NULL DEFAULT 'in_preparation' CHECK (saas_publication_mode IN (
    'in_preparation',
    'admin_only',
    'invited_clients',
    'published'
  )),
  payment_gateway_provider TEXT NOT NULL DEFAULT 'none' CHECK (payment_gateway_provider IN ('none', 'stripe', 'mercado_pago', 'asaas', 'bank_manual')),
  updated_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. PARTICIPANTES DE REMUNERAÇÃO (FLUXO DE ADESÃO EM 6 ETAPAS — Seção 5)
CREATE TABLE IF NOT EXISTS public.remuneration_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  participant_category TEXT NOT NULL CHECK (participant_category IN (
    'seguradora',
    'administradora_consorcio',
    'corretora',
    'corretor',
    'fornecedor',
    'parceiro_comercial',
    'representante',
    'correspondente'
  )),
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  legal_name TEXT NOT NULL,
  trade_name TEXT,
  cpf_cnpj TEXT NOT NULL,
  responsible_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  products_offered TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  professional_registry TEXT,
  registry_type TEXT,
  documents_submitted JSONB NOT NULL DEFAULT '[]'::jsonb,
  onboarding_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (onboarding_status IN (
    'pending_review',
    'approved_awaiting_contract',
    'active',
    'rejected',
    'suspended'
  )),
  review_notes TEXT,
  reviewed_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  activated_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. REGRAS INTELIGENTES DE REMUNERAÇÃO E VERSIONAMENTO IMUTÁVEL (Seção 4)
CREATE TABLE IF NOT EXISTS public.remuneration_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  description TEXT,
  rule_scope TEXT NOT NULL DEFAULT 'category' CHECK (rule_scope IN (
    'participant', -- Precedência 1 (mais específica)
    'partner',     -- Precedência 2
    'product',     -- Precedência 3
    'category'     -- Precedência 4 (regra geral)
  )),
  participant_category TEXT CHECK (participant_category IS NULL OR participant_category IN (
    'seguradora',
    'administradora_consorcio',
    'corretora',
    'corretor',
    'fornecedor',
    'parceiro_comercial',
    'representante',
    'correspondente'
  )),
  participant_id UUID REFERENCES public.remuneration_participants(id) ON DELETE SET NULL,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  broker_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  product_category_id UUID REFERENCES public.product_categories(id) ON DELETE SET NULL,
  operation_type TEXT NOT NULL DEFAULT 'all' CHECK (operation_type IN (
    'all',
    'seguro_novo',
    'renovacao_seguro',
    'consorcio',
    'financiamento',
    'credito',
    'assistencia',
    'licenca_tecnologica'
  )),
  acquisition_channel TEXT NOT NULL DEFAULT 'all',
  model_code TEXT NOT NULL CHECK (model_code IN (
    'percent_received_remuneration',
    'fixed_per_operation',
    'percent_on_sale',
    'monthly_license',
    'hybrid',
    'custom_agreement'
  )),
  calculation_base TEXT NOT NULL DEFAULT 'distributor_remuneration' CHECK (calculation_base IN (
    'distributor_remuneration', -- Remuneração efetivamente recebida pelo distribuidor/parceiro
    'authorized_contract_base', -- Base contratualmente autorizada
    'insurance_premium',        -- Prêmio líquido do seguro (quando autorizado)
    'consortium_credit',        -- Carta de crédito (somente quando autorizado explicitamente)
    'sale_total',               -- Valor total da operação (quando juridicamente permitido)
    'fixed_fee'                 -- Tarifa fixa independente de valor
  )),
  percentage_rate NUMERIC(8,4) CHECK (percentage_rate IS NULL OR (percentage_rate >= 0 AND percentage_rate <= 100)),
  fixed_amount_cents BIGINT CHECK (fixed_amount_cents IS NULL OR fixed_amount_cents >= 0),
  hybrid_fixed_cents BIGINT CHECK (hybrid_fixed_cents IS NULL OR hybrid_fixed_cents >= 0),
  hybrid_percentage_rate NUMERIC(8,4) CHECK (hybrid_percentage_rate IS NULL OR (hybrid_percentage_rate >= 0 AND hybrid_percentage_rate <= 100)),
  periodicity TEXT NOT NULL DEFAULT 'per_operation' CHECK (periodicity IN ('per_operation', 'monthly', 'annual', 'installment')),
  valid_from DATE NOT NULL DEFAULT CURRENT_DATE,
  valid_until DATE,
  priority_order INTEGER NOT NULL DEFAULT 100,
  incidence_conditions TEXT,
  cancellation_conditions TEXT,
  clawback_rules TEXT,
  payment_terms TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  current_version INTEGER NOT NULL DEFAULT 1,
  created_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.remuneration_rule_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id UUID NOT NULL REFERENCES public.remuneration_rules(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL,
  snapshot JSONB NOT NULL,
  change_reason TEXT NOT NULL,
  changed_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (rule_id, version_number)
);

-- 6. CONTRATOS DINÂMICOS, VERSÕES, ACEITES ELETRÔNICOS E DOCUMENTOS (Seções 5 e 8)
CREATE TABLE IF NOT EXISTS public.contract_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  participant_category TEXT NOT NULL CHECK (participant_category IN (
    'seguradora',
    'administradora_consorcio',
    'corretora',
    'corretor',
    'fornecedor',
    'parceiro_comercial',
    'representante',
    'correspondente',
    'geral'
  )),
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  default_rule_id UUID REFERENCES public.remuneration_rules(id) ON DELETE SET NULL,
  clauses JSONB NOT NULL DEFAULT '[]'::jsonb,
  legal_review_status TEXT NOT NULL DEFAULT 'pending_legal_review' CHECK (legal_review_status IN (
    'pending_legal_review',
    'reviewed_for_homologation',
    'approved_by_counsel'
  )),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'suspended')),
  current_version INTEGER NOT NULL DEFAULT 1,
  validity_months INTEGER NOT NULL DEFAULT 12 CHECK (validity_months >= 1),
  created_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, code)
);

CREATE TABLE IF NOT EXISTS public.contract_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id UUID NOT NULL REFERENCES public.contract_templates(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  clauses JSONB NOT NULL,
  rendered_template_body TEXT NOT NULL,
  remuneration_terms_summary TEXT NOT NULL,
  change_summary TEXT NOT NULL DEFAULT 'Versão inicial',
  document_sha256 TEXT NOT NULL,
  requires_reacceptance BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_until TIMESTAMPTZ,
  published_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (template_id, version_number)
);

CREATE TABLE IF NOT EXISTS public.partner_contracts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  contract_code TEXT NOT NULL UNIQUE,
  participant_id UUID NOT NULL REFERENCES public.remuneration_participants(id) ON DELETE RESTRICT,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  template_id UUID NOT NULL REFERENCES public.contract_templates(id) ON DELETE RESTRICT,
  contract_version_id UUID NOT NULL REFERENCES public.contract_versions(id) ON DELETE RESTRICT,
  linked_rule_id UUID REFERENCES public.remuneration_rules(id) ON DELETE SET NULL,
  linked_rule_version_id UUID REFERENCES public.remuneration_rule_versions(id) ON DELETE SET NULL,
  rendered_body TEXT NOT NULL,
  document_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_acceptance' CHECK (status IN (
    'draft',
    'pending_acceptance',
    'active',
    'reacceptance_required',
    'rejected',
    'expired',
    'revoked'
  )),
  valid_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  rejected_at TIMESTAMPTZ,
  rejection_reason TEXT,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.contract_acceptances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  partner_contract_id UUID NOT NULL REFERENCES public.partner_contracts(id) ON DELETE RESTRICT,
  contract_version_id UUID NOT NULL REFERENCES public.contract_versions(id) ON DELETE RESTRICT,
  participant_id UUID NOT NULL REFERENCES public.remuneration_participants(id) ON DELETE RESTRICT,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  accepted_by_profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('accepted', 'rejected')),
  read_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  agreement_declared BOOLEAN NOT NULL DEFAULT FALSE,
  document_sha256 TEXT NOT NULL,
  auth_method TEXT NOT NULL DEFAULT 'session_password_reauth',
  auth_evidence_hash TEXT NOT NULL,
  signature_method TEXT NOT NULL DEFAULT 'electronic_clickwrap_reauth',
  external_signature_provider TEXT,
  external_signature_id TEXT,
  rejection_reason TEXT,
  ip_address TEXT,
  user_agent TEXT,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.contract_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  partner_contract_id UUID NOT NULL REFERENCES public.partner_contracts(id) ON DELETE CASCADE,
  contract_version_id UUID NOT NULL REFERENCES public.contract_versions(id) ON DELETE RESTRICT,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/pdf',
  file_size_bytes BIGINT NOT NULL,
  document_sha256 TEXT NOT NULL,
  pdf_content BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. REVENUE ENGINE — CÁLCULOS, TRANSAÇÕES E AJUSTES (Seção 6)
CREATE TABLE IF NOT EXISTS public.remuneration_calculations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  operation_key TEXT NOT NULL UNIQUE, -- Garante idempotência absoluta por operação
  contract_id UUID REFERENCES public.contracts(id) ON DELETE SET NULL,
  proposal_id UUID REFERENCES public.proposals(id) ON DELETE SET NULL,
  quote_request_id UUID REFERENCES public.quote_requests(id) ON DELETE SET NULL,
  participant_id UUID REFERENCES public.remuneration_participants(id) ON DELETE SET NULL,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  broker_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  product_category_id UUID REFERENCES public.product_categories(id) ON DELETE SET NULL,
  operation_type TEXT NOT NULL DEFAULT 'seguro_novo',
  acquisition_channel TEXT NOT NULL DEFAULT 'organico',
  rule_id UUID REFERENCES public.remuneration_rules(id) ON DELETE RESTRICT,
  rule_version_id UUID REFERENCES public.remuneration_rule_versions(id) ON DELETE RESTRICT,
  partner_contract_id UUID REFERENCES public.partner_contracts(id) ON DELETE RESTRICT,
  contract_version_id UUID REFERENCES public.contract_versions(id) ON DELETE RESTRICT,
  contract_acceptance_id UUID REFERENCES public.contract_acceptances(id) ON DELETE SET NULL,
  model_code TEXT NOT NULL,
  calculation_base TEXT NOT NULL,
  sale_total_cents BIGINT NOT NULL DEFAULT 0,
  premium_cents BIGINT NOT NULL DEFAULT 0,
  consortium_credit_cents BIGINT NOT NULL DEFAULT 0,
  distributor_remuneration_cents BIGINT NOT NULL DEFAULT 0,
  authorized_base_cents BIGINT NOT NULL DEFAULT 0,
  platform_amount_cents BIGINT NOT NULL DEFAULT 0,
  participant_amount_cents BIGINT NOT NULL DEFAULT 0,
  received_amount_cents BIGINT NOT NULL DEFAULT 0,
  paid_amount_cents BIGINT NOT NULL DEFAULT 0,
  reversed_amount_cents BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'BRL',
  formula_expression TEXT NOT NULL,
  formula_inputs JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'calculada' CHECK (status IN (
    'prevista',
    'calculada',
    'aprovada',
    'faturada',
    'recebida',
    'disponivel',
    'paga',
    'estornada',
    'conflict_blocked'
  )),
  conflict_details JSONB,
  invoiced_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ,
  available_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  reversed_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.remuneration_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  calculation_id UUID NOT NULL REFERENCES public.remuneration_calculations(id) ON DELETE RESTRICT,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN (
    'accrual',
    'approval',
    'invoice',
    'partial_receipt',
    'full_receipt',
    'release_available',
    'payout_settlement',
    'partial_clawback',
    'full_clawback',
    'cancellation',
    'manual_adjustment'
  )),
  amount_cents BIGINT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('credit', 'debit')),
  reference_code TEXT,
  notes TEXT,
  actor_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.remuneration_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  calculation_id UUID NOT NULL REFERENCES public.remuneration_calculations(id) ON DELETE RESTRICT,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  adjustment_type TEXT NOT NULL CHECK (adjustment_type IN (
    'cancellation',
    'clawback',
    'divergence',
    'partial_refund',
    'bonus_correction',
    'manual_override'
  )),
  delta_platform_cents BIGINT NOT NULL DEFAULT 0,
  delta_participant_cents BIGINT NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('pending_approval', 'applied', 'rejected')),
  requested_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. CONTAS FINANCEIRAS, REPASSES, PAGAMENTOS E CONCILIAÇÃO (Seção 9)
CREATE TABLE IF NOT EXISTS public.financial_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  participant_id UUID REFERENCES public.remuneration_participants(id) ON DELETE SET NULL,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  owner_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  holder_name TEXT NOT NULL,
  holder_cpf_cnpj TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'pix' CHECK (account_type IN ('pix', 'corrente', 'poupanca', 'pagamento')),
  pix_key_type TEXT CHECK (pix_key_type IS NULL OR pix_key_type IN ('cpf', 'cnpj', 'email', 'telefone', 'aleatoria')),
  pix_key_masked TEXT,
  bank_code TEXT,
  bank_name TEXT,
  branch_masked TEXT,
  account_number_masked TEXT,
  encrypted_account_payload TEXT, -- AES-256-GCM no backend
  titularity_status TEXT NOT NULL DEFAULT 'pending' CHECK (titularity_status IN ('pending', 'verified', 'rejected')),
  titularity_notes TEXT,
  verified_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  is_default BOOLEAN NOT NULL DEFAULT TRUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.payout_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  request_code TEXT NOT NULL UNIQUE,
  participant_id UUID REFERENCES public.remuneration_participants(id) ON DELETE SET NULL,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  requester_profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  financial_account_id UUID NOT NULL REFERENCES public.financial_accounts(id) ON DELETE RESTRICT,
  calculation_ids UUID[] NOT NULL DEFAULT '{}'::UUID[],
  requested_amount_cents BIGINT NOT NULL CHECK (requested_amount_cents > 0),
  payment_method TEXT NOT NULL DEFAULT 'pix' CHECK (payment_method IN ('pix', 'ted', 'boleto', 'gateway_transfer')),
  scheduled_for DATE,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN (
    'requested',
    'approved',
    'scheduled',
    'processing',
    'paid',
    'failed',
    'reversed',
    'rejected'
  )),
  approved_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  rejection_or_failure_reason TEXT,
  receipt_reference TEXT,
  paid_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.payout_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  payout_request_id UUID NOT NULL REFERENCES public.payout_requests(id) ON DELETE CASCADE,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  provider_name TEXT NOT NULL DEFAULT 'manual_bank_reconciliation',
  external_transfer_id TEXT,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  status TEXT NOT NULL DEFAULT 'awaiting_confirmation' CHECK (status IN (
    'awaiting_confirmation',
    'confirmed',
    'failed',
    'reversed'
  )),
  receipt_notes TEXT,
  provider_response JSONB NOT NULL DEFAULT '{}'::jsonb,
  executed_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.payout_reconciliations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  payout_request_id UUID NOT NULL REFERENCES public.payout_requests(id) ON DELETE RESTRICT,
  payout_transaction_id UUID REFERENCES public.payout_transactions(id) ON DELETE SET NULL,
  partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.sellers(id) ON DELETE SET NULL,
  bank_reference TEXT NOT NULL,
  statement_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expected_amount_cents BIGINT NOT NULL,
  reconciled_amount_cents BIGINT NOT NULL,
  divergence_cents BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'reconciled' CHECK (status IN ('reconciled', 'divergent', 'reversed')),
  notes TEXT,
  reconciled_by_profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reconciled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. PLANOS DE ASSINATURA SAAS PRIVADOS & BILLING GATEWAY (Seção 10 — Invisível no público)
CREATE TABLE IF NOT EXISTS public.subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  internal_description TEXT NOT NULL DEFAULT '',
  monthly_price_cents BIGINT NOT NULL DEFAULT 0 CHECK (monthly_price_cents >= 0),
  annual_price_cents BIGINT NOT NULL DEFAULT 0 CHECK (annual_price_cents >= 0),
  trial_days INTEGER NOT NULL DEFAULT 14 CHECK (trial_days >= 0),
  max_users INTEGER NOT NULL DEFAULT 5 CHECK (max_users >= 1),
  max_quotes_monthly INTEGER NOT NULL DEFAULT 250 CHECK (max_quotes_monthly >= 0),
  max_partners INTEGER NOT NULL DEFAULT 10 CHECK (max_partners >= 0),
  max_storage_mb INTEGER NOT NULL DEFAULT 1024 CHECK (max_storage_mb >= 10),
  additional_resources JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  launch_date DATE,
  is_custom BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 10,
  created_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, slug)
);

CREATE TABLE IF NOT EXISTS public.subscription_features (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES public.subscription_plans(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  feature_key TEXT NOT NULL,
  feature_label TEXT NOT NULL,
  is_included BOOLEAN NOT NULL DEFAULT TRUE,
  limit_value TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plan_id, feature_key)
);

CREATE TABLE IF NOT EXISTS public.subscription_coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  description TEXT,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed_cents')),
  discount_value NUMERIC(10,2) NOT NULL CHECK (discount_value > 0),
  valid_until DATE,
  max_redemptions INTEGER,
  redemptions_count INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, code)
);

CREATE TABLE IF NOT EXISTS public.subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  subscriber_organization_name TEXT NOT NULL,
  subscriber_cnpj TEXT,
  subscriber_email TEXT NOT NULL,
  plan_id UUID NOT NULL REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,
  coupon_id UUID REFERENCES public.subscription_coupons(id) ON DELETE SET NULL,
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'annual')),
  discount_cents BIGINT NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  effective_amount_cents BIGINT NOT NULL DEFAULT 0 CHECK (effective_amount_cents >= 0),
  status TEXT NOT NULL DEFAULT 'trialing' CHECK (status IN (
    'trialing',
    'active',
    'past_due',
    'suspended',
    'cancelled'
  )),
  gateway_provider TEXT NOT NULL DEFAULT 'none' CHECK (gateway_provider IN ('none', 'stripe', 'mercado_pago')),
  external_subscription_id TEXT,
  trial_ends_at TIMESTAMPTZ,
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '30 days',
  auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
  usage_users INTEGER NOT NULL DEFAULT 1,
  usage_quotes_month INTEGER NOT NULL DEFAULT 0,
  usage_partners INTEGER NOT NULL DEFAULT 0,
  usage_storage_mb INTEGER NOT NULL DEFAULT 0,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.subscription_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  subscription_id UUID NOT NULL REFERENCES public.subscriptions(id) ON DELETE CASCADE,
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'BRL',
  billing_cycle TEXT NOT NULL DEFAULT 'monthly',
  status TEXT NOT NULL DEFAULT 'awaiting_gateway' CHECK (status IN (
    'awaiting_gateway',
    'pending',
    'paid',
    'failed',
    'refunded',
    'cancelled'
  )),
  gateway_provider TEXT NOT NULL DEFAULT 'none',
  external_payment_id TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_retry_at TIMESTAMPTZ,
  failure_reason TEXT,
  due_date DATE NOT NULL DEFAULT CURRENT_DATE,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.billing_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  subscription_id UUID REFERENCES public.subscriptions(id) ON DELETE SET NULL,
  gateway_provider TEXT NOT NULL CHECK (gateway_provider IN ('stripe', 'mercado_pago', 'manual', 'system')),
  external_event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  processed BOOLEAN NOT NULL DEFAULT FALSE,
  processing_notes TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

-- 10. AUDITORIA FINANCEIRA IMUTÁVEL COM CADEIA SHA-256 (Seção 12)
CREATE TABLE IF NOT EXISTS public.financial_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  actor_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  previous_state JSONB,
  new_state JSONB,
  reason TEXT,
  related_contract_id UUID REFERENCES public.partner_contracts(id) ON DELETE SET NULL,
  affected_participant_id UUID REFERENCES public.remuneration_participants(id) ON DELETE SET NULL,
  related_operation_id TEXT,
  approval_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ip_address TEXT,
  previous_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.prevent_financial_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'financial_audit_logs_immutable: alterações ou exclusões são proibidas na trilha de auditoria financeira';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_financial_audit_immutable ON public.financial_audit_logs;
CREATE TRIGGER trg_financial_audit_immutable
  BEFORE UPDATE OR DELETE ON public.financial_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_audit_mutation();

-- 11. TRIGGERS updated_at & ÍNDICES DE PERFORMANCE E INTEGRIDADE
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'remuneration_models',
    'monetization_settings',
    'remuneration_participants',
    'remuneration_rules',
    'contract_templates',
    'partner_contracts',
    'remuneration_calculations',
    'financial_accounts',
    'payout_requests',
    'subscription_plans',
    'subscriptions',
    'subscription_payments'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_updated_at_%I ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE TRIGGER trg_updated_at_%I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();', tbl, tbl);
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_rem_rules_lookup ON public.remuneration_rules(organization_id, status, rule_scope, valid_from, valid_until);
CREATE INDEX IF NOT EXISTS idx_rem_rules_partner ON public.remuneration_rules(partner_id) WHERE partner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rem_rules_product ON public.remuneration_rules(product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rem_participants_org_status ON public.remuneration_participants(organization_id, onboarding_status);
CREATE INDEX IF NOT EXISTS idx_rem_participants_partner ON public.remuneration_participants(partner_id) WHERE partner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_partner_contracts_participant ON public.partner_contracts(participant_id, status, valid_until);
CREATE INDEX IF NOT EXISTS idx_partner_contracts_partner ON public.partner_contracts(partner_id, status) WHERE partner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rem_calc_status ON public.remuneration_calculations(organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rem_calc_partner ON public.remuneration_calculations(partner_id, status) WHERE partner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rem_calc_seller ON public.remuneration_calculations(seller_id, status) WHERE seller_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rem_tx_calc ON public.remuneration_transactions(calculation_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_payout_requests_status ON public.payout_requests(organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscriptions_org_status ON public.subscriptions(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_fin_audit_org_time ON public.financial_audit_logs(organization_id, created_at DESC);

-- 12. FORCE ROW LEVEL SECURITY ESTRITO (ZERO VAZAMENTO PÚBLICO OU ENTRE PARCEIROS/CORRETORES)
CREATE OR REPLACE FUNCTION public.app_is_finance_admin()
RETURNS BOOLEAN AS $$
  SELECT public.app_current_role() IN ('super_admin', 'admin', 'finance', 'system');
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION public.app_is_super_or_admin()
RETURNS BOOLEAN AS $$
  SELECT public.app_current_role() IN ('super_admin', 'admin', 'system');
$$ LANGUAGE sql STABLE;

-- Tabelas exclusivamente administrativas (nunca visíveis ao público/cliente)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'remuneration_models',
    'monetization_settings',
    'remuneration_rule_versions',
    'contract_templates',
    'contract_versions',
    'subscription_plans',
    'subscription_features',
    'subscription_coupons',
    'subscriptions',
    'subscription_payments',
    'billing_events',
    'financial_audit_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_admin_policy ON public.%I;', tbl, tbl);
    IF tbl = 'billing_events' THEN
      EXECUTE format(
        'CREATE POLICY %I_admin_policy ON public.%I FOR ALL USING (public.app_current_role() = ''system'' OR (public.app_same_org(organization_id) AND public.app_is_finance_admin())) WITH CHECK (public.app_current_role() = ''system'' OR (public.app_same_org(organization_id) AND public.app_is_super_or_admin()));',
        tbl, tbl
      );
    ELSE
      EXECUTE format(
        'CREATE POLICY %I_admin_policy ON public.%I FOR ALL USING (public.app_same_org(organization_id) AND public.app_is_finance_admin()) WITH CHECK (public.app_same_org(organization_id) AND public.app_is_finance_admin());',
        tbl, tbl
      );
    END IF;
  END LOOP;
END $$;

-- Participantes (parceiros/corretores) podem ler apenas a versão contratual vinculada ao próprio contrato (via RLS de partner_contracts)
DROP POLICY IF EXISTS contract_versions_assigned_select ON public.contract_versions;
CREATE POLICY contract_versions_assigned_select ON public.contract_versions
  FOR SELECT USING (
    public.app_same_org(organization_id)
    AND EXISTS (
      SELECT 1 FROM public.partner_contracts pc
      WHERE pc.contract_version_id = contract_versions.id
    )
  );

-- remuneration_participants: admin/finance vê toda a org; parceiro vê apenas o próprio; corretor vê apenas o próprio
ALTER TABLE public.remuneration_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remuneration_participants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rem_participants_policy ON public.remuneration_participants;
CREATE POLICY rem_participants_policy ON public.remuneration_participants
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('broker_susep', 'seller') AND (seller_id = public.app_current_seller_id() OR profile_id = public.app_current_user_id()))
      OR profile_id = public.app_current_user_id()
    )
  )
  WITH CHECK (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR public.app_current_role() IN ('partner_admin', 'broker_susep', 'seller', 'system')
    )
  );

-- remuneration_rules: parceiro vê SOMENTE suas regras específicas (nunca de outro parceiro); corretor vê apenas as suas
ALTER TABLE public.remuneration_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remuneration_rules FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rem_rules_select ON public.remuneration_rules;
CREATE POLICY rem_rules_select ON public.remuneration_rules
  FOR SELECT USING (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('broker_susep', 'seller') AND (seller_id = public.app_current_seller_id() OR broker_profile_id = public.app_current_user_id()))
    )
  );
DROP POLICY IF EXISTS rem_rules_write ON public.remuneration_rules;
CREATE POLICY rem_rules_write ON public.remuneration_rules
  FOR ALL USING (public.app_same_org(organization_id) AND public.app_is_super_or_admin())
  WITH CHECK (public.app_same_org(organization_id) AND public.app_is_super_or_admin());

-- partner_contracts, contract_acceptances, contract_documents: estritamente isolados por parceiro/corretor/titular
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['partner_contracts', 'contract_acceptances', 'contract_documents'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_isolation ON public.%I;', tbl, tbl);
    IF tbl = 'contract_acceptances' THEN
      EXECUTE format(
        'CREATE POLICY %I_isolation ON public.%I FOR ALL USING (
          public.app_same_org(organization_id) AND (
            public.app_is_finance_admin()
            OR (public.app_current_role() IN (''partner_admin'', ''partner_agent'') AND partner_id = public.app_current_partner_id())
            OR (public.app_current_role() IN (''broker_susep'', ''seller'') AND (seller_id = public.app_current_seller_id() OR accepted_by_profile_id = public.app_current_user_id()))
          )
        ) WITH CHECK (
          public.app_same_org(organization_id) AND (
            public.app_is_finance_admin()
            OR (public.app_current_role() IN (''partner_admin'', ''partner_agent'') AND partner_id = public.app_current_partner_id())
            OR (public.app_current_role() IN (''broker_susep'', ''seller'') AND accepted_by_profile_id = public.app_current_user_id())
          )
        );',
        tbl, tbl
      );
    ELSE
      EXECUTE format(
        'CREATE POLICY %I_isolation ON public.%I FOR ALL USING (
          public.app_same_org(organization_id) AND (
            public.app_is_finance_admin()
            OR (public.app_current_role() IN (''partner_admin'', ''partner_agent'') AND partner_id = public.app_current_partner_id())
            OR (public.app_current_role() IN (''broker_susep'', ''seller'') AND (seller_id = public.app_current_seller_id() OR profile_id = public.app_current_user_id()))
          )
        ) WITH CHECK (
          public.app_same_org(organization_id) AND (
            public.app_is_finance_admin()
            OR (public.app_current_role() IN (''partner_admin'', ''partner_agent'') AND partner_id = public.app_current_partner_id())
            OR (public.app_current_role() IN (''broker_susep'', ''seller'') AND (seller_id = public.app_current_seller_id() OR profile_id = public.app_current_user_id()))
          )
        );',
        tbl, tbl
      );
    END IF;
  END LOOP;
END $$;

-- remuneration_calculations, remuneration_transactions, remuneration_adjustments: isolamento total
ALTER TABLE public.remuneration_calculations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remuneration_calculations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rem_calc_isolation ON public.remuneration_calculations;
CREATE POLICY rem_calc_isolation ON public.remuneration_calculations
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('broker_susep', 'seller') AND (seller_id = public.app_current_seller_id() OR broker_profile_id = public.app_current_user_id()))
    )
  )
  WITH CHECK (public.app_same_org(organization_id) AND public.app_is_finance_admin());

ALTER TABLE public.remuneration_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remuneration_transactions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rem_tx_isolation ON public.remuneration_transactions;
CREATE POLICY rem_tx_isolation ON public.remuneration_transactions
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('broker_susep', 'seller') AND (seller_id = public.app_current_seller_id() OR profile_id = public.app_current_user_id()))
    )
  )
  WITH CHECK (public.app_same_org(organization_id) AND public.app_is_finance_admin());

ALTER TABLE public.remuneration_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remuneration_adjustments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rem_adj_isolation ON public.remuneration_adjustments;
CREATE POLICY rem_adj_isolation ON public.remuneration_adjustments
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('broker_susep', 'seller') AND seller_id = public.app_current_seller_id())
    )
  )
  WITH CHECK (public.app_same_org(organization_id) AND public.app_is_finance_admin());

-- financial_accounts, payout_requests, payout_transactions, payout_reconciliations: isolamento total
ALTER TABLE public.financial_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_accounts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fin_accounts_isolation ON public.financial_accounts;
CREATE POLICY fin_accounts_isolation ON public.financial_accounts
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('broker_susep', 'seller') AND (seller_id = public.app_current_seller_id() OR owner_profile_id = public.app_current_user_id()))
    )
  )
  WITH CHECK (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('broker_susep', 'seller') AND (seller_id = public.app_current_seller_id() OR owner_profile_id = public.app_current_user_id()))
    )
  );

ALTER TABLE public.payout_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payout_req_isolation ON public.payout_requests;
CREATE POLICY payout_req_isolation ON public.payout_requests
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('broker_susep', 'seller') AND (seller_id = public.app_current_seller_id() OR requester_profile_id = public.app_current_user_id()))
    )
  )
  WITH CHECK (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('broker_susep', 'seller') AND requester_profile_id = public.app_current_user_id())
    )
  );

ALTER TABLE public.payout_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_transactions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payout_tx_isolation ON public.payout_transactions;
CREATE POLICY payout_tx_isolation ON public.payout_transactions
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('broker_susep', 'seller') AND seller_id = public.app_current_seller_id())
    )
  )
  WITH CHECK (public.app_same_org(organization_id) AND public.app_is_finance_admin());

ALTER TABLE public.payout_reconciliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_reconciliations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payout_rec_isolation ON public.payout_reconciliations;
CREATE POLICY payout_rec_isolation ON public.payout_reconciliations
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_finance_admin()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('broker_susep', 'seller') AND seller_id = public.app_current_seller_id())
    )
  )
  WITH CHECK (public.app_same_org(organization_id) AND public.app_is_finance_admin());

-- 13. SEED INICIAL IDEMPOTENTE DOS 6 MODELOS (A-F), CONFIGURAÇÃO PRIVADA E MINUTAS-BASE
DO $$
DECLARE
  org_rec RECORD;
  tpl_partner_id UUID;
  tpl_broker_id UUID;
  plan_rec RECORD;
BEGIN
  FOR org_rec IN SELECT id FROM public.organizations LOOP
    INSERT INTO public.monetization_settings (organization_id, saas_publication_mode)
    VALUES (org_rec.id, 'in_preparation')
    ON CONFLICT (organization_id) DO NOTHING;

    INSERT INTO public.remuneration_models (
      organization_id, code, model_letter, name, description,
      allowed_calculation_bases, requires_receipt_before_available, legal_compliance_notes
    )
    VALUES
      (
        org_rec.id, 'percent_received_remuneration', 'A',
        'Modelo A — Percentual sobre Remuneração Recebida',
        'Percentual contratualmente acordado sobre a remuneração efetivamente recebida pelo participante responsável pela operação, sem disponibilizar valores ainda não recebidos.',
        ARRAY['distributor_remuneration', 'authorized_contract_base']::TEXT[],
        TRUE,
        'Aplicável apenas quando juridicamente permitido e mediante contrato aceito; exige confirmação de recebimento antes de liberação para saldo disponível.'
      ),
      (
        org_rec.id, 'fixed_per_operation', 'B',
        'Modelo B — Valor Fixo por Operação',
        'Valor fixo em reais (BRL) por operação comercial efetivamente confirmada pelo fornecedor.',
        ARRAY['fixed_fee', 'authorized_contract_base']::TEXT[],
        FALSE,
        'Remuneração tecnológica por operação concluída; independe do prêmio ou carta de crédito.'
      ),
      (
        org_rec.id, 'percent_on_sale', 'C',
        'Modelo C — Percentual sobre Venda (Base Autorizada)',
        'Percentual incidente exclusivamente sobre a base de cálculo contratualmente autorizada (diferenciando valor total, prêmio, carta de crédito e remuneração do distribuidor).',
        ARRAY['authorized_contract_base', 'insurance_premium', 'consortium_credit', 'sale_total', 'distributor_remuneration']::TEXT[],
        TRUE,
        'Nunca utiliza automaticamente o valor total de apólice ou carta de crédito sem base expressamente selecionada e autorizada em contrato.'
      ),
      (
        org_rec.id, 'monthly_license', 'D',
        'Modelo D — Mensalidade ou Licença Tecnológica',
        'Valor recorrente mensal ou anual por licenciamento de software, ferramentas avançadas e integrações.',
        ARRAY['fixed_fee']::TEXT[],
        FALSE,
        'Prestação de serviços de tecnologia / SaaS sob contrato bilateral e emissão fiscal correspondente.'
      ),
      (
        org_rec.id, 'hybrid', 'E',
        'Modelo E — Modelo Híbrido',
        'Combinação configurável de parcela fixa/tarifa operacional e componente percentual sobre base autorizada, com trava anti-duplicidade.',
        ARRAY['distributor_remuneration', 'authorized_contract_base', 'insurance_premium', 'sale_total']::TEXT[],
        TRUE,
        'Verificação automática para evitar cobrança duplicada ou incompatibilidade contratual.'
      ),
      (
        org_rec.id, 'custom_agreement', 'F',
        'Modelo F — Remuneração Personalizada',
        'Acordo bilateral específico por empresa, seguradora, administradora, corretora ou corretor.',
        ARRAY['distributor_remuneration', 'authorized_contract_base', 'fixed_fee', 'insurance_premium', 'consortium_credit', 'sale_total']::TEXT[],
        TRUE,
        'Precedência máxima quando vinculado ao participante ou parceiro com contrato assinado e vigente.'
      )
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- Templates contratuais dinâmicos iniciais (com as 18 cláusulas obrigatórias + aviso de revisão jurídica)
    INSERT INTO public.contract_templates (
      organization_id, code, title, participant_category, clauses, legal_review_status, status, validity_months
    )
    VALUES
      (
        org_rec.id,
        'contrato-adesao-parceiro-v1',
        'Contrato de Adesão Comercial e Serviços Tecnológicos — Parceiros e Fornecedores',
        'parceiro_comercial',
        '[
          {"number":"1","title":"Identificação das Partes","body":"CONTRATADA: PROTEGE+ Tecnologia e Plataforma Digital Ltda. CONTRATANTE/PARTICIPANTE: {{participant_name}}, inscrito(a) no CPF/CNPJ {{cpf_cnpj}}, representado(a) por {{responsible_name}}, e-mail {{email}}, endereço {{address}}."},
          {"number":"2","title":"Objeto do Contrato","body":"Prestação de serviços tecnológicos de intermediação digital de fluxos, gestão de oportunidades comerciais, comparador e rastreabilidade operacional, sem que a PROTEGE+ assuma a condição de seguradora, administradora de consórcios ou corretora sem habilitação própria."},
          {"number":"3","title":"Descrição dos Serviços","body":"Disponibilização do Portal do Parceiro isolado por RLS, recebimento de solicitações de cotação, envio de propostas oficiais, confirmação verificável de emissão e painéis financeiros restritos ao escopo do participante."},
          {"number":"4","title":"Modelo de Remuneração","body":"Modelo contratado: {{remuneration_model_name}} ({{remuneration_model_code}})."},
          {"number":"5","title":"Base de Cálculo","body":"Base de cálculo expressamente autorizada: {{calculation_base_label}}. Valores não recebidos não constituem saldo disponível."},
          {"number":"6","title":"Percentuais ou Valores Aplicáveis","body":"Condição financeira específica aprovada: {{remuneration_summary}} (Regra v{{rule_version}})."},
          {"number":"7","title":"Responsabilidades","body":"Cada parte responde integralmente pelas obrigações regulatórias (SUSEP, BCB, CDC e LGPD) correspondentes à sua atividade legalmente autorizada."},
          {"number":"8","title":"Regras de Repasse","body":"Repasses e faturamentos ocorrem exclusivamente após confirmação verificável da contratação e conciliação de recebimento, sem débitos automáticos não autorizados em contas de terceiros."},
          {"number":"9","title":"Prazos de Pagamento","body":"Prazo e calendário aplicáveis: {{payment_terms}}."},
          {"number":"10","title":"Regras de Estorno","body":"Estornos, inadimplência ou cancelamentos de apólices/cotas seguem a regra contratual: {{clawback_rules}}."},
          {"number":"11","title":"Cancelamento de Operações","body":"Condições de cancelamento: {{cancellation_conditions}}."},
          {"number":"12","title":"Obrigações Tributárias","body":"Cada parte arca integralmente com os tributos federais, estaduais e municipais incidentes sobre suas receitas e emissão dos documentos fiscais cabíveis."},
          {"number":"13","title":"Proteção de Dados (LGPD)","body":"As partes comprometem-se ao integral cumprimento da Lei nº 13.709/2018 (LGPD), tratando dados pessoais estritamente para a finalidade consentida pelo titular."},
          {"number":"14","title":"Confidencialidade","body":"Todas as condições comerciais, percentuais, taxas, contratos e métricas operacionais são estritamente confidenciais e vedadas de divulgação pública."},
          {"number":"15","title":"Vigência","body":"Vigência de {{valid_from}} até {{valid_until}}, renovável mediante aceite formal de versão vigente."},
          {"number":"16","title":"Rescisão","body":"Qualquer parte poderá rescindir mediante aviso prévio de 30 dias, preservados os direitos e obrigações constituídos sobre operações já confirmadas."},
          {"number":"17","title":"Tratamento de Disputas","body":"Eventuais divergências financeiras serão auditadas pela trilha imutável da plataforma e submetidas à conciliação amigável antes de foro judicial competente."},
          {"number":"18","title":"Condições de Alteração Contratual","body":"Nenhuma alteração material retroage sobre operações já concluídas. Qualquer revisão gera nova versão numerada, com destaque das alterações e exigência de novo aceite eletrônico."}
        ]'::jsonb,
        'pending_legal_review',
        'published',
        12
      ),
      (
        org_rec.id,
        'contrato-adesao-corretor-v1',
        'Contrato de Adesão Comercial e Licenciamento — Corretores Habilitados SUSEP e Consultores',
        'corretor',
        '[
          {"number":"1","title":"Identificação das Partes","body":"PLATAFORMA: PROTEGE+ Tecnologia e Plataforma Digital Ltda. CORRETOR/CONSULTOR: {{participant_name}}, CPF/CNPJ {{cpf_cnpj}}, Registro Profissional {{professional_registry}}, responsável {{responsible_name}}, e-mail {{email}}."},
          {"number":"2","title":"Objeto do Contrato","body":"Licenciamento de uso da plataforma PROTEGE+, gestão de CRM, cotações, comparador e infraestrutura de relacionamento comercial para intermediação conduzida pelo profissional devidamente habilitado."},
          {"number":"3","title":"Descrição dos Serviços","body":"Acesso ao Painel do Corretor/Consultor, gestão de leads qualificados, emissão e acompanhamento de propostas, controle documental e demonstrativos financeiros individuais."},
          {"number":"4","title":"Modelo de Remuneração","body":"Modelo contratado: {{remuneration_model_name}} ({{remuneration_model_code}})."},
          {"number":"5","title":"Base de Cálculo","body":"Base de cálculo expressamente autorizada: {{calculation_base_label}}."},
          {"number":"6","title":"Percentuais ou Valores Aplicáveis","body":"Condição financeira específica aprovada: {{remuneration_summary}} (Regra v{{rule_version}})."},
          {"number":"7","title":"Responsabilidades e Habilitação SUSEP","body":"A intermediação de seguros exige registro SUSEP ativo por segmento (Res. CNSP 493/2026), de exclusiva responsabilidade do corretor habilitado."},
          {"number":"8","title":"Regras de Repasse","body":"Valores somente se tornam disponíveis após confirmação de recebimento e conciliação verificável."},
          {"number":"9","title":"Prazos de Pagamento","body":"Prazo e calendário aplicáveis: {{payment_terms}}."},
          {"number":"10","title":"Regras de Estorno","body":"Estornos proporcionais em caso de cancelamento ou inadimplência: {{clawback_rules}}."},
          {"number":"11","title":"Cancelamento","body":"Condições de cancelamento: {{cancellation_conditions}}."},
          {"number":"12","title":"Obrigações Tributárias","body":"Cada parte responde integralmente por seus encargos fiscais, previdenciários e emissão de notas fiscais."},
          {"number":"13","title":"Proteção de Dados (LGPD)","body":"Tratamento restrito às finalidades autorizadas pelos titulares, sob sigilo e controle de acesso RLS."},
          {"number":"14","title":"Confidencialidade","body":"Condições financeiras, tabelas comerciais e bases de clientes são estritamente confidenciais."},
          {"number":"15","title":"Vigência","body":"Vigência de {{valid_from}} até {{valid_until}}."},
          {"number":"16","title":"Rescisão","body":"Rescisão mediante notificação formal, sem prejuízo de operações já concluídas e auditadas."},
          {"number":"17","title":"Tratamento de Disputas","body":"Conciliação apoiada pelos registros auditados da plataforma e foro da comarca competente."},
          {"number":"18","title":"Condições de Alteração Contratual","body":"Alterações exigem publicação de nova versão e novo aceite eletrônico, nunca retroagindo sobre direitos constituídos."}
        ]'::jsonb,
        'pending_legal_review',
        'published',
        12
      )
    ON CONFLICT (organization_id, code) DO NOTHING;

    SELECT id INTO tpl_partner_id FROM public.contract_templates WHERE organization_id = org_rec.id AND code = 'contrato-adesao-parceiro-v1';
    SELECT id INTO tpl_broker_id FROM public.contract_templates WHERE organization_id = org_rec.id AND code = 'contrato-adesao-corretor-v1';

    IF tpl_partner_id IS NOT NULL THEN
      INSERT INTO public.contract_versions (
        template_id, organization_id, version_number, title, clauses,
        rendered_template_body, remuneration_terms_summary, change_summary, document_sha256, requires_reacceptance
      )
      SELECT
        t.id, t.organization_id, 1, t.title, t.clauses,
        'MINUTA PADRÃO v1 — SUJEITA A VALIDAÇÃO JURÍDICA ANTES DE USO COMERCIAL. Contrato dinâmico de adesão de Parceiros PROTEGE+ com 18 cláusulas contratuais.',
        'Definido dinamicamente conforme regra de remuneração vinculada',
        'Publicação inicial da minuta-base de parceiros',
        encode(digest(t.id::text || ':v1:' || t.clauses::text, 'sha256'), 'hex'),
        TRUE
      FROM public.contract_templates t
      WHERE t.id = tpl_partner_id
      ON CONFLICT (template_id, version_number) DO NOTHING;
    END IF;

    IF tpl_broker_id IS NOT NULL THEN
      INSERT INTO public.contract_versions (
        template_id, organization_id, version_number, title, clauses,
        rendered_template_body, remuneration_terms_summary, change_summary, document_sha256, requires_reacceptance
      )
      SELECT
        t.id, t.organization_id, 1, t.title, t.clauses,
        'MINUTA PADRÃO v1 — SUJEITA A VALIDAÇÃO JURÍDICA ANTES DE USO COMERCIAL. Contrato dinâmico de adesão de Corretores/Consultores PROTEGE+ com 18 cláusulas contratuais.',
        'Definido dinamicamente conforme regra de remuneração vinculada',
        'Publicação inicial da minuta-base de corretores',
        encode(digest(t.id::text || ':v1:' || t.clauses::text, 'sha256'), 'hex'),
        TRUE
      FROM public.contract_templates t
      WHERE t.id = tpl_broker_id
      ON CONFLICT (template_id, version_number) DO NOTHING;
    END IF;

    -- Planos SaaS futuros em rascunho privado (Seção 10 — INVISÍVEIS na landing page pública!)
    INSERT INTO public.subscription_plans (
      organization_id, name, slug, internal_description,
      monthly_price_cents, annual_price_cents, trial_days,
      max_users, max_quotes_monthly, max_partners, max_storage_mb,
      status, is_custom, sort_order
    )
    VALUES
      (org_rec.id, 'Essencial', 'essencial', 'Referência interna para pequenas corretoras em início de operação digital (não publicado).', 29900, 299000, 14, 5, 300, 10, 2048, 'draft', FALSE, 1),
      (org_rec.id, 'Profissional', 'profissional', 'Referência interna para corretoras em expansão com CRM, motor multi-provedor e relatórios CSV/PDF (não publicado).', 69900, 699000, 14, 15, 1500, 30, 10240, 'draft', FALSE, 2),
      (org_rec.id, 'Empresarial', 'empresarial', 'Referência interna para assessorias e operações multi-equipe com automações e conciliação (não publicado).', 149900, 1499000, 14, 50, 6000, 100, 51200, 'draft', FALSE, 3),
      (org_rec.id, 'Corporativo', 'corporativo', 'Referência interna para redes nacionais com multi-tenancy avançado e SLA dedicado (não publicado).', 349900, 3499000, 30, 200, 25000, 500, 204800, 'draft', FALSE, 4),
      (org_rec.id, 'Personalizado', 'personalizado', 'Referência interna para projeto sob medida e acordos enterprise (não publicado).', 0, 0, 30, 500, 100000, 1000, 512000, 'draft', TRUE, 5)
    ON CONFLICT (organization_id, slug) DO NOTHING;

    FOR plan_rec IN SELECT id, slug FROM public.subscription_plans WHERE organization_id = org_rec.id LOOP
      INSERT INTO public.subscription_features (plan_id, organization_id, feature_key, feature_label, is_included, limit_value)
      VALUES
        (plan_rec.id, org_rec.id, 'crm_kanban', 'CRM Kanban 11 Etapas + Clientes PF/PJ', TRUE, 'Ilimitado'),
        (plan_rec.id, org_rec.id, 'multi_provider_engine', 'Motor de Cotação Multi-Provedor', TRUE, CASE WHEN plan_rec.slug = 'essencial' THEN 'Manual + 2 APIs' ELSE 'Ilimitado' END),
        (plan_rec.id, org_rec.id, 'revenue_engine', 'Revenue Engine e Contratos Eletrônicos', plan_rec.slug <> 'essencial', CASE WHEN plan_rec.slug = 'essencial' THEN 'Básico' ELSE 'Completo' END),
        (plan_rec.id, org_rec.id, 'reports_export', '12 Relatórios Reais CSV/PDF', TRUE, 'Completo')
      ON CONFLICT (plan_id, feature_key) DO NOTHING;
    END LOOP;
  END LOOP;
END $$;

-- 14. GARANTIR PRIVILÉGIOS PARA A ROLE NOBYPASSRLS protege_app
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'protege_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO protege_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO protege_app;
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Managed Postgres: privilégios de protege_app preservados.';
END $$;
