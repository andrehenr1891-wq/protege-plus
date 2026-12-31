-- ============================================================================
-- PROTEGE+ — Migration 003: Upgrade para Plataforma SaaS Operacional Completa
-- Idempotente (segura para PostgreSQL 16 local, Neon e Supabase).
-- Expande RBAC (9 perfis), Central de Parcerias (9 estágios), Central de
-- Integrações multi-provedor, Fluxo verificável de Propostas/Contratos,
-- Financeiro/Conciliação, FAQ gerenciável, Contato, Fila de Notificações,
-- Armazenamento durável de documentos e Rate Limiting.
-- ============================================================================

-- 1. EXPANDIR ROLES PARA OS 9 PERFIS COMPLETOS (Seção 3.9)
ALTER TABLE public.roles DROP CONSTRAINT IF EXISTS roles_code_check;
ALTER TABLE public.roles ADD CONSTRAINT roles_code_check CHECK (
  code IN (
    'super_admin',
    'admin',
    'commercial_manager',
    'broker_susep',
    'seller',
    'support',
    'finance',
    'partner_admin',
    'partner_agent',
    'customer'
  )
);

INSERT INTO public.roles (code, name, description, is_system)
VALUES
  ('super_admin', 'Superadministrador', 'Controle total de organizações, segurança, RBAC, financeiro, parcerias e integrações.', TRUE),
  ('admin', 'Administrador', 'Gestão operacional completa da organização, parceiros, produtos, FAQ e conformidade.', TRUE),
  ('commercial_manager', 'Gerente Comercial', 'Gestão do funil CRM, metas, distribuição de leads, propostas, relatórios e equipe comercial.', TRUE),
  ('broker_susep', 'Corretor Habilitado SUSEP', 'Intermediação regulada de seguros com registro SUSEP ativo por segmento (CNSP 493/2026).', TRUE),
  ('seller', 'Consultor Comercial', 'Atendimento comercial de consórcios, soluções financeiras e prospecção qualificada.', TRUE),
  ('support', 'Atendimento', 'Suporte a clientes, chamados, chat, documentação e acompanhamento pós-venda.', TRUE),
  ('finance', 'Financeiro', 'Gestão de comissões, contas a receber, conciliação, estornos, repasses e relatórios financeiros.', TRUE),
  ('partner_admin', 'Parceiro Administrador', 'Gestão isolada do portal do parceiro, propostas, emissão de contratos e catálogo autorizado.', TRUE),
  ('partner_agent', 'Parceiro Operador', 'Operação isolada de cotações e propostas dentro da organização parceira.', TRUE),
  ('customer', 'Cliente', 'Acesso exclusivo ao Meu Painel de Proteção, cotações, propostas, documentos e LGPD.', TRUE)
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description;

-- Permissões granulares por módulo e operação
INSERT INTO public.permissions (code, module, description)
VALUES
  ('dashboard.read', 'dashboard', 'Visualizar visão geral e indicadores gerenciais'),
  ('crm.read', 'crm', 'Consultar leads, clientes e histórico comercial'),
  ('crm.write', 'crm', 'Criar e mover leads, cadastrar clientes e registrar atividades'),
  ('crm.assign', 'crm', 'Distribuir e reatribuir responsáveis comerciais'),
  ('quotes.read', 'quotes', 'Visualizar solicitações de cotação'),
  ('quotes.write', 'quotes', 'Criar e rotear cotações'),
  ('proposals.read', 'proposals', 'Consultar propostas'),
  ('proposals.write', 'proposals', 'Emitir e atualizar análise de propostas'),
  ('contracts.read', 'contracts', 'Visualizar contratos, apólices e cotas'),
  ('contracts.confirm', 'contracts', 'Registrar confirmação verificável de emissão e contratação'),
  ('contracts.cancel', 'contracts', 'Registrar cancelamentos e acionar estornos'),
  ('finance.read', 'finance', 'Acessar painel financeiro, contas a receber e comissões'),
  ('finance.write', 'finance', 'Aprovar, liquidar, conciliar, estornar e criar regras de comissão'),
  ('partners.read', 'partners', 'Consultar parceiros e funil da Central de Parcerias'),
  ('partners.write', 'partners', 'Prospectar, convidar, homologar e aprovar parceiros'),
  ('integrations.read', 'integrations', 'Visualizar conectores, métricas e logs de integração'),
  ('integrations.write', 'integrations', 'Cadastrar conectores, criptografar credenciais e testar conexões'),
  ('users.manage', 'users', 'Gerenciar usuários, perfis RBAC e habilitação SUSEP'),
  ('content.manage', 'content', 'Gerenciar FAQ, blog educativo e páginas públicas'),
  ('support.manage', 'support', 'Responder chamados, chat e mensagens de contato'),
  ('reports.read', 'reports', 'Consultar relatórios comerciais e operacionais'),
  ('reports.export', 'reports', 'Exportar relatórios em CSV e PDF'),
  ('compliance.read', 'compliance', 'Consultar trilha de auditoria, LGPD e radar SUSEP 2026'),
  ('notifications.run', 'notifications', 'Executar fila de notificações e automações comerciais')
