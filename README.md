# PROTEGE+ — Marketplace de Seguros, Consórcios e Soluções Financeiras

> **Proteção inteligente. Conquistas planejadas.**

Plataforma comercial full-stack (Next.js 16, React 19, TypeScript, Tailwind CSS v4, PostgreSQL 16 com `FORCE ROW LEVEL SECURITY`) projetada para cotação, comparação, distribuição e gestão comercial de seguros, consórcios e soluções financeiras por meio de parceiros devidamente autorizados pela SUSEP e pelo Banco Central do Brasil.

## Principais Módulos Entregues
- **Site Público & Catálogo Modular (`/`, `/produtos`, `/produtos/[slug]`)**: 18 categorias (8 Seguros, 6 Consórcios, 4 Soluções Financeiras) com formulários dinâmicos, regras comerciais e bloqueio de produtos indisponíveis.
- **Motor de Cotação Inteligente (`/cotacao`)**: 3 modalidades reais (`manual_assisted`, `partner_redirect`, `api_automated`), deduplicação de leads (30 dias), distribuição ponderada SUSEP-aware e consentimento LGPD.
- **Comparador Neutro de Seguros (`/comparador`)**: comparação lado a lado de prêmio, franquia, limites, assistências, exclusões relevantes e validade — sem classificar automaticamente a mais barata como melhor.
- **Simulador Transparente de Consórcios (`/consorcios/simulador`)**: custos discriminados (fundo comum, taxa de administração, fundo de reserva, seguro), comparador entre administradoras BCB, projeção educativa de lance e avisos legais da Resolução BCB nº 285/2023.
- **Meu Painel de Proteção (`/cliente`)**: apólices, vencimentos, consórcios, cotações, propostas, upload de documentos com SHA-256, chat, chamados, programa de indicação e autoatendimento LGPD (exportação JSON e pedido de exclusão).
- **Painel Super Administrador (`/admin`)**: Dashboard Recharts com separação estrita entre comissão prevista, aprovada, recebida (caixa) e estornada; CRM Kanban de 11 etapas; módulo financeiro de comissões/parcelas/estornos/cenários; gestão de parceiros/produtos/SUSEP; conectores com credenciais criptografadas (AES-256-GCM) e webhooks HMAC; radar regulatório SUSEP 2026 e trilha imutável de auditoria.
- **Portal de Parceiros (`/parceiro`)**: ambiente isolado via PostgreSQL `FORCE ROW LEVEL SECURITY`.
- **Painel de Vendedores/Corretores (`/vendedor`)**: carteira individual, status de habilitação SUSEP por segmento, renovações e extrato de repasses.
- **Assistente Virtual com Guardrails + Blog Educativo SEO (`/educacao`)**.

## Documentação Adicional
- [Análise Crítica de Riscos](docs/ANALISE_CRITICA.md)
- [Arquitetura Técnica](docs/ARQUITETURA_TECNICA.md)
- [Guia de Implantação](docs/IMPLANTACAO.md)

## Execução Rápida
```bash
docker compose up -d
npm install
npm run db:setup
npm test
npm run dev
```
