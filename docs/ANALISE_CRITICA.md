# Análise Crítica do Projeto — PROTEGE+
**Marketplace Brasileiro de Seguros, Consórcios e Soluções Financeiras**
*Elaborada previamente ao desenvolvimento, conforme Seção 23 do Prompt Mestre (Referência normativa: Dezembro/2026).*

---

## 1. Riscos Regulatórios e Jurídicos (Crítico)

| Risco | Base Normativa Aplicável | Impacto | Mitigação Arquitetural Implementada |
| :--- | :--- | :--- | :--- |
| **Intermediação irregular de seguros ou recebimento indevido de corretagem** | Lei nº 4.594/1964, Decreto-Lei nº 73/1966, **Resolução CNSP nº 493/2026** (vigência a partir de **jan/2027**, instituindo habilitação por segmento e reforço à autorregulação), **Resoluções Susep nº 111/2026 e nº 112/2026** (dez/2026) | Multas administrativas, suspensão operacional, nulidade de contratos de comissão e responsabilização civil/penal | **Gate técnico obrigatório no backend e no banco**: criação/aprovação de propostas de seguros (`segment = 'seguros'`), contratação e apuração de comissão de corretagem exigem `responsible_broker_profile_id` com `susep_code` válido, `susep_status = 'verified'`, `susep_valid_until >= hoje` e segmento habilitado. Tentativas bloqueadas geram `HTTP 403` e registro imutável em `audit_logs`. |
| **Descumprimento do Novo Marco Legal dos Seguros** | **Lei nº 15.040/2024** (em vigor desde dez/2025) e **Resolução CNSP nº 496/2026** (seguros de danos) | Nulidade de cláusulas obscuras, responsabilidade solidária por omissão de exclusões/franquias e prazos de aceitação/sinistro | Comparador exibe obrigatoriamente coberturas, franquia, limites de indenização, assistências, **exclusões relevantes**, condições especiais e validade da proposta; vedada a classificação automática do menor preço como "melhor opção". |
| **Prevenção à Lavagem de Dinheiro (PLD/FTP)** | **Normas Susep de PLD/FTP atualizadas em 2026 (Res. Susep nº 40/2026)** | Sanções administrativas a corretores e parceiros | Registro completo de identificação do proponente (CPF/CNPJ), origem da operação, trilha de auditoria (`audit_logs`) e rastreabilidade de contratos/comissões. |
| **Promessa ilícita em consórcios ou atuação como administradora** | **Lei nº 11.795/2008**, **Resolução BCB nº 285/2023** (alt. Res. BCB 362/2023 e 381/2024) e CDC | Autuação pelo BCB/Procon e condenação judicial por propaganda enganosa | Simulador discrimina taxa de administração, fundo de reserva, seguro, índice de reajuste e regras de lance/sorteio; identifica explicitamente `estimativa` vs `proposta oficial`; proíbe promessa de contemplação imediata e deixa explícito que a PROTEGE+ **não** é administradora nem seguradora. |
| **Tratamento indevido de dados pessoais e sensíveis** | **LGPD (Lei nº 13.709/2018)** | Multas de até 2% do faturamento (limite R\$ 50M/infração) e bloqueio de base | Tabela `consent_records` com versão de política, IP, user-agent e timestamp; controle granular de preferências de comunicação; autoatendimento no Painel do Cliente para **exportação (Art. 18, V)** e **solicitação de exclusão/anonimização (Art. 18, VI)**; isolamento por RLS no PostgreSQL. |
| **Remuneração irregular em Programa de Indicação** | Normas SUSEP (restrições a divisão de corretagem com não-habilitados) e regras contratuais de parceiros | Risco de descaracterização de indicação em agenciamento ilegal | Tabela `referrals` exige campo `legal_validation_status` (`pending_legal_review` / `approved` / `ineligible_regulated_product`) antes de liberar qualquer premiação. |

> [!IMPORTANT]
> **Pendência Jurídica Pré-Operação Comercial**: Antes da abertura ao público com vendas reais e repasses financeiros, o modelo societário (ex.: constituição de corretora de seguros habilitada na SUSEP ou contrato de distribuição/representação comercial com corretoras e administradoras parceiras), os Termos de Uso, a Política de Privacidade e as regras do Programa de Indicação devem ser formalmente revisados por advogado especializado em Direito Securitário, Regulatório Financeiro e LGPD.

---

## 2. Riscos Comerciais

