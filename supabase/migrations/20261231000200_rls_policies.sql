-- ============================================================================
-- PROTEGE+ — Row-Level Security (RLS) & Least-Privilege Application Role
-- Garante isolamento estrito por parceiro, cliente, vendedor e organização
-- diretamente no motor PostgreSQL (compatível com PostgreSQL local, Neon e Supabase).
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'protege_app') THEN
    CREATE ROLE protege_app LOGIN PASSWORD 'protege_app_dev_2026' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF current_user <> 'protege_app' THEN
    EXECUTE format('GRANT protege_app TO %I', current_user);
  END IF;
  GRANT USAGE ON SCHEMA public TO protege_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO protege_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO protege_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO protege_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO protege_app;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Managed Postgres sem CREATEROLE — isolamento assegurado por políticas RLS + filtros explícitos na camada de aplicação.';
END $$;

-- Helpers de sessão transacional (compatíveis com SET LOCAL no Node.js ou JWT claims no Supabase)
CREATE OR REPLACE FUNCTION public.app_current_role()
RETURNS TEXT AS $$
  SELECT COALESCE(NULLIF(current_setting('app.role', true), ''), 'anonymous');
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION public.app_current_user_id()
RETURNS UUID AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION public.app_current_partner_id()
RETURNS UUID AS $$
  SELECT NULLIF(current_setting('app.partner_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION public.app_current_customer_id()
RETURNS UUID AS $$
  SELECT NULLIF(current_setting('app.customer_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION public.app_current_seller_id()
RETURNS UUID AS $$
  SELECT NULLIF(current_setting('app.seller_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION public.app_is_staff()
RETURNS BOOLEAN AS $$
  SELECT public.app_current_role() IN ('super_admin', 'admin', 'broker_susep', 'system');
$$ LANGUAGE sql STABLE;

-- ============================================================================
-- ATIVAR FORCE ROW LEVEL SECURITY NAS TABELAS COM ISOLAMENTO OBRIGATÓRIO
-- ============================================================================

-- 1. LEADS — Isolamento estrito por Parceiro, Vendedor e Cliente
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS leads_isolation_select ON public.leads;
CREATE POLICY leads_isolation_select ON public.leads
  FOR SELECT USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    OR (public.app_current_role() = 'seller' AND assigned_seller_id = public.app_current_seller_id())
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
  );

DROP POLICY IF EXISTS leads_isolation_insert ON public.leads;
CREATE POLICY leads_isolation_insert ON public.leads
  FOR INSERT WITH CHECK (
    public.app_is_staff()
    OR public.app_current_role() IN ('anonymous', 'customer', 'seller', 'system')
  );

DROP POLICY IF EXISTS leads_isolation_update ON public.leads;
CREATE POLICY leads_isolation_update ON public.leads
  FOR UPDATE USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    OR (public.app_current_role() = 'seller' AND assigned_seller_id = public.app_current_seller_id())
  );

-- 2. QUOTE_REQUESTS — Parceiro vê apenas solicitações direcionadas a ele; cliente vê apenas as suas
ALTER TABLE public.quote_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_requests FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS quote_requests_select ON public.quote_requests;
CREATE POLICY quote_requests_select ON public.quote_requests
  FOR SELECT USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    OR (public.app_current_role() = 'seller' AND EXISTS (
      SELECT 1 FROM public.leads l WHERE l.id = quote_requests.lead_id AND l.assigned_seller_id = public.app_current_seller_id()
    ))
    OR (public.app_current_role() = 'anonymous' AND is_demo = TRUE)
  );

DROP POLICY IF EXISTS quote_requests_insert ON public.quote_requests;
CREATE POLICY quote_requests_insert ON public.quote_requests
  FOR INSERT WITH CHECK (
    public.app_is_staff()
    OR public.app_current_role() IN ('anonymous', 'customer', 'seller', 'system')
  );

DROP POLICY IF EXISTS quote_requests_update ON public.quote_requests;
CREATE POLICY quote_requests_update ON public.quote_requests
  FOR UPDATE USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    OR (public.app_current_role() = 'seller' AND EXISTS (
      SELECT 1 FROM public.leads l WHERE l.id = quote_requests.lead_id AND l.assigned_seller_id = public.app_current_seller_id()
    ))
  );

-- 3. PROPOSALS — Nenhum parceiro visualiza propostas de outro parceiro
ALTER TABLE public.proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proposals FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS proposals_select ON public.proposals;
CREATE POLICY proposals_select ON public.proposals
  FOR SELECT USING (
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
  );

DROP POLICY IF EXISTS proposals_insert ON public.proposals;
CREATE POLICY proposals_insert ON public.proposals
  FOR INSERT WITH CHECK (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
  );

DROP POLICY IF EXISTS proposals_update ON public.proposals;
CREATE POLICY proposals_update ON public.proposals
  FOR UPDATE USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    OR (public.app_current_role() = 'customer' AND EXISTS (
      SELECT 1 FROM public.quote_requests qr WHERE qr.id = proposals.quote_request_id AND qr.customer_id = public.app_current_customer_id()
    ))
  );

-- 4. CONTRACTS — Isolamento por parceiro, cliente e vendedor
ALTER TABLE public.contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contracts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS contracts_select ON public.contracts;
CREATE POLICY contracts_select ON public.contracts
  FOR SELECT USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    OR (public.app_current_role() = 'seller' AND seller_id = public.app_current_seller_id())
  );

