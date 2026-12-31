import type { PoolClient } from 'pg';

export interface AssistantReply {
  answer: string;
  suggestedAction?: {
    label: string;
    href: string;
  };
  needsHumanHandoff: boolean;
  detectedSegment?: 'seguros' | 'consorcios' | 'solucoes_financeiras' | null;
  source: 'ai_gateway' | 'grounded_knowledge_engine';
  disclaimer: string;
}

const COMPLIANCE_DISCLAIMER =
  'Atendimento informativo da assistente virtual PROTEGE+. Não inventamos preços, coberturas ou condições contratuais e não substituímos a validação de um corretor habilitado na SUSEP ou consultor autorizado.';

const SYSTEM_PROMPT = `Você é a Assistente Virtual oficial da PROTEGE+ ("Proteção inteligente. Conquistas planejadas."), marketplace brasileiro de seguros, consórcios e soluções financeiras.
REGRAS INVIOLÁVEIS DE CONFORMIDADE:
1. A PROTEGE+ é um marketplace tecnológico e de distribuição comercial — NUNCA diga que a PROTEGE+ é seguradora ou administradora de consórcios.
2. NUNCA invente preços, parcelas, franquias, taxas, coberturas ou condições contratuais que não estejam nos dados reais fornecidos no contexto.
3. NUNCA prometa contemplação imediata em consórcios (conforme Resolução BCB nº 285/2023, contemplação ocorre somente por sorteio ou lance).
4. NUNCA emita aconselhamento profissional regulado de seguros sem ressaltar que a contratação e recomendação formal dependem de corretor habilitado na SUSEP (Resolução CNSP nº 493/2026 e Lei 15.040/2024).
5. Oriente claramente sobre documentação necessária, termos técnicos (franquia, sinistro, carência, lance livre/fixo/embutido, fundo de reserva, CET) e convide o cliente a preencher a cotação oficial ou falar com um consultor humano habilitado.
Responda sempre em português brasileiro claro, objetivo e acolhedor.`;

function detectIntent(message: string): {
  segment: 'seguros' | 'consorcios' | 'solucoes_financeiras' | null;
  wantsHuman: boolean;
  wantsPrice: boolean;
  topic: string;
} {
  const m = message.toLowerCase();
  const wantsHuman = /(humano|corretor|consultor|atendente|falar com algu[eé]m|whatsapp|telefone|ligar)/.test(m);
  const wantsPrice = /(quanto custa|pre[çc]o|valor exato|valor da parcela|or[çc]amento|cota[çc][ãa]o)/.test(m);

  if (/(cons[óo]rcio|lance|contempla|sorteio|incc|administradora|carta de cr[ée]dito|fundo de reserva)/.test(m)) {
    return { segment: 'consorcios', wantsHuman, wantsPrice, topic: 'consorcio' };
  }
  if (/(financiamento|cr[ée]dito|refinanciamento|cet|empr[ée]stimo|assist[êe]ncia)/.test(m)) {
    return { segment: 'solucoes_financeiras', wantsHuman, wantsPrice, topic: 'financeiro' };
  }
  if (/(seguro|ap[óo]lice|franquia|sinistro|susep|auto|carro|moto|residencial|vida|viagem|empresarial|guincho|cobertura)/.test(m)) {
    return { segment: 'seguros', wantsHuman, wantsPrice, topic: 'seguro' };
  }
  if (/(documento|cpf|cnpj|cnh|crlv|vistoria|lgpd|privacidade|exclus[ãa]o)/.test(m)) {
    return { segment: null, wantsHuman, wantsPrice, topic: 'documentacao' };
  }
  return { segment: null, wantsHuman, wantsPrice, topic: 'geral' };
}