ON CONFLICT (code) DO UPDATE SET module = EXCLUDED.module, description = EXCLUDED.description;

-- Vincular permissões por perfil (idempotente)
WITH mapping(role_code, perm_code) AS (
  VALUES
    -- super_admin e admin: todas as permissões
    ('super_admin', 'dashboard.read'), ('super_admin', 'crm.read'), ('super_admin', 'crm.write'), ('super_admin', 'crm.assign'),
    ('super_admin', 'quotes.read'), ('super_admin', 'quotes.write'), ('super_admin', 'proposals.read'), ('super_admin', 'proposals.write'),
    ('super_admin', 'contracts.read'), ('super_admin', 'contracts.confirm'), ('super_admin', 'contracts.cancel'),
    ('super_admin', 'finance.read'), ('super_admin', 'finance.write'), ('super_admin', 'partners.read'), ('super_admin', 'partners.write'),
    ('super_admin', 'integrations.read'), ('super_admin', 'integrations.write'), ('super_admin', 'users.manage'),
    ('super_admin', 'content.manage'), ('super_admin', 'support.manage'), ('super_admin', 'reports.read'),
    ('super_admin', 'reports.export'), ('super_admin', 'compliance.read'), ('super_admin', 'notifications.run'),
    ('admin', 'dashboard.read'), ('admin', 'crm.read'), ('admin', 'crm.write'), ('admin', 'crm.assign'),
    ('admin', 'quotes.read'), ('admin', 'quotes.write'), ('admin', 'proposals.read'), ('admin', 'proposals.write'),
    ('admin', 'contracts.read'), ('admin', 'contracts.confirm'), ('admin', 'contracts.cancel'),
    ('admin', 'finance.read'), ('admin', 'finance.write'), ('admin', 'partners.read'), ('admin', 'partners.write'),
    ('admin', 'integrations.read'), ('admin', 'integrations.write'), ('admin', 'users.manage'),
    ('admin', 'content.manage'), ('admin', 'support.manage'), ('admin', 'reports.read'),
    ('admin', 'reports.export'), ('admin', 'compliance.read'), ('admin', 'notifications.run'),
    -- commercial_manager
    ('commercial_manager', 'dashboard.read'), ('commercial_manager', 'crm.read'), ('commercial_manager', 'crm.write'), ('commercial_manager', 'crm.assign'),
    ('commercial_manager', 'quotes.read'), ('commercial_manager', 'quotes.write'), ('commercial_manager', 'proposals.read'), ('commercial_manager', 'proposals.write'),
    ('commercial_manager', 'contracts.read'), ('commercial_manager', 'contracts.confirm'),
    ('commercial_manager', 'partners.read'), ('commercial_manager', 'partners.write'),
    ('commercial_manager', 'reports.read'), ('commercial_manager', 'reports.export'), ('commercial_manager', 'notifications.run'),
    -- broker_susep
    ('broker_susep', 'dashboard.read'), ('broker_susep', 'crm.read'), ('broker_susep', 'crm.write'),
    ('broker_susep', 'quotes.read'), ('broker_susep', 'quotes.write'), ('broker_susep', 'proposals.read'), ('broker_susep', 'proposals.write'),
    ('broker_susep', 'contracts.read'), ('broker_susep', 'contracts.confirm'), ('broker_susep', 'reports.read'),
    -- seller
    ('seller', 'crm.read'), ('seller', 'crm.write'), ('seller', 'quotes.read'), ('seller', 'quotes.write'),
    ('seller', 'proposals.read'), ('seller', 'proposals.write'), ('seller', 'contracts.read'),
    -- support
    ('support', 'dashboard.read'), ('support', 'crm.read'), ('support', 'quotes.read'), ('support', 'contracts.read'),
    ('support', 'support.manage'), ('support', 'content.manage'),
    -- finance
    ('finance', 'dashboard.read'), ('finance', 'contracts.read'), ('finance', 'finance.read'), ('finance', 'finance.write'),
    ('finance', 'reports.read'), ('finance', 'reports.export'), ('finance', 'compliance.read'),
    -- partner_admin / partner_agent
    ('partner_admin', 'crm.read'), ('partner_admin', 'quotes.read'), ('partner_admin', 'proposals.read'), ('partner_admin', 'proposals.write'),
    ('partner_admin', 'contracts.read'), ('partner_admin', 'contracts.confirm'), ('partner_admin', 'contracts.cancel'),
    ('partner_admin', 'finance.read'), ('partner_admin', 'reports.read'), ('partner_admin', 'reports.export'),
    ('partner_agent', 'crm.read'), ('partner_agent', 'quotes.read'), ('partner_agent', 'proposals.read'), ('partner_agent', 'proposals.write'),
    ('partner_agent', 'contracts.read'), ('partner_agent', 'contracts.confirm'),
    -- customer
    ('customer', 'quotes.read'), ('customer', 'quotes.write'), ('customer', 'proposals.read'), ('customer', 'contracts.read')
)
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM mapping m
JOIN public.roles r ON r.code = m.role_code
JOIN public.permissions p ON p.code = m.perm_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- 2. CENTRAL DE PARCERIAS E EXPANSÃO DE PARTNERS (Seções 3.5 e 4)
ALTER TABLE public.partners DROP CONSTRAINT IF EXISTS partners_partner_type_check;
ALTER TABLE public.partners ADD CONSTRAINT partners_partner_type_check CHECK (
  partner_type IN (
    'insurer',
    'consortium_admin',
    'financial_partner',
    'brokerage_partner',
    'assistance_provider',
    'commercial_representative',
    'multicalculo_platform',
    'authorized_distributor'
  )
);

