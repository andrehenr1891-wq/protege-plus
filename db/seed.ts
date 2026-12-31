import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

async function main() {
  loadEnvLocal();
  const adminUrl =
    process.env.DATABASE_ADMIN_URL ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL;
  if (!adminUrl) throw new Error('DATABASE_ADMIN_URL ou DATABASE_URL/POSTGRES_URL ausente.');

  const isRemote = !/localhost|127\.0\.0\.1/i.test(adminUrl) && !/sslmode=disable/i.test(adminUrl);
  const pool = new Pool({
    connectionString: adminUrl,
    ssl: isRemote ? { rejectUnauthorized: false } : undefined,
  });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    // Necessário em PostgreSQL gerenciado (Neon/Supabase) sem BYPASSRLS devido ao FORCE ROW LEVEL SECURITY
    await client.query(`SELECT set_config('app.role', 'system', true)`);

    // 1. Organização principal
    const orgId = '11111111-1111-4111-8111-111111111111';
    await client.query(
      `INSERT INTO public.organizations (id, name, legal_name, cnpj, susep_brokerage_code, susep_status, organization_type, email, phone, website, settings, is_demo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (id) DO NOTHING`,
      [
        orgId,
        'PROTEGE+',
        'PROTEGE+ Tecnologia, Distribuição e Intermediação Comercial Ltda. [DEMO]',
        '48.921.340/0001-82',
        'SUSEP-PJ-2026-009412',
        'verified',
        'marketplace_operator',
        'contato@protegemais.com.br',
        '(11) 4004-9820',
        'https://protegemais.com.br',
        JSON.stringify({
          lead_distribution_strategy: 'weighted_round_robin',
          dedup_window_days: 30,
          susep_strict_gate: true,
          demo_banner_enabled: true,
        }),
        false,
      ]
    );

    // 2. Papéis RBAC e Permissões
    const rolesData = [
      ['20000000-0000-4000-8000-000000000001', 'super_admin', 'Super Administrador', 'Acesso total à gestão, financeiro, integrações, auditoria e governança regulatória'],
      ['20000000-0000-4000-8000-000000000002', 'admin', 'Administrador Operacional', 'Gestão comercial, catálogo, CRM e parceiros'],
      ['20000000-0000-4000-8000-000000000003', 'broker_susep', 'Corretor Habilitado SUSEP', 'Consultor com registro SUSEP ativo autorizado a intermediar seguros por segmento'],
      ['20000000-0000-4000-8000-000000000004', 'seller', 'Vendedor / Consultor Comercial', 'Atendimento de consórcios e soluções não restritas à habilitação SUSEP'],
      ['20000000-0000-4000-8000-000000000005', 'partner_admin', 'Administrador de Parceiro', 'Gestão isolada de leads, propostas, contratos, produtos e comissões do parceiro'],
      ['20000000-0000-4000-8000-000000000006', 'partner_agent', 'Agente de Parceiro', 'Operação isolada de cotações e propostas do parceiro'],
      ['20000000-0000-4000-8000-000000000007', 'customer', 'Cliente', 'Acesso ao Meu Painel de Proteção, cotações, propostas, apólices, consórcios e LGPD'],
    ];

    for (const [id, code, name, description] of rolesData) {
      await client.query(
        `INSERT INTO public.roles (id, code, name, description) VALUES ($1, $2, $3, $4) ON CONFLICT (code) DO NOTHING`,
        [id, code, name, description]
      );
    }

    const permissionsData = [
      ['admin:dashboard', 'admin', 'Visualizar dashboard executivo e indicadores'],
      ['crm:read', 'crm', 'Visualizar funil Kanban e leads'],
      ['crm:write', 'crm', 'Movimentar leads, atribuir responsáveis e criar atividades'],
      ['quotes:create', 'quotes', 'Criar solicitações de cotação'],
      ['proposals:submit_insurance', 'proposals', 'Emitir/aprovar propostas de seguros (requer SUSEP)'],
      ['proposals:submit_consortium', 'proposals', 'Emitir/aprovar propostas de consórcios e soluções financeiras'],
      ['contracts:close_insurance', 'contracts', 'Registrar contratação de seguros (requer SUSEP)'],
      ['contracts:close_other', 'contracts', 'Registrar contratação de consórcios e soluções financeiras'],
      ['commissions:read', 'commissions', 'Consultar comissões e repasses'],
      ['commissions:manage', 'commissions', 'Aprovar, liquidar, parcelar e estornar comissões'],
      ['partners:manage', 'partners', 'Aprovar e gerenciar parceiros'],
      ['partner:portal', 'partner', 'Acessar portal isolado de parceiro'],
      ['integrations:manage', 'integrations', 'Configurar conectores, credenciais e webhooks'],
      ['audit:read', 'compliance', 'Consultar logs de auditoria e consentimentos LGPD'],
      ['customer:portal', 'customer', 'Acessar Meu Painel de Proteção e direitos LGPD'],
    ];

    for (const [code, mod, description] of permissionsData) {
      await client.query(
        `INSERT INTO public.permissions (code, module, description) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING`,
        [code, mod, description]
      );
    }

    // Vincular permissões aos papéis
    const rolePermMap: Record<string, string[]> = {
      super_admin: permissionsData.map((p) => p[0]),
      admin: ['admin:dashboard', 'crm:read', 'crm:write', 'quotes:create', 'proposals:submit_consortium', 'contracts:close_other', 'commissions:read', 'commissions:manage', 'partners:manage', 'audit:read'],
      broker_susep: ['crm:read', 'crm:write', 'quotes:create', 'proposals:submit_insurance', 'proposals:submit_consortium', 'contracts:close_insurance', 'contracts:close_other', 'commissions:read'],
      seller: ['crm:read', 'crm:write', 'quotes:create', 'proposals:submit_consortium', 'contracts:close_other', 'commissions:read'],
      partner_admin: ['partner:portal', 'proposals:submit_insurance', 'proposals:submit_consortium', 'commissions:read'],
      partner_agent: ['partner:portal', 'proposals:submit_consortium'],
      customer: ['customer:portal', 'quotes:create'],
    };

    for (const [roleCode, permCodes] of Object.entries(rolePermMap)) {
      for (const permCode of permCodes) {
        await client.query(
          `INSERT INTO public.role_permissions (role_id, permission_id)
           SELECT r.id, p.id FROM public.roles r, public.permissions p
           WHERE r.code = $1 AND p.code = $2
           ON CONFLICT DO NOTHING`,
          [roleCode, permCode]
        );
      }
    }

    // 3. Catálogo Modular — 18 Categorias (Seguros, Consórcios, Soluções Complementares)
    const categories = [
      {
        id: '30000000-0000-4000-8000-000000000001',
        slug: 'seguro-auto',
        name: 'Seguro Automóvel',
        segment: 'seguros',
        short_description: 'Proteção contra colisão, roubo, furto, danos a terceiros e assistência 24h com comparação clara de franquias.',
        full_description: 'Compare propostas reais de seguradoras parceiras autorizadas pela SUSEP com transparência total sobre franquia, carro reserva, vidros, danos materiais/corporais a terceiros e exclusões relevantes.',
        icon_name: 'Car',
        requires_susep_broker: true,
        sort_order: 1,
        dynamic_form_schema: [
          { name: 'placa', label: 'Placa do veículo', type: 'text', placeholder: 'ABC1D23', required: true },
          { name: 'marca_modelo', label: 'Marca e modelo', type: 'text', placeholder: 'Ex.: Toyota Corolla XEi 2.0', required: true },
          { name: 'ano_modelo', label: 'Ano modelo', type: 'number', placeholder: '2024', required: true },
          { name: 'cep_pernoite', label: 'CEP de pernoite', type: 'text', placeholder: '01310-100', required: true },
          { name: 'uso_veiculo', label: 'Tipo de uso', type: 'select', options: ['Particular', 'Trabalho / Visitas', 'Aplicativo / Remunerado', 'Comercial'], required: true },
          { name: 'garagem_residencia', label: 'Possui garagem fechada na residência?', type: 'select', options: ['Sim, portão automático', 'Sim, portão manual', 'Não'], required: true },
          { name: 'classe_bonus', label: 'Classe de bônus atual', type: 'select', options: ['Seguro novo (0)', '1 a 3', '4 a 6', '7 a 10'], required: false },
        ],
        commercial_rules: { susep_segment: 'auto', min_sla_hours: 12, allow_redirect: true },
      },
      {
        id: '30000000-0000-4000-8000-000000000002',
        slug: 'seguro-moto',
        name: 'Seguro Motocicleta',
        segment: 'seguros',
        short_description: 'Cobertura para roubo, furto, colisão e assistência guincho para motos urbanas e de alta cilindrada.',
        full_description: 'Cotação assistida e comparada junto a seguradoras parceiras para motocicletas de uso diário, estrada ou trabalho, com análise clara de franquias e rastreador.',
        icon_name: 'Bike',
        requires_susep_broker: true,
        sort_order: 2,
        dynamic_form_schema: [
          { name: 'placa', label: 'Placa da motocicleta', type: 'text', placeholder: 'XYZ9K88', required: true },
          { name: 'marca_modelo', label: 'Marca e modelo', type: 'text', placeholder: 'Ex.: Honda CB 500X', required: true },
          { name: 'cilindrada', label: 'Cilindrada (cc)', type: 'number', placeholder: '500', required: true },
          { name: 'ano_modelo', label: 'Ano modelo', type: 'number', placeholder: '2025', required: true },
          { name: 'cep_pernoite', label: 'CEP de pernoite', type: 'text', placeholder: '04538-132', required: true },
        ],
        commercial_rules: { susep_segment: 'auto', min_sla_hours: 12 },
      },
      {
        id: '30000000-0000-4000-8000-000000000003',
        slug: 'seguro-residencial',
        name: 'Seguro Residencial',
        segment: 'seguros',
        short_description: 'Proteção para casa ou apartamento contra incêndio, danos elétricos, roubo e assistência residencial 24h.',
        full_description: 'Proteja seu imóvel próprio ou alugado com coberturas claras para estrutura, conteúdo, responsabilidade civil familiar e serviços emergenciais de chaveiro, encanador e eletricista.',
        icon_name: 'Home',
        requires_susep_broker: true,
        sort_order: 3,
        dynamic_form_schema: [
          { name: 'tipo_imovel', label: 'Tipo de imóvel', type: 'select', options: ['Casa em rua', 'Casa em condomínio fechado', 'Apartamento'], required: true },
          { name: 'cep', label: 'CEP do imóvel', type: 'text', placeholder: '01310-100', required: true },
          { name: 'valor_reconstrucao', label: 'Valor estimado de reconstrução (R$)', type: 'number', placeholder: '450000', required: true },
          { name: 'ocupacao', label: 'Ocupação', type: 'select', options: ['Habitual (moradia)', 'Veraneio', 'Alugado'], required: true },
        ],
        commercial_rules: { susep_segment: 'residencial', min_sla_hours: 12 },
      },
      {
        id: '30000000-0000-4000-8000-000000000004',
        slug: 'seguro-vida',
        name: 'Seguro de Vida',
        segment: 'seguros',
        short_description: 'Proteção financeira para você e sua família com coberturas em vida, doenças graves e sucessão.',
        full_description: 'Planejamento sucessório e proteção de renda com propostas transparentes sobre carência, doenças graves, invalidez e assistência funeral, intermediadas por corretor habilitado na SUSEP.',
        icon_name: 'HeartHandshake',
        requires_susep_broker: true,
        sort_order: 4,
        dynamic_form_schema: [
          { name: 'idade', label: 'Idade do proponente', type: 'number', placeholder: '36', required: true },
          { name: 'capital_segurado', label: 'Capital segurado desejado (R$)', type: 'number', placeholder: '500000', required: true },
          { name: 'profissao', label: 'Profissão principal', type: 'text', placeholder: 'Ex.: Engenheiro Civil', required: true },
          { name: 'doencas_graves', label: 'Deseja cobertura para Doenças Graves?', type: 'select', options: ['Sim', 'Não', 'Avaliar opções'], required: true },
        ],
        commercial_rules: { susep_segment: 'vida', min_sla_hours: 24 },
      },
      {
        id: '30000000-0000-4000-8000-000000000005',
        slug: 'acidentes-pessoais',
        name: 'Acidentes Pessoais',
        segment: 'seguros',
        short_description: 'Cobertura focada em morte acidental, invalidez por acidente e diária por incapacidade temporária.',
        full_description: 'Ideal para autônomos, profissionais liberais e prestadores de serviço que precisam proteger sua renda em caso de afastamento por acidente.',
        icon_name: 'ShieldAlert',
        requires_susep_broker: true,
        sort_order: 5,
        dynamic_form_schema: [
          { name: 'idade', label: 'Idade', type: 'number', placeholder: '32', required: true },
          { name: 'profissao', label: 'Atividade profissional', type: 'text', placeholder: 'Ex.: Dentista autônomo', required: true },
          { name: 'capital_desejado', label: 'Capital segurado (R$)', type: 'number', placeholder: '200000', required: true },
        ],
        commercial_rules: { susep_segment: 'vida', min_sla_hours: 24 },
      },
      {
        id: '30000000-0000-4000-8000-000000000006',
        slug: 'seguro-viagem',
        name: 'Seguro Viagem',
        segment: 'seguros',
        short_description: 'Despesas médicas e hospitalares, extravio de bagagem e cancelamento para viagens nacionais e internacionais.',
        full_description: 'Compare planos compatíveis com exigências do Tratado de Schengen, América do Norte e destinos nacionais, com total clareza de limites de DMH e exclusões.',
        icon_name: 'Plane',
        requires_susep_broker: true,
        sort_order: 6,
        dynamic_form_schema: [
          { name: 'destino', label: 'Destino', type: 'select', options: ['Europa (Schengen)', 'Estados Unidos / Canadá', 'América Latina', 'Brasil', 'Ásia / Oceania'], required: true },
          { name: 'data_ida', label: 'Data de embarque', type: 'date', required: true },
          { name: 'data_volta', label: 'Data de retorno', type: 'date', required: true },
          { name: 'num_viajantes', label: 'Quantidade de viajantes', type: 'number', placeholder: '2', required: true },
        ],
        commercial_rules: { susep_segment: 'viagem', min_sla_hours: 4 },
      },
      {
        id: '30000000-0000-4000-8000-000000000007',
        slug: 'seguro-empresarial',
        name: 'Seguro Empresarial',
        segment: 'seguros',
        short_description: 'Proteção patrimonial, responsabilidade civil, lucros cessantes e equipamentos para PMEs e empresas.',
        full_description: 'Estruture a proteção da sede, estoque, máquinas e responsabilidade civil da sua empresa com consultoria técnica de corretores habilitados.',
        icon_name: 'Building2',
        requires_susep_broker: true,
        sort_order: 7,
        dynamic_form_schema: [
          { name: 'cnpj', label: 'CNPJ da empresa', type: 'text', placeholder: '00.000.000/0001-00', required: true },
          { name: 'ramo_atividade', label: 'Ramo de atividade', type: 'text', placeholder: 'Ex.: Clínica médica / Comércio varejista', required: true },
          { name: 'valor_patrimonio', label: 'Valor do patrimônio e estoque (R$)', type: 'number', placeholder: '800000', required: true },
          { name: 'cep', label: 'CEP do estabelecimento', type: 'text', placeholder: '01310-100', required: true },
        ],
        commercial_rules: { susep_segment: 'empresarial', min_sla_hours: 24 },
      },
      {
        id: '30000000-0000-4000-8000-000000000008',
        slug: 'seguro-equipamentos',
        name: 'Seguro de Equipamentos',
        segment: 'seguros',
        short_description: 'Proteção para notebooks, câmeras, smartphones, drones e equipamentos portáteis ou profissionais.',
        full_description: 'Cobertura para roubo, furto qualificado e danos acidentais em equipamentos portáteis e instrumentos de trabalho.',
        icon_name: 'Laptop',
        requires_susep_broker: true,
        sort_order: 8,
        dynamic_form_schema: [
          { name: 'tipo_equipamento', label: 'Tipo de equipamento', type: 'select', options: ['Smartphone', 'Notebook', 'Câmera / Audiovisual', 'Equipamento Médico/Industrial', 'Outro'], required: true },
          { name: 'valor_nota_fiscal', label: 'Valor em nota fiscal (R$)', type: 'number', placeholder: '9500', required: true },
          { name: 'ano_compra', label: 'Ano da compra', type: 'number', placeholder: '2025', required: true },
        ],
        commercial_rules: { susep_segment: 'empresarial', min_sla_hours: 12 },
      },
      // CONSÓRCIOS
      {
        id: '30000000-0000-4000-8000-000000000009',
        slug: 'consorcio-imoveis',
        name: 'Consórcio de Imóveis',
        segment: 'consorcios',
        short_description: 'Planeje a compra de casa, apartamento, terreno ou construção sem juros, com taxa de administração transparente.',
        full_description: 'Simule e solicite propostas oficiais de administradoras autorizadas pelo Banco Central (Resolução BCB nº 285/2023), com clareza sobre taxa de administração, fundo de reserva, INCC e regras de lance.',
        icon_name: 'KeyRound',
        requires_susep_broker: false,
        sort_order: 9,
        dynamic_form_schema: [
          { name: 'valor_credito', label: 'Valor de crédito desejado (R$)', type: 'number', placeholder: '350000', required: true },
          { name: 'prazo_meses', label: 'Prazo desejado (meses)', type: 'select', options: ['120', '150', '180', '200'], required: true },
          { name: 'pretende_lance', label: 'Pretende ofertar lance?', type: 'select', options: ['Sim, recursos próprios', 'Sim, usando FGTS', 'Sim, lance embutido', 'Apenas sorteio'], required: true },
        ],
        commercial_rules: { bcb_regulated: true, index: 'INCC' },
      },
      {
        id: '30000000-0000-4000-8000-000000000010',
        slug: 'consorcio-automoveis',
        name: 'Consórcio de Automóveis',
        segment: 'consorcios',
        short_description: 'Aquisição planejada de veículos novos ou seminovos com parcelas acessíveis e comparação entre administradoras.',
        full_description: 'Compare taxa de administração, fundo de reserva e prazos entre administradoras autorizadas pelo Banco Central para trocar ou adquirir seu veículo de forma planejada.',
        icon_name: 'CarFront',
        requires_susep_broker: false,
        sort_order: 10,
        dynamic_form_schema: [
          { name: 'valor_credito', label: 'Valor de crédito desejado (R$)', type: 'number', placeholder: '95000', required: true },
          { name: 'prazo_meses', label: 'Prazo desejado (meses)', type: 'select', options: ['48', '60', '72', '84'], required: true },
          { name: 'pretende_lance', label: 'Estratégia de contemplação', type: 'select', options: ['Sorteio', 'Lance livre', 'Lance fixo', 'Lance embutido'], required: true },
        ],
        commercial_rules: { bcb_regulated: true, index: 'IPCA/FIPE' },
      },
      {
        id: '30000000-0000-4000-8000-000000000011',
        slug: 'consorcio-motocicletas',
        name: 'Consórcio de Motocicletas',
        segment: 'consorcios',
        short_description: 'Planeje a compra da sua moto com parcelas enxutas e regras claras de sorteio e lance.',
        full_description: 'Planos de consórcio de motocicletas em administradoras fiscalizadas pelo Banco Central, sem promessas de contemplação imediata.',
        icon_name: 'Bike',
        requires_susep_broker: false,
        sort_order: 11,
        dynamic_form_schema: [
          { name: 'valor_credito', label: 'Crédito desejado (R$)', type: 'number', placeholder: '28000', required: true },
          { name: 'prazo_meses', label: 'Prazo (meses)', type: 'select', options: ['36', '48', '60', '72'], required: true },
        ],
        commercial_rules: { bcb_regulated: true, index: 'FIPE/Fabricante' },
      },
      {
        id: '30000000-0000-4000-8000-000000000012',
        slug: 'consorcio-caminhoes',
        name: 'Consórcio de Caminhões',
        segment: 'consorcios',
        short_description: 'Renovação e ampliação de frotas pesadas para autônomos e transportadoras com planejamento tributário.',
        full_description: 'Cartas de crédito para caminhões, carretas e implementos rodoviários com prazos longos e suporte especializado para frotistas.',
        icon_name: 'Truck',
        requires_susep_broker: false,
        sort_order: 12,
        dynamic_form_schema: [
          { name: 'valor_credito', label: 'Crédito desejado (R$)', type: 'number', placeholder: '450000', required: true },
          { name: 'prazo_meses', label: 'Prazo (meses)', type: 'select', options: ['80', '100', '120'], required: true },
          { name: 'tipo_pessoa', label: 'Perfil', type: 'select', options: ['Transportadora (PJ)', 'Autônomo (PF)'], required: true },
        ],
        commercial_rules: { bcb_regulated: true, index: 'IPCA' },
      },
      {
        id: '30000000-0000-4000-8000-000000000013',
        slug: 'consorcio-maquinas',
        name: 'Consórcio de Máquinas e Equipamentos',
        segment: 'consorcios',
        short_description: 'Solução planejada para tratores, colheitadeiras, equipamentos industriais e energia solar.',
        full_description: 'Aquisição planejada de máquinas agrícolas, equipamentos industriais e sistemas fotovoltaicos por meio de administradoras autorizadas pelo BCB.',
        icon_name: 'Cog',
        requires_susep_broker: false,
        sort_order: 13,
        dynamic_form_schema: [
          { name: 'segmento_maquina', label: 'Segmento', type: 'select', options: ['Agrícola', 'Industrial', 'Construção Civil', 'Energia Solar'], required: true },
          { name: 'valor_credito', label: 'Crédito desejado (R$)', type: 'number', placeholder: '250000', required: true },
          { name: 'prazo_meses', label: 'Prazo (meses)', type: 'select', options: ['60', '80', '100', '120'], required: true },
        ],
        commercial_rules: { bcb_regulated: true, index: 'IPCA' },
      },
      {
        id: '30000000-0000-4000-8000-000000000014',
        slug: 'consorcio-servicos',
        name: 'Consórcio de Serviços',
        segment: 'consorcios',
        short_description: 'Reformas, estudos, procedimentos médicos/estéticos, festas e viagens planejadas sem juros.',
        full_description: 'Cartas de crédito voltadas à contratação de serviços de qualquer natureza autorizada pela administradora, com transparência total de custos.',
        icon_name: 'Briefcase',
        requires_susep_broker: false,
        sort_order: 14,
        dynamic_form_schema: [
          { name: 'finalidade', label: 'Finalidade do serviço', type: 'select', options: ['Reforma / Arquitetura', 'Educação / Intercâmbio', 'Saúde / Cirurgia', 'Eventos / Viagem'], required: true },
          { name: 'valor_credito', label: 'Crédito desejado (R$)', type: 'number', placeholder: '30000', required: true },
          { name: 'prazo_meses', label: 'Prazo (meses)', type: 'select', options: ['24', '36', '48'], required: true },
        ],
        commercial_rules: { bcb_regulated: true, index: 'IPCA' },
      },
      // SOLUÇÕES COMPLEMENTARES
      {
        id: '30000000-0000-4000-8000-000000000015',
        slug: 'financiamentos',
        name: 'Financiamentos',
        segment: 'solucoes_financeiras',
        short_description: 'Conectamos você a instituições financeiras parceiras autorizadas para financiamento imobiliário e veicular.',
        full_description: 'Análise assistida de opções de financiamento com exibição transparente de CET (Custo Efetivo Total) diretamente junto às instituições parceiras.',
        icon_name: 'Landmark',
        requires_susep_broker: false,
        sort_order: 15,
        dynamic_form_schema: [
          { name: 'tipo_bem', label: 'Bem a financiar', type: 'select', options: ['Imóvel residencial', 'Imóvel comercial', 'Veículo leve', 'Veículo pesado'], required: true },
          { name: 'valor_bem', label: 'Valor estimado do bem (R$)', type: 'number', placeholder: '400000', required: true },
          { name: 'valor_entrada', label: 'Entrada disponível (R$)', type: 'number', placeholder: '80000', required: true },
        ],
        commercial_rules: { requires_cet_disclosure: true },
      },
      {
        id: '30000000-0000-4000-8000-000000000016',
        slug: 'credito',
        name: 'Crédito Inteligente',
        segment: 'solucoes_financeiras',
        short_description: 'Soluções de crédito pessoal, consignado ou empresarial via instituições parceiras autorizadas.',
        full_description: 'Encaminhamento transparente a parceiros de crédito regulados pelo Banco Central, sem cobrança antecipada de taxas.',
        icon_name: 'Wallet',
        requires_susep_broker: false,
        sort_order: 16,
        dynamic_form_schema: [
          { name: 'modalidade', label: 'Modalidade', type: 'select', options: ['Crédito com garantia de imóvel', 'Crédito com garantia de veículo', 'Capital de giro PJ', 'Consignado'], required: true },
          { name: 'valor_desejado', label: 'Valor pretendido (R$)', type: 'number', placeholder: '100000', required: true },
        ],
        commercial_rules: { requires_cet_disclosure: true },
      },
      {
        id: '30000000-0000-4000-8000-000000000017',
        slug: 'refinanciamentos',
        name: 'Refinanciamentos',
        segment: 'solucoes_financeiras',
        short_description: 'Portabilidade e refinanciamento com garantia de imóvel ou veículo para reorganização financeira.',
        full_description: 'Compare condições de refinanciamento junto a bancos e financeiras parceiras com transparência de prazos, juros e garantias.',
        icon_name: 'RefreshCw',
        requires_susep_broker: false,
        sort_order: 17,
        dynamic_form_schema: [
          { name: 'garantia', label: 'Tipo de garantia', type: 'select', options: ['Imóvel quitado', 'Veículo quitado', 'Portabilidade de financiamento'], required: true },
          { name: 'valor_garantia', label: 'Valor estimado da garantia (R$)', type: 'number', placeholder: '500000', required: true },
          { name: 'valor_credito', label: 'Valor solicitado (R$)', type: 'number', placeholder: '150000', required: true },
        ],
        commercial_rules: { requires_cet_disclosure: true },
      },
      {
        id: '30000000-0000-4000-8000-000000000018',
        slug: 'assistencias',
        name: 'Assistências 24h',
        segment: 'solucoes_financeiras',
        short_description: 'Pacotes de assistência veicular, residencial, telemedicina e pet operados por empresas especializadas.',
        full_description: 'Serviços de assistência 24 horas contratáveis com regras claras de acionamento, carência e limites de uso — claramente diferenciados de apólices de seguro.',
        icon_name: 'LifeBuoy',
        requires_susep_broker: false,
        sort_order: 18,
        dynamic_form_schema: [
          { name: 'tipo_assistencia', label: 'Tipo de assistência', type: 'select', options: ['Assistência Auto 24h', 'Assistência Residencial', 'Telemedicina Familiar', 'Assistência Pet'], required: true },
          { name: 'beneficiarios', label: 'Número de beneficiários', type: 'number', placeholder: '4', required: true },
        ],
        commercial_rules: { note: 'Assistência não substitui apólice de seguro regulada pela SUSEP.' },
      },
    ];

    for (const c of categories) {
      await client.query(
        `INSERT INTO public.product_categories
         (id, slug, name, segment, short_description, full_description, icon_name, requires_susep_broker, dynamic_form_schema, commercial_rules, seo_title, seo_description, sort_order, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,TRUE)
         ON CONFLICT (slug) DO NOTHING`,
        [
          c.id,
          c.slug,
          c.name,
          c.segment,
          c.short_description,
          c.full_description,
          c.icon_name,
          c.requires_susep_broker,
          JSON.stringify(c.dynamic_form_schema),
          JSON.stringify(c.commercial_rules),
          `${c.name} — Cotação e Comparação | PROTEGE+`,
          c.short_description,
          c.sort_order,
        ]
      );
    }

    // 4. Artigos do Blog Educativo (Seção 14)
    const blogPosts = [
      {
        slug: 'como-escolher-seguro-automovel',
        title: 'Como escolher um seguro de automóvel sem surpresas no sinistro?',
        subtitle: 'Entenda franquia, cobertura para terceiros (RCF-V), carro reserva e os pontos essenciais da Lei 15.040/2024.',
        category_tag: 'Seguros',
        read_time_minutes: 6,
        excerpt: 'Escolher o seguro apenas pelo menor valor anual pode sair caro na hora do sinistro. Veja o checklist completo de coberturas, franquias e exclusões.',
        content_markdown: `## 1. Nunca compare apenas o preço total\n\nDuas cotações para o mesmo veículo podem ter diferenças relevantes de **franquia**, **limite de danos a terceiros (RCF-V)** e **quilometragem de guincho**. Um seguro R$ 350 mais barato com franquia R$ 2.500 maior ou limite baixo de terceiros pode gerar prejuízo expressivo em uma colisão.\n\n## 2. Avalie a cobertura de terceiros (RCF-V)\n\nCom o custo atual dos veículos no Brasil, limites de R$ 50 mil para danos materiais a terceiros frequentemente são insuficientes. Avalie patamares a partir de R$ 150 mil a R$ 300 mil.\n\n## 3. Franquia normal vs. reduzida\n\n- **Franquia normal**: menor prêmio anual, maior participação em caso de perda parcial.\n- **Franquia reduzida**: prêmio ligeiramente maior, menor desembolso em sinistros parciais.\n- Lembre-se: em caso de **indenização integral** (roubo/furto sem recuperação ou perda total), não há cobrança de franquia.\n\n## 4. Transparência sob o Marco Legal dos Seguros (Lei 15.040/2024)\n\nA nova Lei do Contrato de Seguro reforça o dever de clareza sobre exclusões, questionário de avaliação de risco (QAR) e prazos de regulação de sinistros. Preencha sempre os dados de condutor principal e CEP de pernoite com absoluta precisão.\n\n## 5. Conte com um corretor habilitado pela SUSEP\n\nNa PROTEGE+, todas as intermediações de seguros são conduzidas exclusivamente por corretores com registro SUSEP ativo e verificado.`,
      },
      {
        slug: 'diferenca-consorcio-e-financiamento',
        title: 'Qual a diferença entre consórcio e financiamento?',
        subtitle: 'Compare custo total, juros vs. taxa de administração, prazo de acesso ao bem e perfil ideal para cada modalidade.',
        category_tag: 'Consórcios',
        read_time_minutes: 7,
        excerpt: 'Enquanto o financiamento oferece acesso imediato ao bem mediante pagamento de juros compostos, o consórcio é autofinanciamento planejado sem juros.',
        content_markdown: `## Consórcio vs. Financiamento em resumo\n\n| Critério | Consórcio | Financiamento |\n| :--- | :--- | :--- |\n| **Natureza** | Autofinanciamento em grupo (Lei 11.795/2008) | Empréstimo bancário com juros |\n| **Custo principal** | Taxa de administração + fundo de reserva + reajuste do crédito | Juros compostos + IOF + tarifas (CET) |\n| **Acesso ao bem** | Mediante contemplação (sorteio ou lance) | Imediato após aprovação de crédito |\n| **Entrada obrigatória** | Não exige entrada | Geralmente exige 20% a 30% |\n\n## Quando o consórcio faz mais sentido?\n\nPara quem tem **planejamento de médio ou longo prazo**, quer formar patrimônio ou trocar de veículo/imóvel sem pagar juros bancários, e pode aguardar contemplação por sorteio ou organizar um lance.\n\n## Quando o financiamento pode ser mais adequado?\n\nPara quem precisa do bem **imediatamente** e não dispõe de recursos para ofertar lance competitivo nem pode aguardar assembleias.\n\n## Alerta importante (Resolução BCB nº 285/2023)\n\nDesconfie de qualquer promessa de **"contemplação garantida na primeira assembleia"**. No consórcio regulado pelo Banco Central, a contemplação ocorre exclusivamente por sorteio (obrigatório antes do lance) ou por lance conforme regras do grupo.`,
      },
      {
        slug: 'como-funciona-o-lance-no-consorcio',
        title: 'Como funciona o lance no consórcio? Livre, fixo e embutido explicados',
        subtitle: 'Entenda as modalidades de lance previstas nos regulamentos das administradoras autorizadas pelo Banco Central.',
        category_tag: 'Consórcios',
        read_time_minutes: 5,
        excerpt: 'O lance é uma antecipação de parcelas que pode acelerar a contemplação, mas exige planejamento para não comprometer o orçamento.',
        content_markdown: `## O que é o lance?\n\nO lance corresponde à oferta de antecipação de um percentual do valor total do plano (crédito + taxas) nas assembleias mensais do grupo. **Você só paga o lance se for contemplado.**\n\n## Principais modalidades\n\n1. **Lance Livre**: vence o participante que ofertar o maior percentual disponível para o saldo do grupo naquela assembleia.\n2. **Lance Fixo**: a administradora define um percentual fixo (por exemplo, 25% ou 30%); entre os empatados, aplica-se critério de desempate previsto no contrato.\n3. **Lance Embutido**: permite utilizar parte da própria carta de crédito (por exemplo, até 25% ou 30%, conforme o grupo) para compor o lance — reduzindo o valor líquido recebido para a compra do bem.\n4. **FGTS (Imóveis)**: para consórcios imobiliários que atendam às normas da Caixa/FGTS, é possível usar saldo do FGTS como lance.\n\n## Regra de ouro do Banco Central\n\nPela **Resolução BCB nº 285/2023**, a contemplação por lance só pode ocorrer **após** a realização da contemplação por sorteio (ou se não houver saldo suficiente para sorteio).`,
      },
      {
        slug: 'o-que-avaliar-antes-de-contratar-seguro',
        title: 'O que avaliar antes de contratar um seguro? Checklist completo 2026',
        subtitle: 'Registro SUSEP, exclusões relevantes, limites de indenização, vigência e direitos sob o CDC e a Lei 15.040/2024.',
        category_tag: 'Proteção',
        read_time_minutes: 6,
        excerpt: 'Antes de assinar qualquer proposta, confira estes 7 critérios essenciais que evitam negativas de sinistro e frustrações.',
        content_markdown: `## 7 pontos obrigatórios antes de fechar seu seguro\n\n1. **Verifique se a seguradora e o corretor são autorizados pela SUSEP**: nenhuma plataforma tecnológica substitui a seguradora nem pode receber corretagem sem habilitação válida (reforçada pela Resolução CNSP nº 493/2026).\n2. **Leia as exclusões relevantes**: saiba exatamente o que *não* está coberto (ex.: enchentes em garagem subterrânea sem cobertura específica, agravamento intencional de risco, carências em vida).\n3. **Confronte limites máximos de indenização (LMI)**: verifique se o teto de cada cobertura corresponde ao valor real do bem ou do risco.\n4. **Confira franquias e participações obrigatórias (POS)**: especialmente em vidros, faróis, danos elétricos e colisão.\n5. **Cheque a validade e vigência da proposta**: propostas têm prazo de aceitação definido.\n6. **Valide os dados informados no questionário de risco**: omissões ou inexatidões podem afetar a indenização.\n7. **Guarde todos os documentos e protocolo**: no **Meu Painel de Proteção** da PROTEGE+, você centraliza apólices, datas de renovação e atendimentos.`,
      },
      {
        slug: 'como-comparar-coberturas-de-seguros',
        title: 'Como comparar coberturas lado a lado de forma inteligente',
        subtitle: 'Por que o comparador da PROTEGE+ nunca rotula automaticamente a opção mais barata como a melhor.',
        category_tag: 'Comparação',
        read_time_minutes: 5,
        excerpt: 'Entenda como equilibrar prêmio anual, franquia, assistências 24h e limites de indenização para tomar uma decisão segura.',
        content_markdown: `## Por que "mais barato" não significa "melhor"?\n\nNo mercado de seguros, o preço (prêmio) reflete diretamente a abrangência da transferência de risco. Uma proposta com valor menor frequentemente:\n\n- Reduz o limite de danos materiais/corporais a terceiros;\n- Aumenta a franquia obrigatória em caso de sinistro parcial;\n- Restringe a quilometragem do guincho (ex.: 100 km vs. ilimitado);\n- Retira cobertura de vidros, retrovisores, faróis ou carro reserva.\n\n## Metodologia de comparação recomendada\n\n1. **Iguale o cenário de risco** (mesmo CEP, perfil e valor segurado).\n2. **Compare os limites críticos primeiro** (terceiros, danos elétricos, capital de vida).\n3. **Calcule o "custo em caso de sinistro"** = Prêmio anual + Franquia.\n4. **Analise assistências e exclusões relevantes**.\n5. **Valide com um corretor habilitado SUSEP** antes de confirmar a contratação.`,
      },
    ];

    for (const post of blogPosts) {
      await client.query(
        `INSERT INTO public.blog_posts (slug, title, subtitle, category_tag, read_time_minutes, excerpt, content_markdown, seo_title, seo_description, published)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,TRUE)
         ON CONFLICT (slug) DO NOTHING`,
        [
          post.slug,
          post.title,
          post.subtitle,
          post.category_tag,
          post.read_time_minutes,
          post.excerpt,
          post.content_markdown,
          `${post.title} | Educação PROTEGE+`,
          post.excerpt,
        ]
      );
    }

    // ========================================================================
    // DADOS DEMONSTRATIVOS FICTÍCIOS (is_demo = TRUE — SEPARADOS DOS DADOS REAIS)
    // ========================================================================

    // 5. Parceiros Demonstrativos (2 Seguradoras, 2 Administradoras Consórcio, 1 Financeira)
    const partnerInsurerA = '40000000-0000-4000-8000-000000000001';
    const partnerInsurerB = '40000000-0000-4000-8000-000000000002';
    const partnerConsA = '40000000-0000-4000-8000-000000000003';
    const partnerConsB = '40000000-0000-4000-8000-000000000004';
    const partnerFinA = '40000000-0000-4000-8000-000000000005';

    const partnersData = [
      [partnerInsurerA, 'Horizonte Seguros S.A. [DEMO]', 'Horizonte Companhia de Seguros S.A. [DEMO]', '11.222.333/0001-01', 'insurer', 'susep', 'SUSEP-05412-DEMO', 'approved', 'Ricardo Almeida', 'comercial@horizonte.demo', '(11) 3003-1100', 'https://horizonte.demo', 'https://portal.horizonte.demo/cotacao', 'Seguradora parceira demonstrativa para linhas Auto, Residencial e Empresarial.', 8, true],
      [partnerInsurerB, 'Atlântico Proteção Seguros [DEMO]', 'Atlântico Seguradora Brasileira S.A. [DEMO]', '22.333.444/0001-02', 'insurer', 'susep', 'SUSEP-06891-DEMO', 'approved', 'Fernanda Costa', 'parceiros@atlantico.demo', '(11) 3003-2200', 'https://atlantico.demo', 'https://contratacao.atlantico.demo', 'Seguradora parceira demonstrativa especializada em Auto, Vida e Viagem.', 12, true],
      [partnerConsA, 'Planalto Administradora de Consórcios [DEMO]', 'Planalto Administradora de Consórcios Ltda. [DEMO]', '33.444.555/0001-03', 'consortium_admin', 'bcb', 'BCB-CONS-9012-DEMO', 'approved', 'Eduardo Nogueira', 'canais@planaltoconsorcios.demo', '(11) 3003-3300', 'https://planaltoconsorcios.demo', 'https://portal.planaltoconsorcios.demo', 'Administradora demonstrativa autorizada pelo BCB para Imóveis, Autos e Pesados.', 16, true],
      [partnerConsB, 'Vértice Consórcios Nacional [DEMO]', 'Vértice Administradora de Consórcios S.A. [DEMO]', '44.555.666/0001-04', 'consortium_admin', 'bcb', 'BCB-CONS-7745-DEMO', 'approved', 'Camila Ribeiro', 'parcerias@verticeconsorcios.demo', '(11) 3003-4400', 'https://verticeconsorcios.demo', 'https://portal.verticeconsorcios.demo', 'Administradora demonstrativa focada em Imóveis, Serviços e Máquinas.', 24, true],
      [partnerFinA, 'CredSul Soluções Financeiras [DEMO]', 'CredSul Instituição Financeira Parceira S.A. [DEMO]', '55.666.777/0001-05', 'financial_partner', 'bcb', 'BCB-FIN-4421-DEMO', 'approved', 'Marcelo Tavares', 'mesa@credsul.demo', '(11) 3003-5500', 'https://credsul.demo', 'https://simulador.credsul.demo/parceiro', 'Parceiro demonstrativo de financiamentos e crédito com garantia.', 24, true],
    ];

    for (const p of partnersData) {
      await client.query(
        `INSERT INTO public.partners
         (id, organization_id, name, legal_name, cnpj, partner_type, regulatory_authority, regulatory_code, approval_status, approved_at, contact_name, contact_email, contact_phone, website, portal_url, description, sla_hours, commercial_contract_signed, contract_signed_at, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),$10,$11,$12,$13,$14,$15,$16,$17,NOW(),TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [p[0], orgId, p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], p[9], p[10], p[11], p[12], p[13], p[14], p[15]]
      );
    }

    // Seguradoras e Administradoras
    const insurerAId = '41000000-0000-4000-8000-000000000001';
    const insurerBId = '41000000-0000-4000-8000-000000000002';
    await client.query(
      `INSERT INTO public.insurers (id, partner_id, name, cnpj, susep_registration_code, authorized_lines, assistance_phone, claims_portal_url, is_demo)
       VALUES
         ($1, $2, 'Horizonte Seguros S.A. [DEMO]', '11.222.333/0001-01', 'SUSEP-05412-DEMO', ARRAY['auto','residencial','empresarial','equipamentos'], '0800 770 1100', 'https://sinistro.horizonte.demo', TRUE),
         ($3, $4, 'Atlântico Proteção Seguros [DEMO]', '22.333.444/0001-02', 'SUSEP-06891-DEMO', ARRAY['auto','moto','vida','viagem','residencial'], '0800 770 2200', 'https://sinistro.atlantico.demo', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [insurerAId, partnerInsurerA, insurerBId, partnerInsurerB]
    );

    const consAdminAId = '42000000-0000-4000-8000-000000000001';
    const consAdminBId = '42000000-0000-4000-8000-000000000002';
    await client.query(
      `INSERT INTO public.consortium_administrators
       (id, partner_id, name, cnpj, bcb_authorization_code, segments, default_adjustment_index, default_admin_fee_pct, default_reserve_fund_pct, default_insurance_pct, min_term_months, max_term_months, bid_rules_summary, is_demo)
       VALUES
         ($1, $2, 'Planalto Administradora de Consórcios [DEMO]', '33.444.555/0001-03', 'BCB-CONS-9012-DEMO', ARRAY['imoveis','automoveis','caminhoes','motocicletas'], 'INCC (Imóveis) / IPCA (Autos)', 15.5000, 2.0000, 0.0320, 36, 200, 'Sorteio obrigatório em toda assembleia antes dos lances (Res. BCB 285/2023). Aceita lance livre, lance fixo (30%) e lance embutido de até 25%.', TRUE),
         ($3, $4, 'Vértice Consórcios Nacional [DEMO]', '44.555.666/0001-04', 'BCB-CONS-7745-DEMO', ARRAY['imoveis','automoveis','maquinas','servicos'], 'INCC (Imóveis) / IPCA (Demais)', 17.0000, 1.5000, 0.0280, 24, 180, 'Sorteio pela Loteria Federal seguido de lance livre e lance fixo (25%). Permite uso de FGTS em grupos imobiliários elegíveis.', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [consAdminAId, partnerConsA, consAdminBId, partnerConsB]
    );

    // 6. Usuários Demonstrativos (Senha padrão para testes: Protege@2026)
    const demoPassHash = hashPassword('Protege@2026');
    const users = [
      {
        id: '50000000-0000-4000-8000-000000000001',
        email: 'admin@protegemais.demo',
        roleCode: 'super_admin',
        fullName: 'André Henrique (Super Admin) [DEMO]',
        cpf: '111.222.333-44',
        phone: '(11) 99100-0001',
        partnerId: null,
        susepCode: 'SUSEP-2026-88412',
        susepSegments: ['auto', 'residencial', 'vida', 'viagem', 'empresarial'],
        susepStatus: 'verified',
        susepValidUntil: '2028-12-31',
      },
      {
        id: '50000000-0000-4000-8000-000000000002',
        email: 'corretor@protegemais.demo',
        roleCode: 'broker_susep',
        fullName: 'Beatriz Mendes (Corretora SUSEP) [DEMO]',
        cpf: '222.333.444-55',
        phone: '(11) 99100-0002',
        partnerId: null,
        susepCode: 'SUSEP-2026-44109',
        susepSegments: ['auto', 'residencial', 'vida', 'viagem', 'empresarial'],
        susepStatus: 'verified',
        susepValidUntil: '2028-06-30',
      },
      {
        id: '50000000-0000-4000-8000-000000000003',
        email: 'vendedor@protegemais.demo',
        roleCode: 'seller',
        fullName: 'Lucas Ferreira (Consultor Consórcios) [DEMO]',
        cpf: '333.444.555-66',
        phone: '(11) 99100-0003',
        partnerId: null,
        susepCode: null,
        susepSegments: [],
        susepStatus: 'not_applicable',
        susepValidUntil: null,
      },
      {
        id: '50000000-0000-4000-8000-000000000004',
        email: 'parceiro.seg@protegemais.demo',
        roleCode: 'partner_admin',
        fullName: 'Ricardo Almeida (Horizonte Seguros) [DEMO]',
        cpf: '444.555.666-77',
        phone: '(11) 99100-0004',
        partnerId: partnerInsurerA,
        susepCode: 'SUSEP-2026-99101',
        susepSegments: ['auto', 'residencial', 'empresarial'],
        susepStatus: 'verified',
        susepValidUntil: '2028-12-31',
      },
      {
        id: '50000000-0000-4000-8000-000000000005',
        email: 'parceiro.cons@protegemais.demo',
        roleCode: 'partner_admin',
        fullName: 'Eduardo Nogueira (Planalto Consórcios) [DEMO]',
        cpf: '555.666.777-88',
        phone: '(11) 99100-0005',
        partnerId: partnerConsA,
        susepCode: null,
        susepSegments: [],
        susepStatus: 'not_applicable',
        susepValidUntil: null,
      },
      {
        id: '50000000-0000-4000-8000-000000000006',
        email: 'cliente@protegemais.demo',
        roleCode: 'customer',
        fullName: 'Marina Oliveira Silva [DEMO]',
        cpf: '666.777.888-99',
        phone: '(11) 99200-0006',
        partnerId: null,
        susepCode: null,
        susepSegments: [],
        susepStatus: 'not_applicable',
        susepValidUntil: null,
      },
    ];

    for (const u of users) {
      await client.query(
        `INSERT INTO public.auth_users (id, email, password_hash, email_verified, active)
         VALUES ($1, $2, $3, TRUE, TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [u.id, u.email, demoPassHash]
      );
      await client.query(
        `INSERT INTO public.profiles
         (id, organization_id, role_id, partner_id, full_name, email, cpf_cnpj, phone, susep_code, susep_segments, susep_status, susep_valid_until, is_demo)
         SELECT $1, $2, r.id, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE
         FROM public.roles r WHERE r.code = $12
         ON CONFLICT (id) DO NOTHING`,
        [
          u.id,
          orgId,
          u.partnerId,
          u.fullName,
          u.email,
          u.cpf,
          u.phone,
          u.susepCode,
          u.susepSegments,
          u.susepStatus,
          u.susepValidUntil,
          u.roleCode,
        ]
      );
    }

    // Sellers
    const sellerBrokerId = '51000000-0000-4000-8000-000000000001';
    const sellerConsId = '51000000-0000-4000-8000-000000000002';
    await client.query(
      `INSERT INTO public.sellers (id, organization_id, profile_id, display_name, susep_code, susep_segments, susep_verified, susep_valid_until, default_repasse_pct, lead_distribution_weight, monthly_goal_cents, active, is_demo)
       VALUES
         ($1, $2, '50000000-0000-4000-8000-000000000002', 'Beatriz Mendes (Corretora SUSEP) [DEMO]', 'SUSEP-2026-44109', ARRAY['auto','residencial','vida','viagem','empresarial'], TRUE, '2028-06-30', 35.0000, 3, 12000000, TRUE, TRUE),
         ($3, $2, '50000000-0000-4000-8000-000000000003', 'Lucas Ferreira (Consultor Consórcios) [DEMO]', NULL, ARRAY[]::TEXT[], FALSE, NULL, 30.0000, 2, 18000000, TRUE, TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [sellerBrokerId, orgId, sellerConsId]
    );

    // Customers
    const customerDemoId = '52000000-0000-4000-8000-000000000001';
    const customerDemo2Id = '52000000-0000-4000-8000-000000000002';
    await client.query(
      `INSERT INTO public.customers (id, organization_id, profile_id, full_name, person_type, cpf_cnpj, email, phone, birth_date, cep, city, state, address_line, referral_code, is_demo)
       VALUES
         ($1, $2, '50000000-0000-4000-8000-000000000006', 'Marina Oliveira Silva [DEMO]', 'PF', '666.777.888-99', 'cliente@protegemais.demo', '(11) 99200-0006', '1989-05-14', '01310-100', 'São Paulo', 'SP', 'Av. Paulista, 1400 - Bela Vista', 'MARINA-PROT26', TRUE),
         ($3, $2, NULL, 'Construtora Alvorada Sul Ltda. [DEMO]', 'PJ', '61.234.567/0001-90', 'financeiro@alvoradasul.demo', '(41) 99812-3300', NULL, '80420-090', 'Curitiba', 'PR', 'Rua Batel, 510', 'ALVORADA-PROT26', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [customerDemoId, orgId, customerDemo2Id]
    );

    // 7. Produtos Demonstrativos (3 modalidades: manual_assisted, partner_redirect, api_automated)
    const prodAutoHorizonte = '60000000-0000-4000-8000-000000000001';
    const prodAutoAtlantico = '60000000-0000-4000-8000-000000000002';
    const prodResHorizonte = '60000000-0000-4000-8000-000000000003';
    const prodVidaAtlantico = '60000000-0000-4000-8000-000000000004';
    const prodConsImovPlanalto = '60000000-0000-4000-8000-000000000005';
    const prodConsAutoVertice = '60000000-0000-4000-8000-000000000006';
    const prodFinImovCredSul = '60000000-0000-4000-8000-000000000007';
    const prodViagemIndisp = '60000000-0000-4000-8000-000000000008';

    const products = [
      [prodAutoHorizonte, '30000000-0000-4000-8000-000000000001', partnerInsurerA, insurerAId, null, 'horizonte-auto-completo-demo', 'Horizonte Auto Completo [DEMO]', 'Cobertura compreensiva (colisão, incêndio, roubo/furto), terceiros e guincho 24h com cotação assistida.', 'manual_assisted', null, 'available', ['Colisão, incêndio, roubo e furto (100% FIPE)', 'Danos materiais e corporais a terceiros', 'Assistência 24h e vidros'], ['Sinistro sob embriaguez comprovada', 'Uso diverso do declarado no QAR', 'Participação em competições'], {}, '15414.900112/2026-01'],
      [prodAutoAtlantico, '30000000-0000-4000-8000-000000000001', partnerInsurerB, insurerBId, null, 'atlantico-auto-prime-demo', 'Atlântico Auto Prime [DEMO]', 'Cobertura compreensiva com carro reserva ampliado, vidros completos e opção de franquia reduzida.', 'manual_assisted', null, 'available', ['Cobertura compreensiva 100% FIPE', 'Carro reserva até 15 dias', 'Vidros, faróis, lanternas e retrovisores'], ['Danos exclusivamente mecânicos por falta de manutenção', 'Condutor sem CNH válida'], {}, '15414.900245/2026-19'],
      [prodResHorizonte, '30000000-0000-4000-8000-000000000003', partnerInsurerA, insurerAId, null, 'horizonte-lar-protegido-demo', 'Horizonte Lar Protegido [DEMO]', 'Incêndio, raio, explosão, danos elétricos, roubo de bens e assistência residencial 24h.', 'manual_assisted', null, 'available', ['Incêndio, raio e explosão', 'Danos elétricos', 'Subtração de bens e responsabilidade civil familiar'], ['Infiltração gradual ou desgaste natural', 'Imóvel em construção sem aditivo'], {}, '15414.900310/2026-44'],
      [prodVidaAtlantico, '30000000-0000-4000-8000-000000000004', partnerInsurerB, insurerBId, null, 'atlantico-vida-familia-demo', 'Atlântico Vida Família [DEMO]', 'Cobertura para morte natural/acidental, invalidez permanente e diagnóstico de doenças graves.', 'partner_redirect', 'https://contratacao.atlantico.demo/vida?origem=protegemais', 'available', ['Morte natural e acidental', 'Invalidez permanente por acidente', 'Doenças graves (18 patologias)'], ['Doenças preexistentes não declaradas na DPS', 'Carência regulamentar para eventos específicos'], {}, '15414.900498/2026-77'],
      [prodConsImovPlanalto, '30000000-0000-4000-8000-000000000009', partnerConsA, null, consAdminAId, 'planalto-consorcio-imovel-demo', 'Planalto Consórcio Imobiliário [DEMO]', 'Cartas de R$ 200 mil a R$ 1,2 milhão em até 200 meses, com taxa de administração transparente e sem juros.', 'manual_assisted', null, 'available', ['Uso para imóvel novo, usado, terreno ou construção', 'Possibilidade de uso de FGTS conforme regras vigentes'], ['Contemplação não garantida em data específica', 'Reajuste anual pelo INCC conforme contrato'], { min_credit: 200000, max_credit: 1200000, admin_fee_pct: 15.5, reserve_fund_pct: 2.0, insurance_pct: 0.032, index: 'INCC' }, null],
      [prodConsAutoVertice, '30000000-0000-4000-8000-000000000010', partnerConsB, null, consAdminBId, 'vertice-consorcio-auto-demo', 'Vértice Consórcio Automóvel [DEMO]', 'Cartas de R$ 50 mil a R$ 250 mil em até 84 meses com lance livre, fixo ou embutido.', 'manual_assisted', null, 'available', ['Compra de veículos novos ou seminovos', 'Liberdade de escolha do fornecedor após contemplação (Res. BCB 285/2023)'], ['Contemplação exclusivamente por sorteio ou lance'], { min_credit: 50000, max_credit: 250000, admin_fee_pct: 17.0, reserve_fund_pct: 1.5, insurance_pct: 0.028, index: 'IPCA' }, null],
      [prodFinImovCredSul, '30000000-0000-4000-8000-000000000015', partnerFinA, null, null, 'credsul-financiamento-imob-demo', 'CredSul Financiamento Imobiliário [DEMO]', 'Encaminhamento autorizado para análise de crédito imobiliário com exibição clara de CET.', 'partner_redirect', 'https://simulador.credsul.demo/parceiro?utm_source=protegemais', 'available', ['Análise em múltiplas linhas (SBPE / IPCA / TR)', 'Exibição de CET antes da assinatura'], ['Sujeito à análise de crédito da instituição parceira'], {}, null],
      [prodViagemIndisp, '30000000-0000-4000-8000-000000000006', partnerInsurerB, insurerBId, null, 'atlantico-viagem-api-em-homologacao-demo', 'Atlântico Viagem API [Em Homologação — Indisponível]', 'Produto em homologação técnica com parceiro; temporariamente indisponível para contratação imediata.', 'api_automated', null, 'coming_soon', ['Aguardando homologação contratual da API'], ['Produto não disponível para contratação no momento'], {}, null],
    ];

    for (const pr of products) {
      await client.query(
        `INSERT INTO public.products
         (id, organization_id, category_id, partner_id, insurer_id, consortium_administrator_id, slug, name, summary, quoting_modality, partner_redirect_url, availability_status, coverages_info, exclusions_info, consortium_params, susep_process_number, active, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,TRUE,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          pr[0], orgId, pr[1], pr[2], pr[3], pr[4], pr[5], pr[6], pr[7], pr[8], pr[9], pr[10],
          JSON.stringify(pr[11]), JSON.stringify(pr[12]), JSON.stringify(pr[13]), pr[14],
        ]
      );
    }

    // 8. Regras Múltiplas de Comissão por Parceiro × Produto (Seção 10)
    const ruleAutoHorizonte = '61000000-0000-4000-8000-000000000001';
    const ruleResHorizonte = '61000000-0000-4000-8000-000000000002';
    const ruleConsPlanalto = '61000000-0000-4000-8000-000000000003';
    const ruleFinCredSul = '61000000-0000-4000-8000-000000000004';
    await client.query(
      `INSERT INTO public.partner_commission_rules
       (id, partner_id, product_id, category_id, rule_name, rule_type, commission_pct, fixed_amount_cents, installments_count, clawback_window_days, default_seller_repasse_pct, requires_susep_broker, contract_reference, is_demo)
       VALUES
         ($1, $5, $8,  '30000000-0000-4000-8000-000000000001', 'Corretagem Auto Horizonte 18% [DEMO]', 'percentage', 18.0000, NULL, 1, 90, 35.0000, TRUE, 'CONTRATO-HOR-2026-01', TRUE),
         ($2, $5, $9,  '30000000-0000-4000-8000-000000000003', 'Corretagem Residencial Horizonte 25% [DEMO]', 'percentage', 25.0000, NULL, 1, 60, 35.0000, TRUE, 'CONTRATO-HOR-2026-02', TRUE),
         ($3, $6, $10, '30000000-0000-4000-8000-000000000009', 'Comissão Consórcio Imóvel Planalto 3,2% (4 parcelas) [DEMO]', 'percentage', 3.2000, NULL, 4, 180, 30.0000, FALSE, 'CONTRATO-PLA-2026-09', TRUE),
         ($4, $7, $11, '30000000-0000-4000-8000-000000000015', 'Remuneração Fixa Originação Financiamento [DEMO]', 'fixed', NULL, 180000, 1, 60, 25.0000, FALSE, 'CONTRATO-CRS-2026-04', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [
        ruleAutoHorizonte, ruleResHorizonte, ruleConsPlanalto, ruleFinCredSul,
        partnerInsurerA, partnerConsA, partnerFinA,
        prodAutoHorizonte, prodResHorizonte, prodConsImovPlanalto, prodFinImovCredSul,
      ]
    );

    // 9. Campanhas
    const campGoogleAuto = '62000000-0000-4000-8000-000000000001';
    const campConsorcioSeo = '62000000-0000-4000-8000-000000000002';
    await client.query(
      `INSERT INTO public.campaigns (id, organization_id, name, slug, channel, utm_source, utm_medium, utm_campaign, coupon_code, budget_cents, starts_at, active, is_demo)
       VALUES
         ($1, $3, 'Busca Seguro Auto Transparente Q4 [DEMO]', 'busca-auto-q4-demo', 'Google Ads', 'google', 'cpc', 'seguro_auto_transparente', NULL, 1500000, NOW() - INTERVAL '45 days', TRUE, TRUE),
         ($2, $3, 'Conteúdo Educativo Consórcio Imobiliário [DEMO]', 'seo-consorcio-imovel-demo', 'SEO / Blog', 'organico', 'blog', 'guia_consorcio_2026', 'PLANEJAR2026', 600000, NOW() - INTERVAL '60 days', TRUE, TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [campGoogleAuto, campConsorcioSeo, orgId]
    );

    // 10. Leads no CRM Kanban (distribuídos pelas etapas)
    const lead1Id = '70000000-0000-4000-8000-000000000001';
    const lead2Id = '70000000-0000-4000-8000-000000000002';
    const lead3Id = '70000000-0000-4000-8000-000000000003';
    const lead4Id = '70000000-0000-4000-8000-000000000004';
    const lead5Id = '70000000-0000-4000-8000-000000000005';
    const lead6Id = '70000000-0000-4000-8000-000000000006';

    const leads = [
      [lead1Id, customerDemoId, '30000000-0000-4000-8000-000000000001', prodAutoHorizonte, partnerInsurerA, sellerBrokerId, campGoogleAuto, 'cliente@protegemais.demo|seguro-auto', 'Marina Oliveira Silva [DEMO]', 'cliente@protegemais.demo', '(11) 99200-0006', '666.777.888-99', 'proposta_apresentada', 'alta', 345000, 'Google Ads', null, 'Cliente comparando 3 propostas de renovação do Corolla Cross 2024.'],
      [lead2Id, customerDemoId, '30000000-0000-4000-8000-000000000009', prodConsImovPlanalto, partnerConsA, sellerConsId, campConsorcioSeo, 'cliente@protegemais.demo|consorcio-imoveis', 'Marina Oliveira Silva [DEMO]', 'cliente@protegemais.demo', '(11) 99200-0006', '666.777.888-99', 'venda_efetivada', 'media', 40000000, 'SEO / Blog', null, 'Cota imobiliária de R$ 400 mil contratada com planejamento de lance embutido.'],
      [lead3Id, customerDemo2Id, '30000000-0000-4000-8000-000000000007', prodResHorizonte, partnerInsurerA, sellerBrokerId, campGoogleAuto, 'financeiro@alvoradasul.demo|seguro-empresarial', 'Construtora Alvorada Sul Ltda. [DEMO]', 'financeiro@alvoradasul.demo', '(41) 99812-3300', '61.234.567/0001-90', 'cotacao_solicitada', 'urgente', 1280000, 'Google Ads', null, 'Solicitação de seguro empresarial para sede e equipamentos de obra.'],
      [lead4Id, null, '30000000-0000-4000-8000-000000000010', prodConsAutoVertice, partnerConsB, sellerConsId, campConsorcioSeo, 'roberto.dias@exemplo.demo|consorcio-automoveis', 'Roberto Dias [DEMO]', 'roberto.dias@exemplo.demo', '(21) 98765-4321', '777.888.999-10', 'qualificacao', 'media', 11000000, 'SEO / Blog', null, 'Interessado em carta de crédito de R$ 110 mil para troca de SUV sem juros.'],
      [lead5Id, null, '30000000-0000-4000-8000-000000000004', prodVidaAtlantico, partnerInsurerB, sellerBrokerId, null, 'patricia.lima@exemplo.demo|seguro-vida', 'Patrícia Lima [DEMO]', 'patricia.lima@exemplo.demo', '(31) 99123-7788', '888.999.111-22', 'novo_lead', 'media', 240000, 'Indicação', null, 'Procurando seguro de vida com doenças graves para casal médico.'],
      [lead6Id, null, '30000000-0000-4000-8000-000000000001', prodAutoAtlantico, partnerInsurerB, sellerBrokerId, campGoogleAuto, 'carlos.souza@exemplo.demo|seguro-auto', 'Carlos Souza [DEMO]', 'carlos.souza@exemplo.demo', '(11) 98111-2233', '999.111.222-33', 'perdido', 'baixa', 290000, 'Google Ads', 'Optou por renovar diretamente no banco atual', 'Lead perdido após apresentação — registrar acompanhamento para próxima renovação em 11 meses.'],
    ];

    for (const l of leads) {
      await client.query(
        `INSERT INTO public.leads
         (id, organization_id, customer_id, product_category_id, product_id, partner_id, assigned_seller_id, campaign_id, dedup_key, full_name, email, phone, cpf_cnpj, stage, priority, estimated_value_cents, source_channel, loss_reason, notes, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [l[0], orgId, l[1], l[2], l[3], l[4], l[5], l[6], l[7], l[8], l[9], l[10], l[11], l[12], l[13], l[14], l[15], l[16], l[17]]
      );
      await client.query(
        `INSERT INTO public.lead_assignments (lead_id, seller_id, assigned_by, distribution_rule, notes, active)
         VALUES ($1, $2, '50000000-0000-4000-8000-000000000001', 'weighted_round_robin', 'Atribuição inicial demonstrativa', TRUE)`,
        [l[0], l[5]]
      );
    }

    await client.query(
      `INSERT INTO public.lead_activities (lead_id, author_profile_id, activity_type, title, description, due_at, is_demo)
       VALUES
         ($1, '50000000-0000-4000-8000-000000000002', 'call', 'Apresentação das 3 propostas comparadas', 'Explicada diferença entre franquia reduzida Atlântico e guincho ilimitado Horizonte.', NOW() + INTERVAL '2 days', TRUE),
         ($2, '50000000-0000-4000-8000-000000000002', 'task', 'Validar planta de risco empresarial com Horizonte Seguros', 'Aguardando retorno da subscrição sobre cobertura de equipamentos portáteis em obra.', NOW() + INTERVAL '1 day', TRUE)`,
      [lead1Id, lead3Id]
    );

    // 11. Integrações (honestas — sem simular API inexistente!)
    const intHorizonteId = '71000000-0000-4000-8000-000000000001';
    const intAtlanticoRedirectId = '71000000-0000-4000-8000-000000000002';
    const intWhatsappId = '71000000-0000-4000-8000-000000000003';
    await client.query(
      `INSERT INTO public.integrations
       (id, organization_id, partner_id, name, provider_slug, modality, endpoint_url, auth_type, webhook_path, documentation_url, technical_notes, availability_status, is_active, is_demo)
       VALUES
         ($1, $4, $5, 'Conector API Horizonte Seguros (Homologação) [DEMO]', 'horizonte-auto-api-demo', 'api_automated', 'https://sandbox-api.horizonte.demo/v1/quotes', 'bearer', '/api/webhooks/partners/horizonte-auto-api-demo', 'https://docs.horizonte.demo/api/v1', 'Conector pronto para credenciais oficiais. Enquanto sem credencial homologada em produção, o motor opera em modo manual assistido sem simular cotações.', 'manual_only', FALSE, TRUE),
         ($2, $4, $6, 'Redirecionamento Autorizado Atlântico Vida [DEMO]', 'atlantico-vida-redirect-demo', 'partner_redirect', 'https://contratacao.atlantico.demo/vida', 'none', '/api/webhooks/partners/atlantico-vida-redirect-demo', 'https://docs.atlantico.demo/parceiros/redirect', 'Redirecionamento com rastreamento de protocolo e webhook HMAC para confirmação de contratação.', 'healthy', TRUE, TRUE),
         ($3, $4, NULL, 'WhatsApp Business Cloud API (Preparado Fase 2)', 'whatsapp-business-cloud', 'whatsapp_business', 'https://graph.facebook.com/v21.0/{phone_number_id}/messages', 'bearer', '/api/webhooks/whatsapp', 'https://developers.facebook.com/docs/whatsapp/cloud-api', 'Arquitetura de templates, consentimento opt-in e webhook pronta; ative inserindo credenciais oficiais da Meta no ambiente servidor.', 'configured_untested', FALSE, FALSE)
       ON CONFLICT (id) DO NOTHING`,
      [intHorizonteId, intAtlanticoRedirectId, intWhatsappId, orgId, partnerInsurerA, partnerInsurerB]
    );

    // 12. Solicitações de Cotação e 3 Propostas Comparáveis de Seguro Auto para a Cliente Demo
    const quoteAutoId = '72000000-0000-4000-8000-000000000001';
    const quoteEmpId = '72000000-0000-4000-8000-000000000002';
    const quoteConsId = '72000000-0000-4000-8000-000000000003';

    await client.query(
      `INSERT INTO public.quote_requests
       (id, organization_id, protocol_number, lead_id, customer_id, product_category_id, product_id, partner_id, assigned_broker_profile_id, quoting_modality, form_data, status, is_demo)
       VALUES
         ($1, $4, 'PROT-2026-000101', $5, $8, '30000000-0000-4000-8000-000000000001', $10, $11, '50000000-0000-4000-8000-000000000002', 'manual_assisted',
          '{"placa":"FGT4E29","marca_modelo":"Toyota Corolla Cross XRE 2.0","ano_modelo":2024,"cep_pernoite":"01310-100","uso_veiculo":"Particular","garagem_residencia":"Sim, portão automático","classe_bonus":"4 a 6"}'::jsonb,
          'proposals_received', TRUE),
         ($2, $4, 'PROT-2026-000102', $6, $9, '30000000-0000-4000-8000-000000000007', $12, $11, '50000000-0000-4000-8000-000000000002', 'manual_assisted',
          '{"cnpj":"61.234.567/0001-90","ramo_atividade":"Construção Civil / Escritório e Almoxarifado","valor_patrimonio":1200000,"cep":"80420-090"}'::jsonb,
          'awaiting_partner', TRUE),
         ($3, $4, 'PROT-2026-000103', $7, $8, '30000000-0000-4000-8000-000000000009', $13, $14, NULL, 'manual_assisted',
          '{"valor_credito":400000,"prazo_meses":"180","pretende_lance":"Sim, lance embutido"}'::jsonb,
          'contracted', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [
        quoteAutoId, quoteEmpId, quoteConsId, orgId,
        lead1Id, lead3Id, lead2Id, customerDemoId, customerDemo2Id,
        prodAutoHorizonte, partnerInsurerA, prodResHorizonte, prodConsImovPlanalto, partnerConsA,
      ]
    );

    const qr1 = '73000000-0000-4000-8000-000000000001';
    const qr2 = '73000000-0000-4000-8000-000000000002';
    await client.query(
      `INSERT INTO public.quote_responses (id, quote_request_id, partner_id, response_mode, status, latency_ms, external_reference, payload_summary, is_demo)
       VALUES
         ($1, $3, $4, 'manual_assisted', 'received', 14500, 'HOR-COT-88912', '{"origem":"mesa_subscricao_manual","status":"proposta_emitida"}'::jsonb, TRUE),
         ($2, $3, $5, 'manual_assisted', 'received', 21000, 'ATL-COT-55210', '{"origem":"portal_corretor_manual","status":"proposta_emitida"}'::jsonb, TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [qr1, qr2, quoteAutoId, partnerInsurerA, partnerInsurerB]
    );

    // 3 Propostas lado a lado no Comparador (mostra claramente diferenças de franquia, terceiros, guincho e exclusões — sem classificar a mais barata como melhor!)
    const prop1Id = '74000000-0000-4000-8000-000000000001';
    const prop2Id = '74000000-0000-4000-8000-000000000002';
    const prop3Id = '74000000-0000-4000-8000-000000000003';
    const propConsAcceptedId = '74000000-0000-4000-8000-000000000004';

    await client.query(
      `INSERT INTO public.proposals
       (id, organization_id, quote_request_id, quote_response_id, partner_id, insurer_id, consortium_administrator_id, product_id, responsible_broker_profile_id, proposal_code, proposal_type, title, total_price_cents, monthly_installment_cents, payment_options, coverages, deductible_cents, deductible_notes, indemnity_limits, assistances, relevant_exclusions, special_conditions, consortium_breakdown, valid_until, status, is_demo)
       VALUES
         ($1, $5, $6, $8, $10, $12, NULL, $14, '50000000-0000-4000-8000-000000000002', 'PROP-AUTO-2026-01', 'official_partner_proposal',
          'Horizonte Auto Essencial — Franquia Normal [DEMO]', 289000, 28900,
          '["10x sem juros no cartão de crédito","À vista com 5% de desconto no PIX","Débito em conta em até 6x"]'::jsonb,
          '["Colisão, Incêndio, Roubo e Furto (100% FIPE)","Danos Materiais a Terceiros: R$ 100.000","Danos Corporais a Terceiros: R$ 100.000","Vidros básicos (para-brisa e vigia)"]'::jsonb,
          495000, 'Franquia Normal obrigatória em sinistros parciais. Isenta em indenização integral.',
          '{"casco":"100% Tabela FIPE","danos_materiais":"R$ 100.000,00","danos_corporais":"R$ 100.000,00","danos_morais":"R$ 20.000,00","app_passageiro":"R$ 15.000,00"}'::jsonb,
          '["Guincho 24h até 300 km","Chaveiro e troca de pneus","Carro reserva 7 dias (básico 1.0)"]'::jsonb,
          '["Não cobre faróis de LED nem retrovisores externos","Sem cobertura para acessórios não originais","Condutor menor de 25 anos não declarado"]'::jsonb,
          'Vistoria prévia digital obrigatória em até 5 dias corridos após aceitação.', NULL, CURRENT_DATE + 12, 'sent', TRUE),

         ($2, $5, $6, $8, $10, $12, NULL, $14, '50000000-0000-4000-8000-000000000002', 'PROP-AUTO-2026-02', 'official_partner_proposal',
          'Horizonte Auto Completo — Guincho Ilimitado [DEMO]', 342000, 34200,
          '["10x sem juros no cartão de crédito","12x no cartão parceiro","À vista com 6% de desconto no PIX"]'::jsonb,
          '["Colisão, Incêndio, Roubo e Furto (100% FIPE)","Danos Materiais a Terceiros: R$ 250.000","Danos Corporais a Terceiros: R$ 250.000","Vidros, Faróis LED, Lanternas e Retrovisores"]'::jsonb,
          360000, 'Franquia Reduzida em 25% para sinistros parciais. Rede referenciada com desconto adicional de R$ 400.',
          '{"casco":"100% Tabela FIPE","danos_materiais":"R$ 250.000,00","danos_corporais":"R$ 250.000,00","danos_morais":"R$ 50.000,00","app_passageiro":"R$ 30.000,00"}'::jsonb,
          '["Guincho 24h km ilimitado no Brasil","Carro reserva 15 dias (ar-condicionado)","Hospedagem emergencial em viagem","Martelinho de ouro (1 evento/vigência)"]'::jsonb,
          '["Danos por submersão intencional em vias alagadas","Uso comercial remunerado não contratado"]'::jsonb,
          'Vistoria dispensada mediante envio da apólice anterior sem sinistro.', NULL, CURRENT_DATE + 15, 'sent', TRUE),

         ($3, $5, $6, $9, $11, $13, NULL, $15, '50000000-0000-4000-8000-000000000002', 'PROP-AUTO-2026-03', 'official_partner_proposal',
          'Atlântico Auto Prime — Franquia Super Reduzida [DEMO]', 378000, 37800,
          '["12x sem juros no cartão de crédito","À vista com 5% de desconto"]'::jsonb,
          '["Colisão, Incêndio, Roubo e Furto (110% FIPE 0km / 100% FIPE)","Danos Materiais a Terceiros: R$ 300.000","Danos Corporais a Terceiros: R$ 300.000","Vidros, Teto Solar, Faróis Xenon/LED e Retrovisores"]'::jsonb,
          245000, 'Franquia Super Reduzida (50% menor que a normal). Menor desembolso em colisões parciais.',
          '{"casco":"100% Tabela FIPE","danos_materiais":"R$ 300.000,00","danos_corporais":"R$ 300.000,00","danos_morais":"R$ 100.000,00","app_passageiro":"R$ 50.000,00"}'::jsonb,
          '["Guincho 24h km ilimitado + Mercosul","Carro reserva 30 dias (categoria intermediária)","Reparo rápido de para-choque e pequenos arranhões","Assistência residencial básica inclusa"]'::jsonb,
          '["Uso em competições ou trilhas off-road","Bens deixados no interior do veículo"]'::jsonb,
          'Aceitação sujeita à confirmação do bônus classe 5 na renovação.', NULL, CURRENT_DATE + 14, 'sent', TRUE),

         ($4, $5, $7, NULL, $16, NULL, $17, $18, NULL, 'PROP-CONS-2026-01', 'official_partner_proposal',
          'Planalto Imóvel R$ 400 mil — Grupo 4108 [DEMO]', 40000000, 261111,
          '["Boleto mensal","Débito automático em conta"]'::jsonb,
          '["Crédito de R$ 400.000,00 para imóvel novo, usado, terreno ou construção","Possibilidade de lance livre, fixo (30%) ou embutido (até 25%)"]'::jsonb,
          NULL, 'Não há franquia em consórcios.',
          '{"credito":"R$ 400.000,00","prazo":"180 meses"}'::jsonb,
          '["Acompanhamento consultivo de assembleias e estratégia de lance"]'::jsonb,
          '["Não garante contemplação imediata","Parcela reajustada anualmente pelo INCC","Taxa de administração total de 15,5% e fundo de reserva de 2,0%"]'::jsonb,
          'Contrato de participação sujeito à Lei 11.795/2008 e Resolução BCB nº 285/2023.',
          '{"credit_cents":40000000,"term_months":180,"admin_fee_pct":15.5,"reserve_fund_pct":2.0,"insurance_pct":0.032,"adjustment_index":"INCC","group_code":"G-4108","quota_number":"214"}'::jsonb,
          CURRENT_DATE + 30, 'accepted', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [
        prop1Id, prop2Id, prop3Id, propConsAcceptedId,
        orgId, quoteAutoId, quoteConsId, qr1, qr2,
        partnerInsurerA, partnerInsurerB, insurerAId, insurerBId,
        prodAutoHorizonte, prodAutoAtlantico, partnerConsA, consAdminAId, prodConsImovPlanalto,
      ]
    );

    // 13. Contratos Ativos + Apólice + Cota de Consórcio + Contrato Cancelado (para demonstrar Estorno)
    const contractPolicyId = '80000000-0000-4000-8000-000000000001';
    const contractConsId = '80000000-0000-4000-8000-000000000002';
    const contractCancelledId = '80000000-0000-4000-8000-000000000003';
    const contractResId = '80000000-0000-4000-8000-000000000004';

    await client.query(
      `INSERT INTO public.contracts
       (id, organization_id, proposal_id, customer_id, partner_id, product_id, seller_id, responsible_broker_profile_id, contract_number, segment, total_value_cents, status, starts_at, ends_at, cancellation_reason, cancelled_at, is_demo)
       VALUES
         ($1, $5, NULL, $6, $8,  $10, $12, '50000000-0000-4000-8000-000000000002', 'CTR-SEG-2026-0001', 'seguros', 325000, 'active', CURRENT_DATE - 320, CURRENT_DATE + 45, NULL, NULL, TRUE),
         ($2, $5, $15,  $6, $9,  $11, $13, NULL,                                  'CTR-CONS-2026-0002', 'consorcios', 40000000, 'active', CURRENT_DATE - 25, CURRENT_DATE + 5400, NULL, NULL, TRUE),
         ($3, $5, NULL, $7, $8,  $10, $12, '50000000-0000-4000-8000-000000000002', 'CTR-SEG-2026-0003', 'seguros', 420000, 'cancelled', CURRENT_DATE - 60, CURRENT_DATE + 305, 'Cancelamento por venda do veículo segurado (endosso de cancelamento)', NOW() - INTERVAL '10 days', TRUE),
         ($4, $5, NULL, $6, $8,  $14, $12, '50000000-0000-4000-8000-000000000002', 'CTR-RES-2026-0004', 'seguros', 148000, 'active', CURRENT_DATE - 90, CURRENT_DATE + 275, NULL, NULL, TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [
        contractPolicyId, contractConsId, contractCancelledId, contractResId,
        orgId, customerDemoId, customerDemo2Id,
        partnerInsurerA, partnerConsA,
        prodAutoHorizonte, prodConsImovPlanalto, sellerBrokerId, sellerConsId, prodResHorizonte, propConsAcceptedId,
      ]
    );

    const policyRecordId = '81000000-0000-4000-8000-000000000001';
    const policyResId = '81000000-0000-4000-8000-000000000002';
    await client.query(
      `INSERT INTO public.policy_records (id, contract_id, insurer_id, policy_number, susep_process_number, insured_asset_description, coverage_summary, deductible_cents, premium_cents, starts_at, ends_at, renewal_status, is_demo)
       VALUES
         ($1, $3, $5, 'AP-HOR-2026-774102', '15414.900112/2026-01', 'Toyota Corolla Cross XRE 2.0 2024 — Placa FGT4E29', '["Casco 100% FIPE","Terceiros R$ 200.000","Guincho 24h","Vidros completos"]'::jsonb, 380000, 325000, CURRENT_DATE - 320, CURRENT_DATE + 45, 'upcoming_renewal', TRUE),
         ($2, $4, $5, 'AP-HOR-2026-881209', '15414.900310/2026-44', 'Apartamento Residencial — Av. Paulista, 1400 - São Paulo/SP', '["Incêndio R$ 600.000","Danos Elétricos R$ 25.000","Roubo R$ 40.000","Assistência 24h"]'::jsonb, 60000, 148000, CURRENT_DATE - 90, CURRENT_DATE + 275, 'active', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [policyRecordId, policyResId, contractPolicyId, contractResId, insurerAId]
    );

    await client.query(
      `INSERT INTO public.consortium_records (contract_id, consortium_administrator_id, credit_value_cents, term_months, monthly_installment_cents, admin_fee_pct, reserve_fund_pct, insurance_pct, adjustment_index, group_code, quota_number, contemplation_status, bid_conditions, is_demo)
       VALUES ($1, $2, 40000000, 180, 261111, 15.5000, 2.0000, 0.0320, 'INCC', 'G-4108', '214', 'participating', 'Lance livre, lance fixo (30%) ou lance embutido até 25% + FGTS elegível.', TRUE)
       ON CONFLICT (contract_id) DO NOTHING`,
      [contractConsId, consAdminAId]
    );

    // 14. Comissões cobrindo TODOS os 5 estados (contratada, prevista, aprovada, recebida, estornada) + Parcelas + Ajustes
    const comm1Id = '82000000-0000-4000-8000-000000000001'; // recebida
    const comm2Id = '82000000-0000-4000-8000-000000000002'; // prevista (4 parcelas de consórcio)
    const comm3Id = '82000000-0000-4000-8000-000000000003'; // estornada (cancelamento)
    const comm4Id = '82000000-0000-4000-8000-000000000004'; // aprovada (aguardando liquidação)

    await client.query(
      `INSERT INTO public.commissions
       (id, organization_id, contract_id, partner_id, product_id, seller_id, responsible_broker_profile_id, commission_rule_id, sale_value_cents, rule_type, commission_rate_pct, contracted_amount_cents, expected_amount_cents, approved_amount_cents, received_amount_cents, clawback_amount_cents, seller_repasse_pct, seller_repasse_cents, net_amount_cents, status, expected_payment_date, effective_payment_date, notes, is_demo)
       VALUES
         ($1, $5, $6,  $10, $12, $15, '50000000-0000-4000-8000-000000000002', $17, 325000,   'percentage', 18.0000, 58500,   0,      0,      58500,  0,     35.0000, 20475,  38025,  'recebida',  CURRENT_DATE - 300, CURRENT_DATE - 295, 'Comissão de corretagem integralmente liquidada pela seguradora.', TRUE),
         ($2, $5, $7,  $11, $13, $16, NULL,                                  $19, 40000000, 'percentage', 3.2000,  1280000, 960000, 320000, 320000, 0,     30.0000, 384000, 896000, 'prevista',  CURRENT_DATE + 15,  NULL,               'Parcela 1/4 recebida (R$ 3.200); parcelas 2 a 4 previstas conforme adimplência da cota.', TRUE),
         ($3, $5, $8,  $10, $12, $15, '50000000-0000-4000-8000-000000000002', $17, 420000,   'percentage', 18.0000, 75600,   0,      0,      0,      75600, 35.0000, 0,      -75600, 'estornada', CURRENT_DATE - 45,  NULL,               'Estorno integral por cancelamento da apólice dentro da janela de chargeback.', TRUE),
         ($4, $5, $9,  $10, $14, $15, '50000000-0000-4000-8000-000000000002', $18, 148000,   'percentage', 25.0000, 37000,   0,      37000,  0,      0,     35.0000, 12950,  24050,  'aprovada',  CURRENT_DATE + 7,   NULL,               'Borderô aprovado pelo parceiro; liquidação bancária prevista em 7 dias.', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [
        comm1Id, comm2Id, comm3Id, comm4Id,
        orgId, contractPolicyId, contractConsId, contractCancelledId, contractResId,
        partnerInsurerA, partnerConsA,
        prodAutoHorizonte, prodConsImovPlanalto, prodResHorizonte,
        sellerBrokerId, sellerConsId,
        ruleAutoHorizonte, ruleResHorizonte, ruleConsPlanalto,
      ]
    );

    await client.query(
      `INSERT INTO public.commission_installments (commission_id, installment_number, total_installments, amount_cents, expected_date, paid_date, status, reference_code, is_demo)
       VALUES
         ($1, 1, 1, 58500,  CURRENT_DATE - 300, CURRENT_DATE - 295, 'recebida',  'BORD-HOR-1001', TRUE),
         ($2, 1, 4, 320000, CURRENT_DATE - 10,  CURRENT_DATE - 8,   'recebida',  'BORD-PLA-2001', TRUE),
         ($2, 2, 4, 320000, CURRENT_DATE + 20,  NULL,               'aprovada',  'BORD-PLA-2002', TRUE),
         ($2, 3, 4, 320000, CURRENT_DATE + 50,  NULL,               'prevista',  'BORD-PLA-2003', TRUE),
         ($2, 4, 4, 320000, CURRENT_DATE + 80,  NULL,               'prevista',  'BORD-PLA-2004', TRUE),
         ($3, 1, 1, 75600,  CURRENT_DATE - 45,  NULL,               'estornada', 'EST-HOR-3001',  TRUE),
         ($4, 1, 1, 37000,  CURRENT_DATE + 7,   NULL,               'aprovada',  'BORD-HOR-4001', TRUE)
       ON CONFLICT (commission_id, installment_number) DO NOTHING`,
      [comm1Id, comm2Id, comm3Id, comm4Id]
    );

    await client.query(
      `INSERT INTO public.commission_adjustments (commission_id, adjustment_type, amount_cents, reason, created_by, is_demo)
       VALUES
         ($1, 'estorno', -75600, 'Cancelamento de apólice por venda do veículo dentro do prazo de estorno contratual', '50000000-0000-4000-8000-000000000001', TRUE),
         ($2, 'repasse_vendedor', -20475, 'Repasse de 35% para corretora responsável Beatriz Mendes (SUSEP-2026-44109)', '50000000-0000-4000-8000-000000000001', TRUE)`,
      [comm3Id, comm1Id]
    );

    // 15. Lembrete de Renovação, Chamado, Indicação, Conversa, Documentos, Notificações, Consentimento, Auditoria
    await client.query(
      `INSERT INTO public.renewal_reminders (contract_id, policy_record_id, customer_id, seller_id, policy_end_date, remind_at, days_before_expiry, status, is_demo)
       VALUES ($1, $2, $3, $4, CURRENT_DATE + 45, CURRENT_DATE + 15, 30, 'scheduled', TRUE)`,
      [contractPolicyId, policyRecordId, customerDemoId, sellerBrokerId]
    );

    await client.query(
      `INSERT INTO public.support_tickets (organization_id, customer_id, contract_id, assigned_profile_id, protocol_number, category, priority, subject, description, status, is_demo)
       VALUES ($1, $2, $3, '50000000-0000-4000-8000-000000000002', 'ATD-2026-0041', 'renovacao', 'media', 'Dúvida sobre manutenção da classe de bônus na renovação', 'Gostaria de confirmar se a troca de seguradora mantém minha classe de bônus 5.', 'in_progress', TRUE)
       ON CONFLICT (protocol_number) DO NOTHING`,
      [orgId, customerDemoId, contractPolicyId]
    );

    await client.query(
      `INSERT INTO public.referrals (organization_id, referrer_customer_id, lead_id, referral_code, origin_url, referred_name, referred_email, legal_validation_status, legal_validation_notes, reward_rule_description, reward_amount_cents, status, is_demo)
       VALUES
         ($1, $2, $3, 'MARINA-PROT26', 'https://protegemais.com.br/?ref=MARINA-PROT26', 'Patrícia Lima [DEMO]', 'patricia.lima@exemplo.demo', 'pending_legal_review', 'Indicação em seguro de vida aguarda validação jurídica — remuneração vedada para não-habilitados SUSEP; avaliando benefício de clube/voucher não vinculado à corretagem.', 'Benefício institucional sujeito à validação jurídica/contratual prévia.', 0, 'registered', TRUE)`,
      [orgId, customerDemoId, lead5Id]
    );

    const convId = '83000000-0000-4000-8000-000000000001';
    await client.query(
      `INSERT INTO public.conversations (id, organization_id, customer_id, lead_id, assigned_profile_id, channel, subject, status, is_demo)
       VALUES ($1, $2, $3, $4, '50000000-0000-4000-8000-000000000002', 'web_chat', 'Comparação das propostas do Corolla Cross', 'open', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [convId, orgId, customerDemoId, lead1Id]
    );

    await client.query(
      `INSERT INTO public.messages (conversation_id, sender_type, sender_profile_id, content, is_demo)
       VALUES
         ($1, 'customer', '50000000-0000-4000-8000-000000000006', 'Olá! Recebi as 3 propostas no comparador. A diferença de franquia entre a Horizonte Completo e a Atlântico Prime compensa?', TRUE),
         ($1, 'consultant', '50000000-0000-4000-8000-000000000002', 'Olá Marina! A Atlântico Prime tem prêmio R$ 360 maior no ano, mas reduz sua franquia em R$ 1.150 em caso de colisão parcial e inclui 30 dias de carro reserva. Já a Horizonte Completo oferece excelente equilíbrio com guincho ilimitado. Posso detalhar os pontos de cada apólice antes da sua escolha.', TRUE)`,
      [convId]
    );

    await client.query(
      `INSERT INTO public.documents (organization_id, owner_profile_id, customer_id, contract_id, partner_id, document_type, file_name, mime_type, file_size_bytes, storage_path, verification_status, uploaded_by, is_demo)
       VALUES
         ($1, '50000000-0000-4000-8000-000000000006', $2, $3, $4, 'apolice', 'Apolice_Horizonte_Auto_2026_DEMO.pdf', 'application/pdf', 248120, 'demo/apolice_horizonte_auto_2026.pdf', 'verified', '50000000-0000-4000-8000-000000000002', TRUE),
         ($1, '50000000-0000-4000-8000-000000000006', $2, $5, $6, 'contrato_consorcio', 'Contrato_Planalto_Grupo4108_Cota214_DEMO.pdf', 'application/pdf', 312450, 'demo/contrato_planalto_4108.pdf', 'verified', '50000000-0000-4000-8000-000000000003', TRUE)`,
      [orgId, customerDemoId, contractPolicyId, partnerInsurerA, contractConsId, partnerConsA]
    );

    await client.query(
      `INSERT INTO public.notifications (recipient_profile_id, channel, event_type, title, body, link_url, is_demo)
       VALUES
         ('50000000-0000-4000-8000-000000000006', 'in_app', 'proposal_available', '3 propostas disponíveis para seu Seguro Auto', 'As propostas da Horizonte Seguros e Atlântico Proteção estão prontas para comparação lado a lado.', '/comparador', TRUE),
         ('50000000-0000-4000-8000-000000000006', 'in_app', 'renewal_reminder', 'Sua apólice vence em 45 dias', 'Antecipe a renovação do seu Toyota Corolla Cross para manter sua classe de bônus.', '/cliente', TRUE),
         ('50000000-0000-4000-8000-000000000001', 'in_app', 'compliance_alert', 'Vigência Resolução CNSP nº 493/2026 em Jan/2027', 'Verifique a habilitação por segmento de todos os corretores SUSEP cadastrados na plataforma.', '/admin?tab=compliance', TRUE)`
    );

    await client.query(
      `INSERT INTO public.integration_logs (integration_id, partner_id, quote_request_id, direction, http_method, endpoint, request_payload_sanitized, response_status, response_body_sanitized, latency_ms, success, is_demo)
       VALUES
         ($1, $2, $3, 'redirect', 'GET', 'https://contratacao.atlantico.demo/vida', '{"protocol":"PROT-2026-000101","utm_source":"protegemais"}'::jsonb, 200, '{"status":"redirect_authorized"}'::jsonb, 42, TRUE, TRUE)`,
      [intAtlanticoRedirectId, partnerInsurerB, quoteAutoId]
    );

    await client.query(
      `INSERT INTO public.consent_records (profile_id, customer_id, consent_type, policy_version, granted, ip_address, user_agent)
       VALUES
         ('50000000-0000-4000-8000-000000000006', $1, 'terms_of_use', '2026.1', TRUE, '127.0.0.1', 'Seed/Demo'),
         ('50000000-0000-4000-8000-000000000006', $1, 'privacy_policy', '2026.1', TRUE, '127.0.0.1', 'Seed/Demo'),
         ('50000000-0000-4000-8000-000000000006', $1, 'data_sharing_partners', '2026.1', TRUE, '127.0.0.1', 'Seed/Demo')`,
      [customerDemoId]
    );

    await client.query(
      `INSERT INTO public.audit_logs (actor_profile_id, actor_role, organization_id, action, entity_type, entity_id, new_state, ip_address)
       VALUES
         ('50000000-0000-4000-8000-000000000001', 'super_admin', $1::uuid, 'system.seed_demo_completed', 'organization', $2::text, '{"demo_dataset":true,"tables_populated":41}'::jsonb, '127.0.0.1')`,
      [orgId, orgId]
    );

    await client.query('COMMIT');
    console.log('[seed] Base PROTEGE+ populada com sucesso! (Dados demonstrativos marcados com is_demo = TRUE)');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[seed] Erro:', err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(() => process.exit(1));