export async function generateAssistantResponse(
  client: PoolClient | null,
  userMessage: string
): Promise<AssistantReply> {
  const intent = detectIntent(userMessage);

  let categories: Array<{ name: string; slug: string; segment: string }> = [
    { name: 'Seguro Automóveis', slug: 'seguro-automoveis', segment: 'seguros' },
    { name: 'Seguro Motocicletas', slug: 'seguro-motocicletas', segment: 'seguros' },
    { name: 'Seguro Residencial', slug: 'seguro-residencial', segment: 'seguros' },
    { name: 'Seguro de Vida', slug: 'seguro-vida', segment: 'seguros' },
    { name: 'Seguro Empresarial', slug: 'seguro-empresarial', segment: 'seguros' },
    { name: 'Consórcio de Imóveis', slug: 'consorcio-imoveis', segment: 'consorcios' },
    { name: 'Consórcio de Automóveis', slug: 'consorcio-automoveis', segment: 'consorcios' },
    { name: 'Consórcio de Motocicletas', slug: 'consorcio-motocicletas', segment: 'consorcios' },
    { name: 'Consórcio de Caminhões e Máquinas', slug: 'consorcio-caminhoes', segment: 'consorcios' },
    { name: 'Consórcio de Serviços', slug: 'consorcio-servicos', segment: 'consorcios' },
  ];
  let activeProducts: Array<{
    name: string;
    partner_name: string;
    segment: string;
    quoting_modality: string;
  }> = [];

  if (client) {
    // Buscar catálogo real ativo no banco para fundamentar a resposta
    const catRes = await client.query<{ name: string; slug: string; segment: string }>(
      `SELECT name, slug, segment FROM public.product_categories WHERE is_active = TRUE ORDER BY sort_order ASC`
    );
    const prodRes = await client.query<{
      name: string;
      partner_name: string;
      segment: string;
      quoting_modality: string;
    }>(
      `SELECT pr.name, pt.name AS partner_name, pc.segment, pr.quoting_modality
       FROM public.products pr
       JOIN public.partners pt ON pt.id = pr.partner_id
       JOIN public.product_categories pc ON pc.id = pr.category_id
       WHERE pr.active = TRUE AND pr.availability_status = 'available'
       LIMIT 12`
    );
    if (catRes.rows.length > 0) categories = catRes.rows;
    activeProducts = prodRes.rows;
  }

  // Se Vercel AI Gateway estiver configurado, utiliza LLM real com contexto aterrado no banco
  const gatewayKey = process.env.AI_GATEWAY_API_KEY;
  if (gatewayKey) {
    try {
      const modelId = process.env.AI_MODEL_ID || 'google/gemini-2.5-flash';
      const catalogContext = `Categorias ativas: ${categories.map((c) => `${c.name} (${c.segment})`).join(', ')}.\nProdutos disponíveis cadastrados: ${activeProducts.length > 0 ? activeProducts.map((p) => `${p.name} via ${p.partner_name} [${p.quoting_modality}]`).join('; ') : 'Catálogo aguardando conexão com PostgreSQL.'}`;
      const res = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${gatewayKey}`,
        },
        body: JSON.stringify({
          model: modelId,
          temperature: 0.2,
          messages: [
            { role: 'system', content: `${SYSTEM_PROMPT}\n\nCONTEXTO REAL DO CATÁLOGO:\n${catalogContext}` },
            { role: 'user', content: userMessage },
          ],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data.choices?.[0]?.message?.content?.trim();
        if (content) {
          return {
            answer: content,
            suggestedAction:
              intent.segment === 'consorcios'
                ? { label: 'Abrir Simulador de Consórcios', href: '/consorcios/simulador' }
                : { label: 'Solicitar Cotação Oficial', href: '/cotacao' },
            needsHumanHandoff: intent.wantsHuman || intent.wantsPrice,
            detectedSegment: intent.segment,
            source: 'ai_gateway',
            disclaimer: COMPLIANCE_DISCLAIMER,
          };
        }
      }
    } catch {
      // Fallback seguro ao motor determinístico aterrado
    }
  }

  // Motor determinístico aterrado (zero invenção de preços, coberturas ou promessas)
  const lower = userMessage.toLowerCase();

  if (intent.wantsHuman) {
    return {
      answer:
        'Com certeza! Posso encaminhar sua conversa agora mesmo para um consultor comercial ou corretor habilitado na SUSEP (para seguros). Se quiser agilizar, informe seu objetivo (ex.: Seguro Auto, Residencial ou Consórcio de Imóvel) ou clique no botão de transbordo para atendimento humano.',
      suggestedAction: { label: 'Iniciar Cotação Assistida', href: '/cotacao' },
      needsHumanHandoff: true,
      detectedSegment: intent.segment,
      source: 'grounded_knowledge_engine',
      disclaimer: COMPLIANCE_DISCLAIMER,
    };
  }

  if (lower.includes('franquia')) {
    return {
      answer:
        'A **franquia** é a participação financeira obrigatória do segurado em caso de **sinistro parcial** (como uma colisão reparável). Em caso de **indenização integral** (perda total, roubo ou furto sem recuperação), a franquia normalmente não é cobrada. No Comparador da PROTEGE+, mostramos sempre o valor da franquia lado a lado com o prêmio anual e as exclusões para você avaliar o custo real em caso de sinistro.',
      suggestedAction: { label: 'Ver Comparador de Seguros', href: '/comparador' },
      needsHumanHandoff: false,
      detectedSegment: 'seguros',
      source: 'grounded_knowledge_engine',
      disclaimer: COMPLIANCE_DISCLAIMER,
    };
  }

  if (lower.includes('lance') || lower.includes('contempla') || lower.includes('sorteio')) {
    return {
      answer:
        'No consórcio regulado pelo Banco Central (Lei 11.795/2008 e Resolução BCB nº 285/2023), a contemplação ocorre exclusivamente por **sorteio** (obrigatório antes dos lances em toda assembleia) ou por **lance** (livre, fixo ou embutido, conforme regulamento da administradora). **Nenhuma administradora ou consultor pode garantir contemplação imediata.** Você pode simular estimativas educativas discriminando taxa de administração, fundo de reserva e reajuste no nosso Simulador de Consórcios.',
      suggestedAction: { label: 'Abrir Simulador de Consórcios', href: '/consorcios/simulador' },
      needsHumanHandoff: false,
      detectedSegment: 'consorcios',
      source: 'grounded_knowledge_engine',
      disclaimer: COMPLIANCE_DISCLAIMER,
    };
  }

  if (intent.topic === 'documentacao' || lower.includes('documento') || lower.includes('lgpd')) {
    return {
      answer:
        'Para agilizar sua análise junto aos parceiros autorizados, os documentos mais comuns são:\n• **Seguro Auto/Moto**: CNH do condutor principal, CRLV/placa, CEP de pernoite e apólice anterior (em renovações).\n• **Seguro Residencial/Empresarial**: CPF ou CNPJ, CEP do imóvel e valor estimado de reconstrução/patrimônio.\n• **Consórcios e Financiamentos**: RG/CNH, CPF, comprovante de residência e renda (exigidos pela administradora/instituição na etapa de análise).\n• **LGPD**: No **Meu Painel de Proteção**, você controla preferências de comunicação, exporta seus dados e pode solicitar exclusão/anonimização a qualquer momento.',
      suggestedAction: { label: 'Acessar Meu Painel de Proteção', href: '/cliente' },
      needsHumanHandoff: false,
      detectedSegment: null,
      source: 'grounded_knowledge_engine',
      disclaimer: COMPLIANCE_DISCLAIMER,
    };
  }

  if (intent.segment === 'consorcios') {
    const consCats = categories.filter((c) => c.segment === 'consorcios').map((c) => c.name);
    return {
      answer: `Atuamos na distribuição de consórcios via administradoras parceiras autorizadas pelo Banco Central nas categorias: **${consCats.join(', ')}**.\n\nNão inventamos condições de grupos específicos aqui — você pode rodar uma **estimativa educativa discriminada** (taxa de administração, fundo de reserva, seguro e índice de reajuste) no Simulador ou solicitar uma **proposta oficial** junto às nossas administradoras parceiras.`,
      suggestedAction: { label: 'Simular Consórcio Agora', href: '/consorcios/simulador' },
      needsHumanHandoff: intent.wantsPrice,
      detectedSegment: 'consorcios',
      source: 'grounded_knowledge_engine',
      disclaimer: COMPLIANCE_DISCLAIMER,
    };
  }

  if (intent.segment === 'seguros') {
    const segCats = categories.filter((c) => c.segment === 'seguros').map((c) => c.name);
    return {
      answer: `Na PROTEGE+, você pode cotar e comparar propostas reais de seguradoras parceiras autorizadas pela SUSEP nas categorias: **${segCats.join(', ')}**.\n\nComo o preço real de um seguro depende do perfil de risco, CEP, coberturas e franquia, **não geramos valores estimados fictícios no chat**. Preencha o formulário específico de cotação para receber propostas reais validadas por um corretor habilitado na SUSEP.`,
      suggestedAction: { label: 'Solicitar Cotação de Seguro', href: '/cotacao' },
      needsHumanHandoff: intent.wantsPrice,
      detectedSegment: 'seguros',
      source: 'grounded_knowledge_engine',
      disclaimer: COMPLIANCE_DISCLAIMER,
    };
  }

  if (intent.segment === 'solucoes_financeiras') {
    return {
      answer:
        'Oferecemos encaminhamento transparente para parceiros autorizados em **Financiamentos, Crédito, Refinanciamentos e Assistências 24h**. Todas as propostas oficiais de crédito/financiamento exibem o **CET (Custo Efetivo Total)** diretamente pela instituição financeira parceira, sem cobrança antecipada de taxas.',
      suggestedAction: { label: 'Ver Soluções Financeiras', href: '/produtos' },
      needsHumanHandoff: intent.wantsPrice,
      detectedSegment: 'solucoes_financeiras',
      source: 'grounded_knowledge_engine',
      disclaimer: COMPLIANCE_DISCLAIMER,
    };
  }

  return {
    answer:
      'Olá! Sou a assistente virtual da **PROTEGE+**. Posso ajudar você a:\n1. Entender qual produto faz sentido para seu momento (**Seguros**, **Consórcios** ou **Soluções Financeiras**);\n2. Esclarecer termos técnicos (franquia, RCF-V, lance livre/embutido, fundo de reserva, INCC, Lei 15.040/2024);\n3. Orientar sobre documentos e encaminhar seu pedido a um **corretor habilitado na SUSEP** ou consultor.\n\nO que você gostaria de proteger ou planejar hoje?',
    suggestedAction: { label: 'Explorar Catálogo Completo', href: '/produtos' },
    needsHumanHandoff: false,
    detectedSegment: null,
    source: 'grounded_knowledge_engine',
    disclaimer: COMPLIANCE_DISCLAIMER,
  };
}
