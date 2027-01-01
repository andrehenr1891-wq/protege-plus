# Documentação Técnica — PROTEGE+
**Plataforma SaaS Comercial de Seguros, Consórcios e Soluções Financeiras**

## 1. Arquitetura de Camadas
- **Frontend & SSR**: Next.js 16.5 (App Router, Server & Client Components, Turbopack), React 19, TypeScript estrito, Tailwind CSS v4, Lucide React e Recharts.
- **Backend API**: Route Handlers em Node.js Runtime (`src/app/api/**`), validação com Zod v4, rate limiting distribuído em PostgreSQL (`src/lib/rate-limit.ts`) e métricas customizadas `@vercel/functions` (`metric()`).
- **Banco de Dados**: PostgreSQL 16 (**71 tabelas** via migrations idempotentes `001_schema.sql`, `002_rls_policies.sql`, `003_operational_saas_upgrade.sql` e `004_remuneration_contracts_saas.sql`, espelhadas em `supabase/migrations/`) com `FORCE ROW LEVEL SECURITY` sob role não-superusuário `protege_app` e contexto transacional `SET LOCAL` (`src/lib/db.ts`).
- **Segurança & Criptografia**:
  - Senhas com `crypto.scryptSync` + salt aleatório por usuário + `crypto.timingSafeEqual` (`src/lib/crypto.ts`).
  - Sessões armazenadas em `auth_sessions` com hash SHA-256 e cookie `HttpOnly`, `SameSite=Lax`, `Secure` em produção.
  - Credenciais de APIs de parceiros e contas bancárias/PIX (`financial_accounts`) criptografadas em repouso com **AES-256-GCM** (`CREDENTIALS_ENCRYPTION_KEY`) exclusivamente no servidor — nunca expostas ao frontend.
  - Proteção **anti-SSRF** (`assertSafeOutboundUrl`) em todas as chamadas HTTP de conectores externos (bloqueio de `localhost`, IPs privados RFC1918, loopback e metadata cloud).
  - Webhooks de parceiros, WhatsApp Business e gateways de cobrança SaaS (Stripe / Mercado Pago) validados com **HMAC-SHA256**.
  - Armazenamento durável de documentos em `document_contents` e contratos assinados em `contract_documents` (`BYTEA` sob `FORCE ROW LEVEL SECURITY`).
  - **Auditoria Financeira Imutável (`financial_audit_logs`)**: trigger `trg_financial_audit_immutable` bloqueia `UPDATE` e `DELETE` no PostgreSQL, com encadeamento criptográfico SHA-256 serializado via `pg_advisory_xact_lock` e `clock_timestamp()`.

## 2. Modelo Relacional (71 Tabelas)
- **Identidade, Multi-Tenancy & RBAC (9 Perfis / 32 Permissões)**: `organizations`, `roles`, `permissions`, `role_permissions`, `auth_users`, `auth_sessions`, `password_reset_tokens`, `profiles`, `sellers`, `customers`.
- **Parceiros, Prospecção & Catálogo**: `partners`, `partner_prospect_activities`, `insurers`, `consortium_administrators`, `product_categories`, `products`, `partner_commission_rules`.
- **Comercial & CRM**: `campaigns`, `leads`, `lead_assignments`, `lead_activities`, `referrals`, `contact_messages`.
- **Cotação Multi-Provedor, Propostas & Contratos Verificáveis**: `quote_requests`, `quote_responses`, `proposals`, `contracts`, `policy_records`, `consortium_records`.
- **Comissões Legadas**: `commissions`, `commission_installments`, `commission_adjustments`.
- **Motor Inteligente de Remuneração, Contratos Dinâmicos, Repasses, Planos SaaS Privados & Auditoria (Migration 004 — 24 Tabelas)**:
  - Regras & Modelos: `remuneration_models`, `monetization_settings`, `remuneration_participants`, `remuneration_rules`, `remuneration_rule_versions`.
  - Contratos & Aceites Eletrônicos: `contract_templates`, `contract_versions`, `partner_contracts`, `contract_acceptances`, `contract_documents`.
  - Revenue Engine: `remuneration_calculations`, `remuneration_transactions`, `remuneration_adjustments`.
  - Repasses & Conciliação: `financial_accounts`, `payout_requests`, `payout_transactions`, `payout_reconciliations`.
  - Planos SaaS Privados & Billing: `subscription_plans`, `subscription_features`, `subscription_coupons`, `subscriptions`, `subscription_payments`, `billing_events`.
  - Trilha Imutável: `financial_audit_logs`.