1. **Assimetria de Integração das Seguradoras/Administradoras**: Operações nascentes raramente obtêm credenciais de API de cotação instantânea no Dia 1.
   - *Mitigação*: Motor de cotação projetado com **3 modalidades reais desde o MVP** (`manual_assisted`, `partner_redirect`, `api_automated`), permitindo realizar vendas reais no primeiro dia via cotação manual assistida e migrar cada parceiro para API conforme contratos forem assinados.
2. **Ilusão de Caixa por Comissões Previstas e Estornos (Chargeback)**: Contabilizar comissão futura como receita recebida gera crise de fluxo de caixa quando há cancelamento de apólice ou inadimplência de cota de consórcio.
   - *Mitigação*: Separação estrita de **5 estados financeiros** (`contratada`, `prevista`, `aprovada`, `recebida`, `estornada`), controle de parcelas (`commission_installments`), lançamentos de estorno/cancelamento (`commission_adjustments`) e cálculo automático de comissão líquida e repasse a vendedores.
3. **Duplicidade de Leads e Conflito entre Vendedores**: Mesmo cliente enviando múltiplas cotações gerando disputa de comissão.
   - *Mitigação*: Chave de deduplicação por telefone/e-mail normalizados + categoria em janela ativa, registro de histórico de atribuições (`lead_assignments`) e regras configuráveis de distribuição (round-robin ponderado por `lead_distribution_weight`).
4. **Risco de Reputação por Ofertas Fictícias**: Exibir preços "chutados" destrói credibilidade e viola o CDC.
   - *Mitigação*: Flag estrutural `is_demo` separando claramente o ambiente demonstrativo da operação comercial real; produtos indisponíveis nunca aceitam cotação como oferta pronta; IA estritamente bloqueada de inventar preços ou condições.

---

## 3. Riscos Técnicos

1. **Vazamento de Dados Entre Parceiros (Multi-tenancy)**: Um parceiro visualizando leads, propostas ou taxas de comissão de concorrentes inviabiliza o marketplace.
   - *Mitigação*: Dupla camada de defesa — autorização RBAC server-side em todas as rotas API **+** políticas nativas de **PostgreSQL Row-Level Security (`FORCE ROW LEVEL SECURITY`)** executadas sob role não-superusuário (`protege_app`) com contexto transacional (`SET LOCAL app.user_id`, `app.role`, `app.partner_id`, `app.org_id`).
2. **Exposição de Credenciais de Parceiros no Frontend**: Chaves de API de seguradoras/WhatsApp nunca podem trafegar no cliente.
   - *Mitigação*: Credenciais criptografadas em repouso com **AES-256-GCM** no servidor (`src/lib/crypto.ts`) usando chave de ambiente (`CREDENTIALS_ENCRYPTION_KEY`), nunca retornadas nas respostas da API, e payloads sanitizados em `integration_logs`.
3. **Segurança de Sessão e Senhas**: Autenticação improvisada compromete dados sensíveis (CPF, placas, documentos, comissões).
   - *Mitigação*: Hash `scrypt` com salt aleatório por usuário + comparação em tempo constante (`crypto.timingSafeEqual`), cookies `HttpOnly`, `SameSite=Lax`, `Secure` em produção, tokens de sessão hasheados em banco (`auth_sessions`) e fluxo real de recuperação de senha com token temporário de uso único.
4. **Escalabilidade e Portabilidade de Banco**: Evitar lock-in ou falhas em build serverless (Vercel).
   - *Mitigação*: PostgreSQL 16 puro com `pg` pool lazy-initialized + `attachDatabasePool` do `@vercel/functions`, migrations SQL puras compatíveis tanto com PostgreSQL local/Docker quanto com **Supabase** e **Neon** na Vercel.

---

## 4. Riscos Operacionais

1. **Gargalo no Processo Manual Assistido**: Sem CRM estruturado, solicitações se perdem entre WhatsApp e planilhas.
   - *Mitigação*: Integração nativa entre motor de cotação → CRM Kanban de 11 etapas → tarefas/lembretes → painel do parceiro → notificação automática ao cliente.
2. **Perda de Renovações de Apólices**: A renovação é a principal fonte de margem recorrente em seguros.
   - *Mitigação*: Tabela `renewal_reminders` gerada automaticamente na emissão da apólice (60, 30 e 15 dias antes do vencimento) com alertas no Painel Admin, Vendedor e Painel do Cliente.
3. **Alucinação ou Aconselhamento Indevido pelo Assistente IA**: IA prometendo cobertura inexistente ou atuando como consultora regulada.
   - *Mitigação*: Guardrails programáticos + prompt de sistema restritivo que consulta apenas dados reais cadastrados no banco, insere aviso de caráter informativo e oferece transbordo imediato para consultor/corretor humano habilitado.
