# Documentação Técnica — PROTEGE+
**Marketplace Brasileiro de Seguros, Consórcios e Soluções Financeiras**

## 1. Arquitetura de Camadas
- **Frontend & SSR**: Next.js 16.5 (App Router, Server & Client Components), React 19, TypeScript, Tailwind CSS v4, Lucide React e Recharts.
- **Backend API**: Route Handlers em Node.js Runtime (Fluid Compute ready, sem Edge runtime legado) em `src/app/api/**`, validação estrita com Zod v4 e métricas `@vercel/functions` (`metric()`).
- **Banco de Dados**: PostgreSQL 16 (41 tabelas — todas as 34 entidades especificadas + 7 auxiliares normalizadas) com `FORCE ROW LEVEL SECURITY` sob role não-superusuário `protege_app` e contexto transacional `SET LOCAL` (`src/lib/db.ts`).
- **Segurança & Criptografia**:
  - Senhas com `crypto.scryptSync` + salt aleatório por usuário + `crypto.timingSafeEqual` (`src/lib/crypto.ts`).
  - Sessões armazenadas em `auth_sessions` com token SHA-256 e cookie `HttpOnly`, `SameSite=Lax`, `Secure` em produção.
  - Credenciais de APIs de parceiros criptografadas em repouso com **AES-256-GCM** (`CREDENTIALS_ENCRYPTION_KEY`) exclusivamente no servidor — nunca expostas no frontend.
  - Webhooks de parceiros e WhatsApp Business validados com **HMAC-SHA256**.

## 2. Modelo Relacional (41 Tabelas)
- **Identidade & RBAC**: `organizations`, `roles`, `permissions`, `role_permissions`, `auth_users`, `auth_sessions`, `password_reset_tokens`, `profiles`, `sellers`, `customers`.
- **Parceiros & Catálogo**: `partners`, `insurers`, `consortium_administrators`, `product_categories`, `products`, `partner_commission_rules`.
- **Comercial & CRM**: `campaigns`, `leads`, `lead_assignments`, `lead_activities`, `referrals`.
- **Cotação, Propostas & Contratos**: `quote_requests`, `quote_responses`, `proposals`, `contracts`, `policy_records`, `consortium_records`.
- **Financeiro & Comissões**: `commissions`, `commission_installments`, `commission_adjustments`.
- **Atendimento, Documentos, Integrações & Conformidade**: `conversations`, `messages`, `notifications`, `documents`, `consent_records`, `integrations`, `integration_logs`, `audit_logs`, `renewal_reminders`, `support_tickets`, `blog_posts`.

## 3. Isolamento Multi-Tenant / Parceiros (RLS)
Todas as consultas autenticadas executam dentro de `withRlsContext(ctx, fn)`, que aplica `SET LOCAL` para `app.role`, `app.user_id`, `app.partner_id`, `app.customer_id` e `app.seller_id`. As políticas `FORCE ROW LEVEL SECURITY` em `db/migrations/002_rls_policies.sql` asseguram que:
- `partner_admin` / `partner_agent` só lê e modifica registros onde `partner_id = app.partner_id` em `leads`, `quote_requests`, `proposals`, `contracts`, `commissions`, `documents`, `integrations` e `products`.
- `customer` só acessa seus próprios registros (`customer_id = app.customer_id`).
- `seller` só acessa leads, solicitações, propostas e comissões vinculados a `seller_id = app.seller_id`.

## 4. Gate Regulatório SUSEP 2026
Implementado em `verifySusepBrokerQualification()` (`src/lib/auth.ts`) e aplicado em `/api/proposals` (`POST`) e `/api/proposals/[id]/accept` (`POST`):
- Verifica `susep_code` preenchido, `susep_status = 'verified'`, `susep_valid_until >= CURRENT_DATE` e aderência ao segmento do produto (`susep_segments`, conforme Resolução CNSP nº 493/2026).
- Bloqueia com `HTTP 403` (`SUSEP_QUALIFICATION_REQUIRED`) e registra evento `compliance.susep_gate_blocked` / `compliance.susep_contract_blocked` em `audit_logs`.

## 5. Referência de Endpoints REST
- **Autenticação**: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST|PUT /api/auth/reset-password`
- **Catálogo & Simulador**: `GET /api/catalog`, `POST /api/consortium/simulate`, `GET /api/health`
- **Cotação & Propostas**: `GET|POST /api/quotes`, `GET|POST /api/proposals`, `POST /api/proposals/[id]/accept`
- **CRM & Comissões**: `GET|PATCH /api/crm/leads`, `GET|PATCH /api/commissions`
- **Portais**: `GET|PATCH /api/client/overview`, `GET|POST /api/client/lgpd`, `POST /api/client/documents`, `POST|PATCH /api/client/tickets`, `POST /api/client/chat`, `GET /api/partner/overview`, `GET /api/seller/overview`, `GET /api/admin/overview`, `GET|POST /api/admin/manage`
- **IA & Webhooks**: `POST /api/ai-assistant`, `POST /api/webhooks/partners/[slug]`, `GET|POST /api/webhooks/whatsapp`

## 6. Métricas Customizadas (`@vercel/functions`)
Emitidas em operações críticas: `auth.register`, `auth.register_duration_ms`, `auth.login`, `auth.login_duration_ms`, `consortium.simulated`, `quotes.created`, `quotes.duration_ms`, `proposals.created`, `contracts.closed`, `commissions.updated`, `ai.assistant_query`, `ai.assistant_duration_ms`, `webhooks.received`.