ALTER TABLE public.partners
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS commercial_contact_name TEXT,
  ADD COLUMN IF NOT EXISTS internal_owner_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS partnership_stage TEXT NOT NULL DEFAULT 'prospectado',
  ADD COLUMN IF NOT EXISTS negotiated_commission_pct NUMERIC(7,4),
  ADD COLUMN IF NOT EXISTS commercial_terms TEXT,
  ADD COLUMN IF NOT EXISTS products_offered_notes TEXT,
  ADD COLUMN IF NOT EXISTS contract_start_date DATE,
  ADD COLUMN IF NOT EXISTS contract_renewal_date DATE,
  ADD COLUMN IF NOT EXISTS homologation_checklist JSONB NOT NULL DEFAULT '{
    "cnpj_regular": false,
    "registro_regulatorio_validado": false,
    "contato_comercial_definido": false,
    "contrato_assinado": false,
    "regras_comissao_cadastradas": false,
    "credenciais_api_ou_fluxo_definido": false,
    "teste_integracao_aprovado": false
  }'::jsonb;

ALTER TABLE public.partners DROP CONSTRAINT IF EXISTS partners_partnership_stage_check;
ALTER TABLE public.partners ADD CONSTRAINT partners_partnership_stage_check CHECK (
  partnership_stage IN (
    'prospectado',
    'primeiro_contato',
    'aguardando_retorno',
    'em_negociacao',
    'documentacao_pendente',
    'em_homologacao',
    'ativo',
    'suspenso',
    'encerrado'
  )
);

-- Sincronizar estágio dos parceiros já existentes
UPDATE public.partners
SET partnership_stage = CASE
  WHEN approval_status = 'approved' AND active = TRUE THEN 'ativo'
  WHEN approval_status = 'suspended' THEN 'suspenso'
  WHEN approval_status = 'rejected' THEN 'encerrado'
  ELSE 'em_homologacao'
END
WHERE partnership_stage = 'prospectado' AND approval_status <> 'pending';