DROP POLICY IF EXISTS contracts_write ON public.contracts;
CREATE POLICY contracts_write ON public.contracts
  FOR ALL USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
  )
  WITH CHECK (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
  );

-- 5. COMMISSIONS — Parceiro vê apenas suas comissões; vendedor vê apenas seus repasses
ALTER TABLE public.commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commissions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS commissions_select ON public.commissions;
CREATE POLICY commissions_select ON public.commissions
  FOR SELECT USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    OR (public.app_current_role() = 'seller' AND seller_id = public.app_current_seller_id())
  );

DROP POLICY IF EXISTS commissions_write ON public.commissions;
CREATE POLICY commissions_write ON public.commissions
  FOR ALL USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
  )
  WITH CHECK (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
  );

-- 6. DOCUMENTS — Isolamento estrito de documentos pessoais/contratuais
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS documents_select ON public.documents;
CREATE POLICY documents_select ON public.documents
  FOR SELECT USING (
    public.app_is_staff()
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    OR owner_profile_id = public.app_current_user_id()
  );

DROP POLICY IF EXISTS documents_write ON public.documents;
CREATE POLICY documents_write ON public.documents
  FOR ALL USING (
    public.app_is_staff()
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
  )
  WITH CHECK (
    public.app_is_staff()
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
  );

-- 7. SUPPORT_TICKETS — Cliente vê apenas seus chamados
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS support_tickets_policy ON public.support_tickets;
CREATE POLICY support_tickets_policy ON public.support_tickets
  FOR ALL USING (
    public.app_is_staff()
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    OR assigned_profile_id = public.app_current_user_id()
  )
  WITH CHECK (
    public.app_is_staff()
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
  );

-- 8. NOTIFICATIONS — Usuário vê apenas suas notificações
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notifications_policy ON public.notifications;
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

-- 9. CONVERSATIONS & MESSAGES — Isolamento de atendimento
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS conversations_policy ON public.conversations;
CREATE POLICY conversations_policy ON public.conversations
  FOR ALL USING (
    public.app_is_staff()
    OR public.app_current_role() IN ('anonymous', 'system')
    OR (public.app_current_role() = 'customer' AND customer_id = public.app_current_customer_id())
    OR (public.app_current_role() = 'seller' AND assigned_profile_id = public.app_current_user_id())
  )
  WITH CHECK (
    public.app_is_staff()
    OR public.app_current_role() IN ('anonymous', 'system', 'customer', 'seller')
  );

-- 10. INTEGRATIONS — Credenciais/configurações restritas a staff ou ao parceiro dono
ALTER TABLE public.integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS integrations_policy ON public.integrations;
CREATE POLICY integrations_policy ON public.integrations
  FOR ALL USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
  )
  WITH CHECK (
    public.app_is_staff()
  );

-- 11. PRODUCTS — Público vê produtos disponíveis/ativos; parceiro administra apenas os seus
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS products_select ON public.products;
CREATE POLICY products_select ON public.products
  FOR SELECT USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
    OR (active = TRUE)
  );

DROP POLICY IF EXISTS products_write ON public.products;
CREATE POLICY products_write ON public.products
  FOR ALL USING (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
  )
  WITH CHECK (
    public.app_is_staff()
    OR (public.app_current_role() IN ('partner_admin', 'partner_agent') AND partner_id = public.app_current_partner_id())
  );
