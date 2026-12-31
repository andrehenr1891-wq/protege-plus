# Documentação Técnica — PROTEGE+
**Plataforma SaaS Comercial de Seguros, Consórcios e Soluções Financeiras**

## 1. Arquitetura de Camadas
- **Frontend & SSR**: Next.js 16.5 (App Router, Server & Client Components, Turbopack), React 19, TypeScript estrito, Tailwind CSS v4, Lucide React e Recharts.
- **Backend API**: Route Handlers em Node.js Runtime (`src/app/api/**`), validação com Zod v4, rate limiting distribuído em PostgreSQL (`src/lib/rate-limit.ts`) e métricas customizadas `@vercel/functions` (`metric()`).
- **Banco de Dados**: PostgreSQL 16 (**47 tabelas** via migrations idempotentes `001_schema.sql`, `002_rls_policies.sql` e `003_operational_saas_upgrade.sql`, espelhadas em `supabase/migrations/`) com `FORCE ROW LEVEL SECURITY` sob role não-superusuário `protege_app` e contexto transacional `SET LOCAL` (`src/lib/db.ts`).
- **Segurança & Criptografia**:
  - Senhas com `crypto.scryptSync` + salt aleatório por usuário + `crypto.timingSafeEqual` (`src/lib/crypto.ts`).
  - Sessões armazenadas em `auth_sessions` com hash SHA-256 e cookie `HttpOnly`, `SameSite=Lax`, `Secure` em produção.
  - Credenciais de APIs de parceiros criptografadas em repouso com **AES-256-GCM** (`CREDENTIALS_ENCRYPTION_KEY`) exclusivamente no servidor — nunca expostas ao frontend.
  - Proteção **anti-SSRF** (`assertSafeOutboundUrl`) em todas as chamadas HTTP de conectores externos (bloqueio de `localhost`, IPs privados RFC1918, loopback e metadata cloud).
  - Webhooks de parceiros e WhatsApp Business validados com **HMAC-SHA256**.
  - Armazenamento durável de documentos em `document_contents` (`BYTEA` sob `FORCE ROW LEVEL SECURITY`) com download autenticado via `GET /api/documents/[id]`.

## 2. Modelo Relacional (47 Tabelas)
- **Identidade, Multi-Tenancy & RBAC (9 Perfis / 24 Permissões)**: `organizations`, `roles`, `permissions`, `role_permissions`, `auth_users`, `auth_sessions`, `password_reset_tokens`, `profiles`, `sellers`, `customers`.
- **Parceiros, Prospecção & Catálogo**: `partners`, `partner_prospect_activities`, `insurers`, `consortium_administrators`, `product_categories`, `products`, `partner_commission_rules`.
- **Comercial & CRM**: `campaigns`, `leads`, `lead_assignments`, `lead_activities`, `referrals`, `contact_messages`.
- **Cotação Multi-Provedor, Propostas & Contratos Verificáveis**: `quote_requests`, `quote_responses`, `proposals`, `contracts`, `policy_records`, `consortium_records`.
- **Financeiro, Conciliação & Comissões**: `commissions`, `commission_installments`, `commission_adjustments`.
- **Atendimento, Documentos, Fila, Integrações, Conteúdo & Conformidade**: `conversations`, `messages`, `notifications`, `notification_queue`, `documents`, `document_contents`, `consent_records`, `integrations`, `integration_logs`, `audit_logs`, `renewal_reminders`, `support_tickets`, `blog_posts`, `faq_items`, `rate_limit_buckets`.

## 3. RBAC Granular e Isolamento Multi-Organização / Parceiros (RLS)
- **9 Perfis Operacionais**: `super_admin`, `admin`, `commercial_manager`, `broker_susep`, `seller`, `support`, `finance`, `partner_admin` (+ `partner_agent`) e `customer`, com matriz de **24 permissões granulares** carregadas na sessão (`src/lib/auth.ts`).
- Todas as operações autenticadas executam dentro de `withRlsContext(ctx, fn)`, definindo via `SET LOCAL`: `app.role`, `app.user_id`, `app.organization_id`, `app.partner_id`, `app.customer_id` e `app.seller_id`.
- As políticas `FORCE ROW LEVEL SECURITY` em `002_rls_policies.sql` e `003_operational_saas_upgrade.sql` garantem:
  - **Isolamento multi-organização (`app_same_org(organization_id)`)**: nenhum usuário de uma organização visualiza ou edita registros de outra organização.
  - **Isolamento de parceiros**: `partner_admin` / `partner_agent` acessa exclusivamente registros onde `partner_id = app.partner_id`.
  - **Isolamento de clientes e vendedores**: `customer` acessa apenas `customer_id = app.customer_id`; `seller` acessa apenas seus leads/propostas/comissões.
  - **Isolamento de notificações e fila**: leitura/alteração restrita ao destinatário ou staff; notificações cross-user disparadas pelo sistema após validação RLS da ação de origem.