CREATE TABLE IF NOT EXISTS public.partner_prospect_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  partner_id UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  author_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  activity_type TEXT NOT NULL CHECK (
    activity_type IN (
      'prospeccao',
      'convite_email',
      'resposta_parceiro',
      'reuniao',
      'negociacao',
      'documento',
      'homologacao',
      'tarefa',
      'mudanca_status'
    )
  ),
  subject TEXT NOT NULL,
  body TEXT,
  recipient_email TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'recorded' CHECK (
    delivery_status IN ('recorded', 'sent', 'awaiting_provider', 'failed', 'scheduled', 'completed')
  ),
  scheduled_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. CENTRAL DE INTEGRAÇÕES MULTI-PROVEDOR (Seções 3.2, 3.3 e 5)
ALTER TABLE public.integrations
  ADD COLUMN IF NOT EXISTS provider_type TEXT NOT NULL DEFAULT 'insurer_api',
  ADD COLUMN IF NOT EXISTS environment TEXT NOT NULL DEFAULT 'homologacao',
  ADD COLUMN IF NOT EXISTS endpoints_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS product_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS field_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS validation_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS retry_max INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS rate_limit_per_min INTEGER NOT NULL DEFAULT 60,
  ADD COLUMN IF NOT EXISTS credentials_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS technical_owner TEXT,
  ADD COLUMN IF NOT EXISTS last_sync_at TIMESTAMPTZ;

ALTER TABLE public.integrations DROP CONSTRAINT IF EXISTS integrations_provider_type_check;
ALTER TABLE public.integrations ADD CONSTRAINT integrations_provider_type_check CHECK (
  provider_type IN (
    'insurer_api',
    'broker_partner',
    'multicalculo',
    'consortium_admin_api',
    'authorized_distributor',
    'commercial_api',
    'open_insurance',
    'whatsapp_business',
    'email_provider'
  )
);

ALTER TABLE public.integrations DROP CONSTRAINT IF EXISTS integrations_environment_check;
ALTER TABLE public.integrations ADD CONSTRAINT integrations_environment_check CHECK (
  environment IN ('homologacao', 'producao')
);

ALTER TABLE public.integrations DROP CONSTRAINT IF EXISTS integrations_availability_status_check;
ALTER TABLE public.integrations ADD CONSTRAINT integrations_availability_status_check CHECK (
  availability_status IN (
    'healthy',
    'degraded',
    'unavailable',
    'configured_untested',
    'awaiting_credentials',
    'credentials_expired',
    'in_homologation',
    'manual_only'
  )
);

-- 4. PROPOSTAS, CONTRATOS (CONFIRMAÇÃO VERIFICÁVEL) E CLIENTES (Seções 3.2, 3.4, 3.6)
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS segment_tag TEXT NOT NULL DEFAULT 'geral';

ALTER TABLE public.proposals
  ADD COLUMN IF NOT EXISTS origin_type TEXT NOT NULL DEFAULT 'manual_assisted',
  ADD COLUMN IF NOT EXISTS external_reference TEXT,
  ADD COLUMN IF NOT EXISTS waiting_periods JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS contracting_url TEXT,
  ADD COLUMN IF NOT EXISTS updated_from_provider_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS analysis_status TEXT NOT NULL DEFAULT 'recebida',
  ADD COLUMN IF NOT EXISTS pending_documents_notes TEXT;

ALTER TABLE public.proposals DROP CONSTRAINT IF EXISTS proposals_origin_type_check;
ALTER TABLE public.proposals ADD CONSTRAINT proposals_origin_type_check CHECK (
  origin_type IN ('api_automated', 'manual_assisted', 'partner_portal', 'partner_redirect')
);

ALTER TABLE public.proposals DROP CONSTRAINT IF EXISTS proposals_analysis_status_check;
ALTER TABLE public.proposals ADD CONSTRAINT proposals_analysis_status_check CHECK (
  analysis_status IN (
    'recebida',
    'enviada_fornecedor',
    'em_analise',
    'pendencia_documentos',
    'aprovada_fornecedor',
    'recusada_fornecedor',
    'emitida'
  )
);

ALTER TABLE public.contracts
  ADD COLUMN IF NOT EXISTS partner_confirmation_status TEXT NOT NULL DEFAULT 'confirmed_by_partner',
  ADD COLUMN IF NOT EXISTS partner_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS partner_confirmed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS partner_confirmation_code TEXT,
  ADD COLUMN IF NOT EXISTS emission_status TEXT NOT NULL DEFAULT 'issued';