- **Atendimento, Documentos, Fila, Integrações, Conteúdo & Conformidade**: `conversations`, `messages`, `notifications`, `notification_queue`, `documents`, `document_contents`, `consent_records`, `integrations`, `integration_logs`, `audit_logs`, `renewal_reminders`, `support_tickets`, `blog_posts`, `faq_items`, `rate_limit_buckets`.

## 3. RBAC Granular e Isolamento Multi-Organização / Parceiros (RLS)
- **9 Perfis Operacionais**: `super_admin`, `admin`, `commercial_manager`, `broker_susep`, `seller`, `support`, `finance`, `partner_admin` (+ `partner_agent`) e `customer`, com matriz de **32 permissões granulares** carregadas na sessão (`src/lib/auth.ts`).
- Todas as operações autenticadas executam dentro de `withRlsContext(ctx, fn)`, definindo via `SET LOCAL`: `app.role`, `app.user_id`, `app.organization_id`, `app.partner_id`, `app.customer_id` e `app.seller_id`.
- As políticas `FORCE ROW LEVEL SECURITY` em `002`, `003` e `004` garantem:
  - **Isolamento multi-organização (`app_same_org(organization_id)`)**: nenhum usuário de uma organização visualiza ou edita registros de outra organização.
  - **Isolamento absoluto de parceiros e corretores**: `partner_admin` / `partner_agent` acessa exclusivamente registros onde `partner_id = app.partner_id` (regras próprias, contratos, PDFs, cálculos, contas e repasses — nunca de terceiros); `broker_susep` / `seller` acessa apenas seu próprio escopo.
  - **Privacidade Comercial Estrita**: `subscription_plans`, `subscriptions`, `monetization_settings`, `contract_templates` e `financial_audit_logs` possuem acesso negado a clientes, parceiros, vendedores e público anônimo no PostgreSQL e nas APIs.

## 4. Motor Central de Cotações e Adaptadores Modulares
Localizado em `src/lib/integrations/engine.ts` e `src/lib/integrations/adapters/`:
- **Adaptadores independentes**: `httpJsonAdapter` (seguradoras, plataformas de multicálculo, administradoras, correspondentes) e `openInsuranceAdapter` (Open Insurance Brasil), com autenticação `oauth2`, `bearer`, `api_key` ou `none`, `field_mapping` e `product_mapping` configuráveis, `timeout_ms`, `retry_max` com backoff exponencial e `rate_limit_per_min` por conector.
- **Execução paralela (`executeMultiProviderQuote`)**: identifica todos os parceiros elegíveis para a categoria, consulta conectores ativos simultaneamente via `Promise.allSettled`, normaliza respostas reais em `proposals` com origem explícita (`api_automated`) e registra `quote_responses` + `integration_logs`. Para parceiros sem API ativa, encaminha honestamente em `manual_assisted` ou `partner_redirect` — nunca inventando preços.
- **Teste real de conectividade (`runRealIntegrationHealthCheck`)**: executa requisição HTTP real com proteção anti-SSRF, checa validade de credenciais (`credentials_expires_at`) e grava latência, status HTTP e eventual erro real em `integration_logs`.

## 5. Revenue Engine, Contratos Dinâmicos, Repasses e SaaS Privado
Localizado em `src/lib/revenue/` (`engine.ts`, `contracts.ts`, `audit.ts`):
- **Modelos A–F & Hierarquia de 4 Níveis**: `participant` > `partner` > `product` > `category`. Empates de mesma especificidade e prioridade são bloqueados automaticamente (`conflict_blocked` / `RULE_CONFLICT`) para intervenção administrativa.
- **Versionamento Não-Retroativo**: alterações de regras geram `remuneration_rule_versions` (`v1`, `v2`...) sem alterar cálculos já constituídos; alterações contratuais publicam nova `contract_versions` e exigem novo aceite eletrônico (`reacceptance_required`).
- **Adesão Obrigatória (6 Etapas)**: cadastro (`pending_review`) → análise administrativa (`approved_awaiting_contract`) → geração dinâmica + PDF SHA-256 (`pending_acceptance`) → leitura + concordância explícita desmarcada por padrão + reautenticação de senha (`POST /api/remuneration/contracts/[id]/accept`) → registro probatório (`contract_acceptances`) → ativação comercial (`active`). Contratos pendentes, recusados, expirados, revogados ou pendentes de reaceite bloqueiam novas operações automaticamente (`assertActiveCommercialContract`).
- **Ciclo Financeiro de 8 Estados**: `prevista`, `calculada`, `aprovada`, `faturada`, `recebida`, `disponivel`, `paga`, `estornada` (além de `conflict_blocked`), com idempotência absoluta por `operation_key`, recebimentos parciais, cancelamentos, estornos e conciliação bancária exigindo `bank_reference` verificável.
- **Planos SaaS Privados**: módulo `PLANOS E ASSINATURAS` inicia em `saas_publication_mode = 'in_preparation'`, invisível na landing page `/`, preparado para Stripe e Mercado Pago via `POST /api/webhooks/billing/[provider]` com validação HMAC-SHA256 e idempotência por `external_event_id`.