## 4. Motor Central de Cotações e Adaptadores Modulares
Localizado em `src/lib/integrations/engine.ts` e `src/lib/integrations/adapters/`:
- **Adaptadores independentes**: `httpJsonAdapter` (seguradoras, plataformas de multicálculo, administradoras, correspondentes) e `openInsuranceAdapter` (Open Insurance Brasil), com autenticação `oauth2`, `bearer`, `api_key` ou `none`, `field_mapping` e `product_mapping` configuráveis, `timeout_ms`, `retry_max` com backoff exponencial e `rate_limit_per_min` por conector.
- **Execução paralela (`executeMultiProviderQuote`)**: identifica todos os parceiros elegíveis para a categoria, consulta conectores ativos simultaneamente via `Promise.allSettled`, normaliza respostas reais em `proposals` com origem explícita (`api_automated`) e registra `quote_responses` + `integration_logs`. Para parceiros sem API ativa, encaminha honestamente em `manual_assisted` ou `partner_redirect` — nunca inventando preços.
- **Teste real de conectividade (`runRealIntegrationHealthCheck`)**: executa requisição HTTP real com proteção anti-SSRF, checa validade de credenciais (`credentials_expires_at`) e grava latência, status HTTP e eventual erro real em `integration_logs`.

## 5. Gate Regulatório SUSEP 2026 e Confirmação Verificável de Contratação
- `verifySusepBrokerQualification()` (`src/lib/auth.ts`) valida `susep_code`, `susep_status = 'verified'`, vigência `susep_valid_until >= CURRENT_DATE` e segmento habilitado (Resolução CNSP nº 493/2026) antes de emitir propostas de seguros ou registrar contratações.
- `POST /api/proposals/[id]/accept` registra o aceite do cliente com contrato em `status = 'pending_docs'` e `partner_confirmation_status = 'awaiting_partner_confirmation'`.
- `POST /api/contracts/[id]/confirm` exige código/protocolo verificável do parceiro (e número de apólice ou grupo/cota) para efetivar o contrato como `active` (`confirmed_by_partner`) e mover o lead para `venda_efetivada`.

## 6. Referência Completa de Endpoints REST
- **Autenticação & Segurança**: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST|PUT /api/auth/reset-password`
- **Portal Público & Catálogo**: `GET /api/catalog`, `POST /api/consortium/simulate`, `GET /api/health`, `GET|POST|PATCH|DELETE /api/faq`, `GET|POST|PATCH /api/contact`, `POST /api/partners/apply`
- **Motor de Cotação, Propostas & Contratos**: `GET|POST /api/quotes`, `GET|POST|PATCH /api/proposals`, `POST /api/proposals/[id]/accept`, `POST /api/contracts/[id]/confirm`
- **CRM & Financeiro**: `GET|POST|PATCH /api/crm/leads`, `GET|POST|PATCH /api/crm/customers`, `GET|POST|PATCH /api/commissions`
- **Central de Parcerias, Integrações, Usuários & Relatórios**: `GET|POST /api/admin/partnerships`, `GET|POST|PUT /api/admin/integrations`, `GET|POST|PATCH /api/admin/users`, `GET /api/admin/overview`, `GET|POST /api/admin/manage`, `GET /api/reports`, `GET /api/reports/export` (`format=csv|pdf`), `GET|POST /api/automations/run`
- **Portais & Documentos**: `GET|PATCH /api/client/overview`, `GET|POST /api/client/lgpd`, `POST /api/client/documents`, `GET /api/documents/[id]`, `POST|PATCH /api/client/tickets`, `POST /api/client/chat`, `GET|PATCH|POST /api/partner/overview`, `GET /api/seller/overview`
- **IA & Webhooks**: `POST /api/ai-assistant`, `POST /api/webhooks/partners/[slug]`, `GET|POST /api/webhooks/whatsapp`

## 7. Matriz de Funcionalidades
Consulte [MATRIZ_FUNCIONALIDADES.md](./MATRIZ_FUNCIONALIDADES.md) para o mapeamento completo de status, testes executados e pendências externas de credenciais/contratos.