ALTER TABLE public.contracts DROP CONSTRAINT IF EXISTS contracts_partner_confirmation_status_check;
ALTER TABLE public.contracts ADD CONSTRAINT contracts_partner_confirmation_status_check CHECK (
  partner_confirmation_status IN ('awaiting_partner_confirmation', 'confirmed_by_partner', 'rejected_by_partner')
);

ALTER TABLE public.contracts DROP CONSTRAINT IF EXISTS contracts_emission_status_check;
ALTER TABLE public.contracts ADD CONSTRAINT contracts_emission_status_check CHECK (
  emission_status IN ('awaiting_docs', 'in_underwriting', 'issued', 'cancelled', 'renewed')
);

-- 5. GESTÃO FINANCEIRA E COMISSÕES (RECORRENTE, CONCILIAÇÃO E REPASSE PARCEIRO)
ALTER TABLE public.partner_commission_rules DROP CONSTRAINT IF EXISTS partner_commission_rules_rule_type_check;
ALTER TABLE public.partner_commission_rules ADD CONSTRAINT partner_commission_rules_rule_type_check CHECK (
  rule_type IN ('percentage', 'fixed', 'percentage_received_commission', 'recurring')
);

ALTER TABLE public.commissions DROP CONSTRAINT IF EXISTS commissions_rule_type_check;
ALTER TABLE public.commissions ADD CONSTRAINT commissions_rule_type_check CHECK (
  rule_type IN ('percentage', 'fixed', 'percentage_received_commission', 'recurring')
);

ALTER TABLE public.commissions
  ADD COLUMN IF NOT EXISTS partner_payout_cents BIGINT NOT NULL DEFAULT 0 CHECK (partner_payout_cents >= 0),
  ADD COLUMN IF NOT EXISTS reconciled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reconciliation_ref TEXT;

-- 6. FAQ GERENCIÁVEL, CONTATO, FILA DE NOTIFICAÇÕES, DOCUMENTOS DURÁVEIS E RATE LIMIT
CREATE TABLE IF NOT EXISTS public.faq_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'geral',
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.contact_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  subject TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT 'comercial' CHECK (department IN ('comercial', 'suporte', 'parcerias', 'ouvidoria', 'lgpd')),
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'answered', 'closed')),
  handled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolution_notes TEXT,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.notification_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  dedup_key TEXT NOT NULL UNIQUE,
  recipient_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  recipient_address TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'email', 'whatsapp')),
  event_type TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  link_url TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'processing', 'delivered', 'failed', 'skipped_opt_out', 'awaiting_provider')
  ),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  provider_message_id TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS blob_url TEXT;

ALTER TABLE public.documents DROP CONSTRAINT IF EXISTS documents_document_type_check;
ALTER TABLE public.documents ADD CONSTRAINT documents_document_type_check CHECK (
  document_type IN (
    'apolice',
    'proposta',
    'contrato_consorcio',
    'contrato_parceria',
    'identidade',
    'comprovante_residencia',
    'crlv',
    'termo_lgpd',
    'outro'
  )
);

CREATE TABLE IF NOT EXISTS public.document_contents (
  document_id UUID PRIMARY KEY REFERENCES public.documents(id) ON DELETE CASCADE,
  content BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  hits INTEGER NOT NULL DEFAULT 1,
  window_reset_at TIMESTAMPTZ NOT NULL
);

-- 7. FUNÇÕES DE ISOLAMENTO POR ORGANIZAÇÃO E ATUALIZAÇÃO DE RLS
CREATE OR REPLACE FUNCTION public.app_current_organization_id()
RETURNS UUID AS $$
  SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION public.app_is_staff()
RETURNS BOOLEAN AS $$
  SELECT public.app_current_role() IN (
    'super_admin',
    'admin',
    'commercial_manager',
    'broker_susep',
    'support',
    'finance',
    'system'
  );
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION public.app_same_org(row_org_id UUID)
RETURNS BOOLEAN AS $$
  SELECT public.app_current_role() = 'system'
    OR public.app_current_organization_id() IS NULL
    OR row_org_id = public.app_current_organization_id();
$$ LANGUAGE sql STABLE;

