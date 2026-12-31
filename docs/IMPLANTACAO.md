# Guia de Implantação — PROTEGE+

## 1. Ambiente Local (Docker PostgreSQL 16 + Next.js 16)

```bash
# 1. Subir PostgreSQL 16
docker compose up -d

# 2. Configurar variáveis de ambiente
cp .env.example .env.local
# Edite SESSION_SECRET e CREDENTIALS_ENCRYPTION_KEY (64 caracteres hex)

# 3. Instalar dependências
npm install

# 4. Aplicar schema (41 tabelas + FORCE ROW LEVEL SECURITY) e seed demonstrativo isolado
npm run db:setup

# 5. Executar testes automatizados (unitários + integração PostgreSQL + isolamento RLS + SUSEP)
npm test

# 6. Iniciar servidor de desenvolvimento
npm run dev
```

## 2. Implantação em Produção (Vercel + Supabase / Neon + GitHub)

### Opção A — Supabase (Marketplace Vercel)
1. Conecte o repositório GitHub à Vercel (`vercel link`).
2. Instale a integração nativa Supabase (`vercel integration add supabase`) ou conecte seu projeto Supabase existente.
3. Aplique as migrations em `supabase/migrations/`:
   - `20261231000100_schema.sql`
   - `20261231000200_rls_policies.sql`
4. Crie uma role de aplicação sem privilégio `BYPASSRLS` (`protege_app`) para a string `DATABASE_URL` usada em runtime (mantendo `DATABASE_ADMIN_URL` apenas em pipeline de migration).

### Opção B — Neon Postgres (Marketplace Vercel)
1. Instale a integração Neon (`vercel integration add neon`) para provisionar `DATABASE_URL` e `DATABASE_URL_POOLED`.
2. Execute `DATABASE_ADMIN_URL=<direct-url> npm run db:migrate`.
3. Para dados iniciais sem registros fictícios em produção, popule apenas `roles`, `permissions`, `product_categories` e `blog_posts` (ou execute `db:seed` exclusivamente em ambiente de homologação/staging).

### Variáveis de Ambiente Obrigatórias na Vercel
- `DATABASE_URL` / `DATABASE_URL_POOLED` (role `protege_app` sem superusuário para garantir RLS)
- `SESSION_SECRET` (mín. 32 bytes aleatórios)
- `CREDENTIALS_ENCRYPTION_KEY` (64 caracteres hex — AES-256-GCM para credenciais de parceiros)
- `NEXT_PUBLIC_APP_URL` (domínio de produção)
- Opcionais: `AI_GATEWAY_API_KEY`, `AI_MODEL_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `BLOB_READ_WRITE_TOKEN`

## 3. Checklist Pré-Operação Comercial (Obrigatório)
1. Revisão jurídica do modelo societário, Termos de Uso, Política de Privacidade e regras do Programa de Indicação por advogado especialista em Direito Securitário e LGPD.
2. Cadastro e verificação documental do registro SUSEP ativo (por segmento — Resolução CNSP nº 493/2026) de todos os corretores responsáveis.
3. Remoção ou filtragem de todos os registros marcados com `is_demo = TRUE` antes da abertura ao público.
4. Configuração de provedor transacional de e-mail (para recuperação de senha e alertas) e armazenamento em nuvem (Vercel Blob privado / Supabase Storage) para documentos.
5. Configuração de monitoramento e drains na Vercel (`vc metrics schema` e `vc logs`).