## 6. Gate Regulatório SUSEP 2026 e Confirmação Verificável de Contratação
- `verifySusepBrokerQualification()` (`src/lib/auth.ts`) valida `susep_code`, `susep_status = 'verified'`, vigência `susep_valid_until >= CURRENT_DATE` e segmento habilitado (Resolução CNSP nº 493/2026) antes de emitir propostas de seguros ou registrar contratações.
- `POST /api/proposals/[id]/accept` registra o aceite do cliente com contrato em `status = 'pending_docs'` e `partner_confirmation_status = 'awaiting_partner_confirmation'`.
- `POST /api/contracts/[id]/confirm` exige código/protocolo verificável do parceiro para efetivar o contrato como `active` (`confirmed_by_partner`), mover o lead para `venda_efetivada` e acionar o Revenue Engine de forma idempotente.

## 7. Referência Completa de Endpoints REST (53 Rotas)
- **Autenticação & Segurança**: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST|PUT /api/auth/reset-password`
- **Portal Público & Catálogo**: `GET /api/catalog`, `POST /api/consortium/simulate`, `GET /api/health`, `GET|POST|PATCH|DELETE /api/faq`, `GET|POST|PATCH /api/contact`, `POST /api/partners/apply`
- **Motor de Cotação, Propostas & Contratos**: `GET|POST /api/quotes`, `GET|POST|PATCH /api/proposals`, `POST /api/proposals/[id]/accept`, `POST /api/contracts/[id]/confirm`
- **CRM & Financeiro Base**: `GET|POST|PATCH /api/crm/leads`, `GET|POST|PATCH /api/crm/customers`, `GET|POST|PATCH /api/commissions`
- **Remuneração, Contratos Dinâmicos, Repasses, SaaS Privado & Auditoria (Privado)**: `GET|PATCH /api/remuneration/overview`, `GET|POST|PATCH /api/remuneration/rules`, `GET|POST|PATCH /api/remuneration/participants`, `GET|POST|PATCH /api/remuneration/contracts`, `POST /api/remuneration/contracts/[id]/accept`, `GET /api/remuneration/contracts/[id]/pdf`, `GET|POST|PATCH /api/remuneration/engine`, `GET|POST|PATCH /api/remuneration/payouts`, `GET|POST|PATCH /api/remuneration/saas`, `GET /api/remuneration/audit` (`format=json|csv|pdf`, `kind=audit|profitability`), `GET /api/remuneration/portal-summary`
- **Central de Parcerias, Integrações, Usuários & Relatórios**: `GET|POST /api/admin/partnerships`, `GET|POST|PUT /api/admin/integrations`, `GET|POST|PATCH /api/admin/users`, `GET /api/admin/overview`, `GET|POST /api/admin/manage`, `GET /api/reports`, `GET /api/reports/export` (`format=csv|pdf`), `GET|POST /api/automations/run`
- **Portais & Documentos**: `GET|PATCH /api/client/overview`, `GET|POST /api/client/lgpd`, `POST /api/client/documents`, `GET /api/documents/[id]`, `POST|PATCH /api/client/tickets`, `POST /api/client/chat`, `GET|PATCH|POST /api/partner/overview`, `GET /api/seller/overview`
- **IA & Webhooks**: `POST /api/ai-assistant`, `POST /api/webhooks/partners/[slug]`, `GET|POST /api/webhooks/whatsapp`, `POST /api/webhooks/billing/[provider]`

## 8. Matriz de Funcionalidades
Consulte [MATRIZ_FUNCIONALIDADES.md](./MATRIZ_FUNCIONALIDADES.md) para o mapeamento completo de status, testes executados e pendências externas de credenciais, contratos e validação jurídica.