-- Reforçar TODAS as políticas existentes com isolamento organizacional (SELECT + UPDATE + WRITE)
DROP POLICY IF EXISTS leads_isolation_select ON public.leads;
CREATE POLICY leads_isolation_select ON public.leads
  FOR SELECT USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() = 'seller' AND assigned_seller_id = public.app_current_seller_id())
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    )
  );

DROP POLICY IF EXISTS leads_isolation_update ON public.leads;
CREATE POLICY leads_isolation_update ON public.leads
  FOR UPDATE USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() = 'seller' AND assigned_seller_id = public.app_current_seller_id())
    )
  );

DROP POLICY IF EXISTS quote_requests_select ON public.quote_requests;
CREATE POLICY quote_requests_select ON public.quote_requests
  FOR SELECT USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
      OR (public.app_current_role() = 'seller' AND EXISTS (
        SELECT 1 FROM public.leads l WHERE l.id = quote_requests.lead_id AND l.assigned_seller_id = public.app_current_seller_id()
      ))
      OR (public.app_current_role() = 'anonymous' AND is_demo = TRUE)
    )
  );

DROP POLICY IF EXISTS quote_requests_update ON public.quote_requests;
CREATE POLICY quote_requests_update ON public.quote_requests
  FOR UPDATE USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
      OR (public.app_current_role() = 'seller' AND EXISTS (
        SELECT 1 FROM public.leads l WHERE l.id = quote_requests.lead_id AND l.assigned_seller_id = public.app_current_seller_id()
      ))
    )
  );

DROP POLICY IF EXISTS proposals_select ON public.proposals;
CREATE POLICY proposals_select ON public.proposals
  FOR SELECT USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() = 'customer' AND EXISTS (
        SELECT 1 FROM public.quote_requests qr WHERE qr.id = proposals.quote_request_id AND qr.customer_id = public.app_current_customer_id()
      ))
      OR (public.app_current_role() = 'seller' AND EXISTS (
        SELECT 1 FROM public.quote_requests qr
        JOIN public.leads l ON l.id = qr.lead_id
        WHERE qr.id = proposals.quote_request_id AND l.assigned_seller_id = public.app_current_seller_id()
      ))
      OR (public.app_current_role() = 'anonymous' AND is_demo = TRUE AND status = 'sent')
    )
  );

DROP POLICY IF EXISTS proposals_update ON public.proposals;
CREATE POLICY proposals_update ON public.proposals
  FOR UPDATE USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() = 'customer' AND EXISTS (
        SELECT 1 FROM public.quote_requests qr WHERE qr.id = proposals.quote_request_id AND qr.customer_id = public.app_current_customer_id()
      ))
    )
  );

DROP POLICY IF EXISTS contracts_select ON public.contracts;
CREATE POLICY contracts_select ON public.contracts
  FOR SELECT USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
      OR (public.app_current_role() = 'seller' AND seller_id = public.app_current_seller_id())
    )
  );

DROP POLICY IF EXISTS contracts_write ON public.contracts;
CREATE POLICY contracts_write ON public.contracts
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    )
  )
  WITH CHECK (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    )
  );

DROP POLICY IF EXISTS commissions_select ON public.commissions;
CREATE POLICY commissions_select ON public.commissions
  FOR SELECT USING (
    public.app_same_org(organization_id) AND (
      public.app_current_role() IN ('super_admin', 'admin', 'finance', 'commercial_manager', 'system')
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR (public.app_current_role() IN ('seller', 'broker_susep') AND seller_id = public.app_current_seller_id())
    )
  );

DROP POLICY IF EXISTS commissions_write ON public.commissions;
CREATE POLICY commissions_write ON public.commissions
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_current_role() IN ('super_admin', 'admin', 'finance', 'commercial_manager', 'system')
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    )
  )
  WITH CHECK (
    public.app_same_org(organization_id) AND (
      public.app_current_role() IN ('super_admin', 'admin', 'finance', 'commercial_manager', 'system')
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR public.app_current_role() IN ('customer', 'broker_susep', 'seller')
    )
  );

DROP POLICY IF EXISTS documents_select ON public.documents;
CREATE POLICY documents_select ON public.documents
  FOR SELECT USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
      OR owner_profile_id = public.app_current_user_id()
    )
  );

DROP POLICY IF EXISTS documents_write ON public.documents;
CREATE POLICY documents_write ON public.documents
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    )
  )
  WITH CHECK (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    )
  );

