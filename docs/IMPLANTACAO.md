# Guia de Implantação e Operação — PROTEGE+

## 1. Ambiente Local (Docker PostgreSQL 16 + Next.js 16)

```bash
# 1. Subir PostgreSQL 16
docker compose up -d

# 2. Configurar variáveis de ambiente
cp .env.example .env.local
# Preencha SESSION_SECRET (>=32 bytes) e CREDENTIALS_ENCRYPTION_KEY (64 caracteres hex)

# 3. Instalar dependências
npm install

# 4. Aplicar todas as migrations (71 tabelas + RBAC 9 perfis / 32 permissões + FORCE RLS multi-org) e seed de homologação
npm run db:setup

# 5. Validar lint, tipos, build e suíte completa (39 testes: unitários + RLS + E2E + 24 cenários de remuneração/contratos/SaaS)
npm run lint
npm run typecheck
npm run build
PORT=3000 HOSTNAME=127.0.0.1 npm run start &
RUN_E2E_HTTP=1 npm test
```

## 2. Implantação em Produção (Vercel + Neon Postgres / Supabase + GitHub)

O script `scripts/vercel-build.mjs` executa automaticamente as migrations idempotentes (`001_schema.sql`, `002_rls_policies.sql`, `003_operational_saas_upgrade.sql`, `004_remuneration_contracts_saas.sql`) durante o build na Vercel sempre que `DATABASE_ADMIN_URL` ou `DATABASE_URL` estiver configurada.

### Opção A — Neon Postgres (Marketplace Vercel — Produção Atual)
1. Conecte o repositório `andrehenr1891-wq/protege-plus` à Vercel (`protege-plus`).
2. Provisione o Neon Postgres (variáveis `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `POSTGRES_URL`).
3. Em cada push para `main`, `scripts/vercel-build.mjs` aplica todas as migrations idempotentes (71 tabelas) e compila a aplicação.

### Opção B — Supabase (Marketplace Vercel)
1. Aplique as migrations espelhadas em `supabase/migrations/`:
   - `20261231000100_schema.sql`
   - `20261231000200_rls_policies.sql`
   - `20261231000300_operational_saas_upgrade.sql`
   - `20261231000400_remuneration_contracts_saas.sql`
2. Configure `DATABASE_URL` usando a role `protege_app` (sem `BYPASSRLS`) em runtime e `DATABASE_ADMIN_URL` apenas no build/migration.

### Variáveis de Ambiente na Vercel

#### Obrigatórias (Infraestrutura Core)
- `DATABASE_URL` / `DATABASE_URL_UNPOOLED` (PostgreSQL 16)
- `SESSION_SECRET` (mín. 32 bytes aleatórios para assinatura de sessões)
- `CREDENTIALS_ENCRYPTION_KEY` (64 caracteres hex — AES-256-GCM para credenciais de parceiros e contas bancárias/PIX)
- `NEXT_PUBLIC_APP_URL` (ex.: `https://protege-plus-seven.vercel.app` ou domínio customizado)

#### Opcionais (Provedores Externos Reais — Ativação Comercial)
- **Gateways de Cobrança SaaS (Módulo Privado PLANOS E ASSINATURAS — sem chaves permanece em `awaiting_gateway` e `in_preparation`)**:
  - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (webhook: `POST /api/webhooks/billing/stripe`)
  - `MERCADO_PAGO_ACCESS_TOKEN`, `MERCADO_PAGO_WEBHOOK_SECRET` (webhook: `POST /api/webhooks/billing/mercado_pago`)
- **E-mail Transacional** (escolha um provedor; sem chave, a fila registra `awaiting_provider` sem simular envio):
  - `RESEND_API_KEY` + `MAIL_FROM` (ex.: `PROTEGE+ <noreply@seudominio.com.br>`)
  - ou `POSTMARK_SERVER_TOKEN` + `MAIL_FROM`
  - ou `SMTP_WEBHOOK_URL` + `SMTP_WEBHOOK_TOKEN` + `MAIL_FROM`
- **WhatsApp Business Cloud API (Meta)**:
  - `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
- **Agendamento Automático de Filas e Alertas**:
  - `AUTOMATIONS_CRON_SECRET` (usado no header `x-cron-secret` ao chamar `POST /api/automations/run`)
- **Assistente Virtual IA (Vercel AI Gateway)**:
  - `AI_GATEWAY_API_KEY`, `AI_MODEL_ID`

## 3. Checklist Pré-Operação Comercial (Obrigatório)
1. **Revisão Jurídica & Tributária**: validação formal das minutas contratuais dinâmicas (`partner-adhesion-v1`, `broker-adhesion-v1`), regras de remuneração tecnológica vs. corretagem (Resolução CNSP nº 493/2026 / SUSEP), distribuição de consórcios (Resolução BCB nº 285/2023), Termos de Uso, Política de Privacidade, consentimentos LGPD e Programa de Indicação.
2. **Habilitação SUSEP 2026**: cadastrar corretores reais com código SUSEP verificado por segmento em **Admin → Governança, Usuários & FAQ** e colher o aceite eletrônico do contrato de adesão antes da ativação comercial.
3. **Contratos, Regras & Homologação de Fornecedores**: cadastrar e homologar parceiros reais na **Central de Parcerias**, configurar regras comerciais no módulo **REMUNERAÇÃO E MONETIZAÇÃO**, colher aceite eletrônico autenticado e configurar credenciais reais de API na **Central de Integrações** validando o botão *Testar Conexão*.
4. **Provedores Externos & Cron**: configurar provedor de e-mail transacional, credenciais de gateway SaaS (quando decidir comercializar planos) e agendar `POST /api/automations/run` com `x-cron-secret`.
5. **Remoção de Dados de Homologação (`is_demo = TRUE`)**: limpar/desativar contas `.demo` e registros marcados com `is_demo = TRUE` antes da abertura comercial ao público.