DROP POLICY IF EXISTS support_tickets_policy ON public.support_tickets;
CREATE POLICY support_tickets_policy ON public.support_tickets
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
      OR assigned_profile_id = public.app_current_user_id()
    )
  )
  WITH CHECK (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    )
  );

DROP POLICY IF EXISTS conversations_policy ON public.conversations;
CREATE POLICY conversations_policy ON public.conversations
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR public.app_current_role() IN ('anonymous', 'system')
      OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
      OR (public.app_current_role() = 'seller' AND assigned_profile_id = public.app_current_user_id())
    )
  )
  WITH CHECK (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR public.app_current_role() IN ('anonymous', 'system', 'customer', 'seller')
    )
  );

DROP POLICY IF EXISTS integrations_policy ON public.integrations;
CREATE POLICY integrations_policy ON public.integrations
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    )
  )
  WITH CHECK (
    public.app_same_org(organization_id) AND public.app_is_staff()
  );

DROP POLICY IF EXISTS products_write ON public.products;
CREATE POLICY products_write ON public.products
  FOR ALL USING (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    )
  )
  WITH CHECK (
    public.app_same_org(organization_id) AND (
      public.app_is_staff()
      OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    )
  );

-- Notificações e fila: estritamente restritas a staff/system ou ao próprio destinatário
DROP POLICY IF EXISTS notifications_policy ON public.notifications;
DROP POLICY IF EXISTS notifications_select ON public.notifications;
DROP POLICY IF EXISTS notifications_update ON public.notifications;
DROP POLICY IF EXISTS notifications_insert ON public.notifications;
CREATE POLICY notifications_policy ON public.notifications
  FOR ALL USING (
    public.app_is_staff()
    OR recipient_profile_id = public.app_current_user_id()
  )
  WITH CHECK (
    public.app_is_staff()
    OR recipient_profile_id = public.app_current_user_id()
    OR public.app_current_role() = 'system'
  );

-- RLS para novas tabelas sensíveis
ALTER TABLE public.partner_prospect_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_prospect_activities FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS partner_prospect_activities_policy ON public.partner_prospect_activities;
CREATE POLICY partner_prospect_activities_policy ON public.partner_prospect_activities
  FOR ALL USING (public.app_same_org(organization_id) AND public.app_is_staff())
  WITH CHECK (public.app_same_org(organization_id) AND public.app_is_staff());

ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS contact_messages_select ON public.contact_messages;
CREATE POLICY contact_messages_select ON public.contact_messages
  FOR SELECT USING (public.app_same_org(organization_id) AND public.app_is_staff());
DROP POLICY IF EXISTS contact_messages_insert ON public.contact_messages;
CREATE POLICY contact_messages_insert ON public.contact_messages
  FOR INSERT WITH CHECK (TRUE);
DROP POLICY IF EXISTS contact_messages_update ON public.contact_messages;
CREATE POLICY contact_messages_update ON public.contact_messages
  FOR UPDATE USING (public.app_same_org(organization_id) AND public.app_is_staff());

ALTER TABLE public.notification_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_queue FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notification_queue_policy ON public.notification_queue;
CREATE POLICY notification_queue_policy ON public.notification_queue
  FOR ALL USING (
    public.app_is_staff()
    OR recipient_profile_id = public.app_current_user_id()
  )
  WITH CHECK (
    public.app_is_staff()
    OR recipient_profile_id = public.app_current_user_id()
    OR public.app_current_role() = 'system'
  );

ALTER TABLE public.document_contents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_contents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS document_contents_policy ON public.document_contents;
CREATE POLICY document_contents_policy ON public.document_contents
  FOR ALL USING (
    public.app_is_staff()
    OR EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.id = document_contents.document_id
        AND (
          (public.app_current_role() = 'customer' AND d.customer_id = public.app_current_customer_id())
          OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND d.partner_id = public.app_current_partner_id())
          OR d.owner_profile_id = public.app_current_user_id()
        )
    )
  )
  WITH CHECK (
    public.app_is_staff()
    OR EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.id = document_contents.document_id
        AND (
          (public.app_current_role() = 'customer' AND d.customer_id = public.app_current_customer_id())
          OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND d.partner_id = public.app_current_partner_id())
          OR d.owner_profile_id = public.app_current_user_id()
        )
    )
  );

-- 8. TRIGGERS E ÍNDICES
DROP TRIGGER IF EXISTS trg_faq_items_updated ON public.faq_items;
CREATE TRIGGER trg_faq_items_updated BEFORE UPDATE ON public.faq_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_contact_messages_updated ON public.contact_messages;
CREATE TRIGGER trg_contact_messages_updated BEFORE UPDATE ON public.contact_messages FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_notification_queue_updated ON public.notification_queue;
CREATE TRIGGER trg_notification_queue_updated BEFORE UPDATE ON public.notification_queue FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_partners_stage ON public.partners(partnership_stage, approval_status);
CREATE INDEX IF NOT EXISTS idx_partner_prospect_activities_partner ON public.partner_prospect_activities(partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_queue_status_retry ON public.notification_queue(status, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_faq_items_published ON public.faq_items(is_published, sort_order);
CREATE INDEX IF NOT EXISTS idx_contact_messages_status ON public.contact_messages(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_proposals_analysis_status ON public.proposals(analysis_status, status);
CREATE INDEX IF NOT EXISTS idx_contracts_partner_conf ON public.contracts(partner_confirmation_status, status);

-- 9. FAQ INICIAL GERENCIÁVEL (INSERIDO SOMENTE SE TABELA ESTIVER VAZIA)
INSERT INTO public.faq_items (category, question, answer, sort_order, is_published)
SELECT v.category, v.question, v.answer, v.sort_order, TRUE
FROM (
  VALUES
    (
      'institucional',
      'A PROTEGE+ é uma seguradora ou administradora de consórcios?',
      'Não. A PROTEGE+ é uma plataforma tecnológica de cotação, comparação e distribuição comercial conectada a parceiros devidamente autorizados. A intermediação de seguros ocorre exclusivamente sob responsabilidade de corretores com habilitação SUSEP verificada por segmento, e os grupos de consórcio são geridos por administradoras autorizadas pelo Banco Central do Brasil.',
      1
    ),
    (
      'seguros',
      'Como funciona o motor de cotação de seguros na PROTEGE+?',
      'Após preencher o formulário da categoria e autorizar o compartilhamento dos dados (LGPD), nosso motor identifica os parceiros habilitados para o produto. Fornecedores com API homologada são consultados em paralelo; quando o parceiro ainda não opera via API, a solicitação segue por processo manual assistido por corretor habilitado SUSEP ou redirecionamento autorizado — sem nunca gerar preços fictícios.',
      2
    ),
    (
      'seguros',
      'Por que o comparador não marca automaticamente a opção mais barata como a melhor?',
      'Porque um prêmio menor pode vir acompanhado de franquia mais alta, limite menor para terceiros ou menos assistências. Em conformidade com o CDC e a Lei nº 15.040/2024, apresentamos lado a lado prêmio, franquia, limites de indenização, carências e exclusões relevantes para você decidir com clareza.',
      3
    ),
    (
      'consorcios',
      'O simulador de consórcios garante contemplação ou taxa definitiva?',
      'Não. Toda simulação exibe claramente se é uma estimativa educativa ou uma proposta oficial de grupo real da administradora. Conforme a Lei nº 11.795/2008 e a Resolução BCB nº 285/2023, não existe garantia de contemplação imediata — ela ocorre exclusivamente por sorteio (obrigatório antes do lance) ou por lance nas assembleias.',
      4
    ),
    (
      'contratacao',
      'Quando minha contratação é considerada oficialmente concluída?',
      'A contratação somente é considerada concluída após a confirmação verificável da seguradora ou administradora parceira, com registro do número da apólice ou grupo/cota e disponibilização documental no Meu Painel de Proteção.',
      5
    ),
    (
      'lgpd',
      'Como posso exportar ou solicitar a exclusão dos meus dados pessoais (LGPD)?',
      'No Meu Painel de Proteção, na aba Perfil, Canais & LGPD, você pode ajustar preferências de comunicação, baixar uma cópia estruturada dos seus dados em JSON e protocolar pedido de exclusão/anonimização, respeitadas as obrigações legais de retenção regulatória.',
      6
    )
) AS v(category, question, answer, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM public.faq_items LIMIT 1);

-- 10. GARANTIR PRIVILÉGIOS PARA A ROLE NOBYPASSRLS protege_app NAS NOVAS TABELAS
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
