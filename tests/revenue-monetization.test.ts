import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withRlsContext, withSystemContext } from '@/lib/db';
import { computeRemunerationAmounts } from '@/lib/revenue/engine';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i === -1) continue;
    const k = t.slice(0, i).trim();
    const v = t.slice(i + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

loadEnvLocal();

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const RUN_HTTP = process.env.RUN_E2E_HTTP === '1';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const PARTNER_A_ID = '40000000-0000-4000-8000-000000000001'; // Horizonte Seguros
const PARTNER_B_ID = '40000000-0000-4000-8000-000000000003'; // Planalto Consórcios
const SELLER_BROKER_ID = '51000000-0000-4000-8000-000000000001'; // Beatriz Mendes
const BROKER_PROFILE_ID = '50000000-0000-4000-8000-000000000002';
const PARTNER_A_USER_ID = '50000000-0000-4000-8000-000000000004';
const PARTNER_B_USER_ID = '50000000-0000-4000-8000-000000000005';
const PRODUCT_AUTO_A_ID = '60000000-0000-4000-8000-000000000001';
const CAT_AUTO_ID = '30000000-0000-4000-8000-000000000001';

const MIGRATION_004_TABLES = [
  'remuneration_models',
  'monetization_settings',
  'remuneration_participants',
  'remuneration_rules',
  'remuneration_rule_versions',
  'contract_templates',
  'contract_versions',
  'partner_contracts',
  'contract_acceptances',
  'contract_documents',
  'remuneration_calculations',
  'remuneration_transactions',
  'remuneration_adjustments',
  'financial_accounts',
  'payout_requests',
  'payout_transactions',
  'payout_reconciliations',
  'subscription_plans',
  'subscription_features',
  'subscription_coupons',
  'subscriptions',
  'subscription_payments',
  'billing_events',
  'financial_audit_logs',
];

class CookieJar {
  private cookies = new Map<string, string>();
  capture(res: Response) {
    const raw = res.headers.getSetCookie?.() || [];
    for (const c of raw) {
      const [pair] = c.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const name = pair.slice(0, eq).trim();
        const val = pair.slice(eq + 1).trim();
        if (val) this.cookies.set(name, val);
        else this.cookies.delete(name);
      }
    }
  }
  header(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

async function req(
  urlPath: string,
  options: { method?: string; body?: unknown; rawBody?: string; headers?: Record<string, string>; jar?: CookieJar } = {}
) {
  const headers: Record<string, string> = { ...(options.headers || {}) };
  let bodyStr: string | undefined;
  if (options.rawBody !== undefined) {
    bodyStr = options.rawBody;
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  } else if (options.body !== undefined) {
    bodyStr = JSON.stringify(options.body);
    headers['Content-Type'] = 'application/json';
  }
  const cookieHeader = options.jar?.header();
  if (cookieHeader) headers.Cookie = cookieHeader;

  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body: bodyStr,
  });
  options.jar?.capture(res);
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/pdf')) {
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, json: {} as Record<string, unknown>, buffer: buf, text: '', res };
  }
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, buffer: Buffer.from(text, 'utf8'), text, res };
}

async function loginAs(email: string, password = 'Protege@2026'): Promise<CookieJar> {
  const jar = new CookieJar();
  const r = await req('/api/auth/login', {
    method: 'POST',
    jar,
    headers: { 'x-forwarded-for': `198.51.100.${(Math.abs(email.charCodeAt(0) * 7) % 200) + 20}` },
    body: { email, password },
  });
  expect(r.status, `Falha no login de ${email}: ${JSON.stringify(r.json)}`).toBe(200);
  return jar;
}

describe('PROTEGE+ — Suite Unitária + DB/RLS da Migração 004 (Remuneração, Contratos, SaaS, Auditoria)', () => {
  beforeAll(() => {
    loadEnvLocal();
  });

  it('Valida existência das 24 tabelas da Migração 004 e modelos A-F semeados', async () => {
    const result = await withSystemContext(async (client) => {
      const tbls = await client.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
      );
      const models = await client.query<{ code: string }>(`SELECT code FROM public.remuneration_models ORDER BY code`);
      const settings = await client.query<{ saas_publication_mode: string }>(
        `SELECT saas_publication_mode FROM public.monetization_settings WHERE organization_id = $1`,
        [ORG_ID]
      );
      return {
        tables: new Set(tbls.rows.map((r) => r.table_name)),
        models: models.rows.map((r) => r.code),
        saasMode: settings.rows[0]?.saas_publication_mode,
      };
    });

    for (const tbl of MIGRATION_004_TABLES) {
      expect(result.tables.has(tbl), `Tabela 004 ausente: ${tbl}`).toBe(true);
    }
    expect(result.models).toEqual(
      expect.arrayContaining([
        'percent_received_remuneration',
        'fixed_per_operation',
        'percent_on_sale',
        'monthly_license',
        'hybrid',
        'custom_agreement',
      ])
    );
    expect(result.saasMode).toBe('in_preparation');
  });

  it('Unitário (Testes 11, 12, 13): Cálculos Percentual (Modelo A e C), Fixo (Modelo B) e Híbrido (Modelo E)', () => {
    // Modelo A: 20% sobre R$ 500,00 = R$ 100,00 plataforma / R$ 400,00 participante
    const modelA = computeRemunerationAmounts(
      {
        model_code: 'percent_received_remuneration',
        calculation_base: 'distributor_remuneration',
        percentage_rate: '20.0000',
        fixed_amount_cents: null,
        hybrid_fixed_cents: null,
        hybrid_percentage_rate: null,
      },
      {
        saleTotalCents: 350000,
        premiumCents: 350000,
        consortiumCreditCents: 0,
        distributorRemunerationCents: 50000,
      }
    );
    expect(modelA.authorizedBaseCents).toBe(50000);
    expect(modelA.platformAmountCents).toBe(10000);
    expect(modelA.participantAmountCents).toBe(40000);

    // Modelo B: Valor fixo R$ 30,00 por operação
    const modelB = computeRemunerationAmounts(
      {
        model_code: 'fixed_per_operation',
        calculation_base: 'fixed_fee',
        percentage_rate: null,
        fixed_amount_cents: '3000',
        hybrid_fixed_cents: null,
        hybrid_percentage_rate: null,
      },
      {
        saleTotalCents: 120000,
        premiumCents: 120000,
        consortiumCreditCents: 0,
        distributorRemunerationCents: 18000,
      }
    );
    expect(modelB.platformAmountCents).toBe(3000);
    expect(modelB.participantAmountCents).toBe(15000);

    // Modelo E: Híbrido — R$ 50,00 fixo + 10% sobre base autorizada R$ 1.000,00 = R$ 150,00 plataforma / R$ 850,00 participante
    const modelE = computeRemunerationAmounts(
      {
        model_code: 'hybrid',
        calculation_base: 'authorized_contract_base',
        percentage_rate: null,
        fixed_amount_cents: null,
        hybrid_fixed_cents: '5000',
        hybrid_percentage_rate: '10.0000',
      },
      {
        saleTotalCents: 20000000, // R$ 200.000 carta de crédito (NÃO usada automaticamente!)
        premiumCents: 0,
        consortiumCreditCents: 20000000,
        distributorRemunerationCents: 100000,
        authorizedBaseOverrideCents: 100000,
      }
    );
    expect(modelE.authorizedBaseCents).toBe(100000);
    expect(modelE.platformAmountCents).toBe(15000);
    expect(modelE.participantAmountCents).toBe(85000);
  });

  it('DB Trigger (Teste 24): financial_audit_logs bloqueia UPDATE e DELETE no PostgreSQL', async () => {
    const id = await withSystemContext(async (client) => {
      const first = await client.query<{ id: string }>(`SELECT id FROM public.financial_audit_logs LIMIT 1`);
      return first.rows[0]?.id ?? null;
    });
    if (id) {
      await expect(
        withSystemContext(async (client) => {
          await client.query(`UPDATE public.financial_audit_logs SET reason = 'adulterado' WHERE id = $1`, [id]);
        })
      ).rejects.toThrow(/financial_audit_logs_immutable/i);

      await expect(
        withSystemContext(async (client) => {
          await client.query(`DELETE FROM public.financial_audit_logs WHERE id = $1`, [id]);
        })
      ).rejects.toThrow(/financial_audit_logs_immutable/i);
    }
  });
});

describe.skipIf(!RUN_HTTP)('PROTEGE+ — Suite E2E Completa dos 24 Testes Obrigatórios (Seção 15)', () => {
  const stamp = Date.now();
  const tag = `T24-${stamp}`;

  let adminJar: CookieJar;
  let partnerAJar: CookieJar;
  let partnerBJar: CookieJar;
  let brokerJar: CookieJar;
  let customerJar: CookieJar;

  // IDs criados durante a suíte (para limpeza controlada em afterAll)
  let partnerAParticipantId = '';
  let partnerBParticipantId = '';
  let brokerParticipantId = '';
  let customTemplateId = '';
  let partnerAContractId = '';
  let partnerBContractId = '';
  let brokerContractId = '';
  let categoryRuleId = '';
  let partnerSpecificRuleId = '';
  let fixedRuleId = '';
  let hybridRuleId = '';
  let conflictRule1Id = '';
  let conflictRule2Id = '';
  let calcMainId = '';
  let calcCancelId = '';
  let calcClawbackId = '';
  let calcConflictId = '';
  let partnerAAccountId = '';
  let payoutRequestId = '';
  let saasPlanId = '';
  let saasDupPlanId = '';
  const saasCouponCode = `PROMO${String(stamp).slice(-5)}`;
  let saasSubscriptionId = '';

  const createdRuleIds: string[] = [];
  const createdCalcIds: string[] = [];
  const createdAccountIds: string[] = [];
  const createdPayoutIds: string[] = [];
  const createdParticipantIds: string[] = [];
  const createdContractIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdSubIds: string[] = [];
  const createdBillingEventIds: string[] = [];

  beforeAll(async () => {
    adminJar = await loginAs('admin@protegemais.demo');
    partnerAJar = await loginAs('parceiro.seg@protegemais.demo');
    partnerBJar = await loginAs('parceiro.cons@protegemais.demo');
    brokerJar = await loginAs('corretor@protegemais.demo');
    customerJar = await loginAs('cliente@protegemais.demo');
  });

  afterAll(async () => {
    await withSystemContext(async (client) => {
      if (createdBillingEventIds.length > 0) {
        await client.query(`DELETE FROM public.billing_events WHERE external_event_id = ANY($1::text[])`, [createdBillingEventIds]);
      }
      if (createdSubIds.length > 0) {
        await client.query(`DELETE FROM public.subscription_payments WHERE subscription_id = ANY($1::uuid[])`, [createdSubIds]);
        await client.query(`DELETE FROM public.subscriptions WHERE id = ANY($1::uuid[])`, [createdSubIds]);
      }
      await client.query(`DELETE FROM public.subscription_coupons WHERE code = $1`, [saasCouponCode]);
      if (createdPlanIds.length > 0) {
        await client.query(`DELETE FROM public.subscription_plans WHERE id = ANY($1::uuid[])`, [createdPlanIds]);
      }
      if (createdPayoutIds.length > 0) {
        await client.query(`DELETE FROM public.payout_reconciliations WHERE payout_request_id = ANY($1::uuid[])`, [createdPayoutIds]);
        await client.query(`DELETE FROM public.payout_transactions WHERE payout_request_id = ANY($1::uuid[])`, [createdPayoutIds]);
        await client.query(`DELETE FROM public.payout_requests WHERE id = ANY($1::uuid[])`, [createdPayoutIds]);
      }
      if (createdAccountIds.length > 0) {
        await client.query(
          `DELETE FROM public.payout_reconciliations WHERE payout_request_id IN (SELECT id FROM public.payout_requests WHERE financial_account_id = ANY($1::uuid[]))`,
          [createdAccountIds]
        );
        await client.query(
          `DELETE FROM public.payout_transactions WHERE payout_request_id IN (SELECT id FROM public.payout_requests WHERE financial_account_id = ANY($1::uuid[]))`,
          [createdAccountIds]
        );
        await client.query(`DELETE FROM public.payout_requests WHERE financial_account_id = ANY($1::uuid[])`, [createdAccountIds]);
        await client.query(`DELETE FROM public.financial_accounts WHERE id = ANY($1::uuid[])`, [createdAccountIds]);
      }
      if (createdCalcIds.length > 0) {
        await client.query(`DELETE FROM public.remuneration_adjustments WHERE calculation_id = ANY($1::uuid[])`, [createdCalcIds]);
        await client.query(`DELETE FROM public.remuneration_transactions WHERE calculation_id = ANY($1::uuid[])`, [createdCalcIds]);
        await client.query(`DELETE FROM public.remuneration_calculations WHERE id = ANY($1::uuid[])`, [createdCalcIds]);
      }
      // Arquivar contratos/participantes de teste (preserva financial_audit_logs imutável sem violar FK)
      if (createdContractIds.length > 0) {
        await client.query(`UPDATE public.partner_contracts SET status = 'revoked' WHERE id = ANY($1::uuid[])`, [createdContractIds]);
      }
      if (createdParticipantIds.length > 0) {
        await client.query(
          `UPDATE public.remuneration_participants SET onboarding_status = 'suspended' WHERE id = ANY($1::uuid[])`,
          [createdParticipantIds]
        );
      }
      if (customTemplateId) {
        await client.query(`UPDATE public.contract_templates SET status = 'suspended' WHERE id = $1`, [customTemplateId]);
      }
      if (createdRuleIds.length > 0) {
        await client.query(`UPDATE public.remuneration_rules SET status = 'archived' WHERE id = ANY($1::uuid[])`, [createdRuleIds]);
      }
      // Restaurar modo privado padrão
      await client.query(
        `UPDATE public.monetization_settings SET saas_publication_mode = 'in_preparation' WHERE organization_id = $1`,
        [ORG_ID]
      );
    });
  });

  it('Teste 1: Cadastro de parceiro (Etapa 1 -> pending_review)', async () => {
    const rA = await req('/api/remuneration/participants', {
      method: 'POST',
      jar: adminJar,
      body: {
        participantCategory: 'seguradora',
        partnerId: PARTNER_A_ID,
        profileId: PARTNER_A_USER_ID,
        legalName: `Horizonte Seguros ${tag}`,
        tradeName: 'Horizonte Seguros',
        cpfCnpj: '11.222.333/0001-01',
        responsibleName: 'Ricardo Almeida',
        email: `horizonte.${stamp}@teste.protege.br`,
        phone: '(11) 3003-1100',
        address: 'Av. Faria Lima, 2000 - São Paulo/SP',
        productsOffered: ['Seguro Automóvel', 'Seguro Residencial'],
        professionalRegistry: 'SUSEP-05412',
        registryType: 'SUSEP',
      },
    });
    expect(rA.status).toBe(201);
    expect(rA.json.onboardingStatus).toBe('pending_review');
    partnerAParticipantId = String(rA.json.id);
    createdParticipantIds.push(partnerAParticipantId);

    // Também cadastrar Parceiro B para testes de recusa e isolamento estrito
    const rB = await req('/api/remuneration/participants', {
      method: 'POST',
      jar: adminJar,
      body: {
        participantCategory: 'administradora_consorcio',
        partnerId: PARTNER_B_ID,
        profileId: PARTNER_B_USER_ID,
        legalName: `Planalto Consórcios ${tag}`,
        tradeName: 'Planalto Consórcios',
        cpfCnpj: '33.444.555/0001-03',
        responsibleName: 'Eduardo Nogueira',
        email: `planalto.${stamp}@teste.protege.br`,
        productsOffered: ['Consórcio Imobiliário'],
        professionalRegistry: 'BCB-CONS-9012',
        registryType: 'BCB',
      },
    });
    expect(rB.status).toBe(201);
    partnerBParticipantId = String(rB.json.id);
    createdParticipantIds.push(partnerBParticipantId);
  });

  it('Teste 2: Cadastro de corretor habilitado SUSEP (Etapa 1 -> pending_review)', async () => {
    const r = await req('/api/remuneration/participants', {
      method: 'POST',
      jar: brokerJar,
      body: {
        participantCategory: 'corretor',
        sellerId: SELLER_BROKER_ID,
        legalName: `Beatriz Mendes Corretora ${tag}`,
        cpfCnpj: '222.333.444-55',
        responsibleName: 'Beatriz Mendes',
        email: `corretora.${stamp}@teste.protege.br`,
        productsOffered: ['Seguro Automóvel', 'Seguro Vida'],
        professionalRegistry: 'SUSEP-2026-44109',
        registryType: 'SUSEP',
      },
    });
    expect(r.status).toBe(201);
    expect(r.json.onboardingStatus).toBe('pending_review');
    brokerParticipantId = String(r.json.id);
    createdParticipantIds.push(brokerParticipantId);
  });

  it('Teste 3: Aprovação administrativa de cadastro (Etapa 2 -> approved_awaiting_contract)', async () => {
    for (const pid of [partnerAParticipantId, partnerBParticipantId, brokerParticipantId]) {
      const r = await req('/api/remuneration/participants', {
        method: 'PATCH',
        jar: adminJar,
        body: {
          participantId: pid,
          decision: 'approve',
          reviewNotes: 'Documentação societária, habilitação SUSEP/BCB e elegibilidade comercial validadas.',
        },
      });
      expect(r.status).toBe(200);
      expect(r.json.onboardingStatus).toBe('approved_awaiting_contract');
    }
  });

  it('Testes 9 e 10 (setup de regras): Regra geral de categoria, regra específica de parceiro, regra fixa, híbrida e versionamento v1->v2', async () => {
    // Regra Geral (escopo category — 4º nível da hierarquia)
    const rCat = await req('/api/remuneration/rules', {
      method: 'POST',
      jar: adminJar,
      body: {
        name: `Regra Geral Seguradoras ${tag}`,
        ruleScope: 'category',
        participantCategory: 'seguradora',
        operationType: 'seguro_novo',
        acquisitionChannel: `canal-${stamp}`,
        modelCode: 'percent_received_remuneration',
        calculationBase: 'distributor_remuneration',
        percentageRate: 15,
        priorityOrder: 100,
        paymentTerms: 'Repasse até D+5 útil após conciliação',
        clawbackRules: 'Estorno proporcional em cancelamento até 90 dias',
      },
    });
    expect(rCat.status).toBe(201);
    categoryRuleId = String(rCat.json.id);
    createdRuleIds.push(categoryRuleId);

    // Alteração formal da regra geral (cria versão v2 imutável sem retroatividade)
    const rCatPatch = await req('/api/remuneration/rules', {
      method: 'PATCH',
      jar: adminJar,
      body: {
        ruleId: categoryRuleId,
        percentageRate: 12,
        changeReason: 'Ajuste anual prospectivo de tabela geral sem retroatividade sobre operações anteriores',
      },
    });
    expect(rCatPatch.status).toBe(200);
    expect(rCatPatch.json.versionNumber).toBe(2);

    // Regra Específica do Parceiro A (escopo partner — vence category — Modelo A 20%)
    const rPart = await req('/api/remuneration/rules', {
      method: 'POST',
      jar: adminJar,
      body: {
        name: `Acordo Específico Parceiro A ${tag}`,
        ruleScope: 'partner',
        participantCategory: 'seguradora',
        partnerId: PARTNER_A_ID,
        operationType: 'seguro_novo',
        acquisitionChannel: `canal-${stamp}`,
        modelCode: 'percent_received_remuneration',
        calculationBase: 'distributor_remuneration',
        percentageRate: 20,
        priorityOrder: 10,
      },
    });
    expect(rPart.status).toBe(201);
    partnerSpecificRuleId = String(rPart.json.id);
    createdRuleIds.push(partnerSpecificRuleId);

    // Regra Fixa (Modelo B — R$ 30,00 por operação para corretor)
    const rFixed = await req('/api/remuneration/rules', {
      method: 'POST',
      jar: adminJar,
      body: {
        name: `Regra Fixa R$30 Corretor ${tag}`,
        ruleScope: 'participant',
        participantCategory: 'corretor',
        participantId: brokerParticipantId,
        sellerId: SELLER_BROKER_ID,
        brokerProfileId: BROKER_PROFILE_ID,
        operationType: 'renovacao_seguro',
        acquisitionChannel: `canal-fixo-${stamp}`,
        modelCode: 'fixed_per_operation',
        calculationBase: 'fixed_fee',
        fixedAmountReais: 30,
        priorityOrder: 10,
      },
    });
    expect(rFixed.status).toBe(201);
    fixedRuleId = String(rFixed.json.id);
    createdRuleIds.push(fixedRuleId);

    // Regra Híbrida (Modelo E — R$ 50,00 fixo + 10% sobre base autorizada)
    const rHybrid = await req('/api/remuneration/rules', {
      method: 'POST',
      jar: adminJar,
      body: {
        name: `Regra Híbrida Consórcio ${tag}`,
        ruleScope: 'partner',
        participantCategory: 'administradora_consorcio',
        partnerId: PARTNER_A_ID,
        operationType: 'consorcio',
        acquisitionChannel: `canal-hibrido-${stamp}`,
        modelCode: 'hybrid',
        calculationBase: 'authorized_contract_base',
        hybridFixedReais: 50,
        hybridPercentageRate: 10,
        priorityOrder: 10,
      },
    });
    expect(rHybrid.status).toBe(201);
    hybridRuleId = String(rHybrid.json.id);
    createdRuleIds.push(hybridRuleId);
  });

  it('Teste 4: Geração de contrato dinâmico e download de PDF autenticado com hash SHA-256', async () => {
    // Criar modelo contratual dinâmico para o teste (com cláusulas com placeholders)
    const tpl = await req('/api/remuneration/contracts', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'create_template',
        code: `tpl-adesao-${stamp}`,
        title: `Contrato de Adesão Comercial ${tag}`,
        participantCategory: 'seguradora',
        defaultRuleId: partnerSpecificRuleId,
        validityMonths: 12,
        remunerationTermsSummary: 'Modelo A — 20% sobre remuneração recebida',
        publishNow: true,
        clauses: [
          { number: '1', title: 'Partes', body: 'Partes: {{participant_name}} (CNPJ/CPF {{cpf_cnpj}}), responsável {{responsible_name}}.' },
          { number: '2', title: 'Remuneração', body: 'Modelo: {{remuneration_model_name}}. Base: {{calculation_base_label}}. Condições: {{remuneration_summary}}.' },
          { number: '3', title: 'Vigência e Estorno', body: 'Vigência de {{valid_from}} até {{valid_until}}. Regras de estorno: {{clawback_rules}}.' },
        ],
      },
    });
    expect(tpl.status).toBe(201);
    customTemplateId = String(tpl.json.templateId);

    // Gerar contratos para Parceiro A, Parceiro B e Corretor
    const genA = await req('/api/remuneration/contracts', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'generate_contract',
        participantId: partnerAParticipantId,
        templateId: customTemplateId,
        linkedRuleId: partnerSpecificRuleId,
        validityDays: 365,
      },
    });
    expect(genA.status).toBe(201);
    expect(String(genA.json.documentSha256)).toHaveLength(64);
    partnerAContractId = String(genA.json.id);
    createdContractIds.push(partnerAContractId);

    const genB = await req('/api/remuneration/contracts', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'generate_contract',
        participantId: partnerBParticipantId,
        templateId: customTemplateId,
        linkedRuleId: categoryRuleId,
        validityDays: 365,
      },
    });
    expect(genB.status).toBe(201);
    partnerBContractId = String(genB.json.id);
    createdContractIds.push(partnerBContractId);

    const genBr = await req('/api/remuneration/contracts', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'generate_contract',
        participantId: brokerParticipantId,
        templateId: customTemplateId,
        linkedRuleId: fixedRuleId,
        validityDays: 365,
      },
    });
    expect(genBr.status).toBe(201);
    brokerContractId = String(genBr.json.id);
    createdContractIds.push(brokerContractId);

    // Parceiro A consegue baixar o PDF do próprio contrato (válido %PDF-1.4)
    const pdfA = await req(`/api/remuneration/contracts/${partnerAContractId}/pdf`, { jar: partnerAJar });
    expect(pdfA.status).toBe(200);
    expect(pdfA.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  it('Teste 5: Aceite contratual eletrônico exige caixas explícitas e reautenticação de senha (Etapas 4-6)', async () => {
    // 5a) Bloqueio se readConfirmed=false ou agreementDeclared=false
    const badCheck = await req(`/api/remuneration/contracts/${partnerAContractId}/accept`, {
      method: 'POST',
      jar: partnerAJar,
      body: {
        decision: 'accepted',
        readConfirmed: true,
        agreementDeclared: false,
        password: 'Protege@2026',
      },
    });
    expect(badCheck.status).toBe(400);

    // 5b) Bloqueio com senha incorreta (401)
    const badPass = await req(`/api/remuneration/contracts/${partnerAContractId}/accept`, {
      method: 'POST',
      jar: partnerAJar,
      body: {
        decision: 'accepted',
        readConfirmed: true,
        agreementDeclared: true,
        password: 'SenhaErrada@999',
      },
    });
    expect(badPass.status).toBe(401);

    // 5c) Operação comercial BLOQUEADA antes do aceite (CONTRACT_PENDING)
    const blockedBefore = await req('/api/remuneration/engine', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'calculate',
        operationKey: `OP-PENDING-${stamp}`,
        partnerContractId: partnerAContractId,
        participantId: partnerAParticipantId,
        participantCategory: 'seguradora',
        partnerId: PARTNER_A_ID,
        operationType: 'seguro_novo',
        acquisitionChannel: `canal-${stamp}`,
        distributorRemunerationReais: 500,
      },
    });
    expect(blockedBefore.status).toBe(422);
    expect(blockedBefore.json.blockCode).toBe('CONTRACT_PENDING');

    // 5d) Aceite legítimo do Parceiro A e do Corretor -> ativa contrato + participante
    const okA = await req(`/api/remuneration/contracts/${partnerAContractId}/accept`, {
      method: 'POST',
      jar: partnerAJar,
      body: {
        decision: 'accepted',
        readConfirmed: true,
        agreementDeclared: true,
        password: 'Protege@2026',
      },
    });
    expect(okA.status).toBe(201);
    expect(okA.json.contractStatus).toBe('active');
    expect(okA.json.acceptanceId).toBeTruthy();

    const okBr = await req(`/api/remuneration/contracts/${brokerContractId}/accept`, {
      method: 'POST',
      jar: brokerJar,
      body: {
        decision: 'accepted',
        readConfirmed: true,
        agreementDeclared: true,
        password: 'Protege@2026',
      },
    });
    expect(okBr.status).toBe(201);
    expect(okBr.json.contractStatus).toBe('active');
  });

  it('Teste 6: Rejeição de contrato pelo Parceiro B bloqueia operações comerciais (CONTRACT_REJECTED)', async () => {
    const rej = await req(`/api/remuneration/contracts/${partnerBContractId}/accept`, {
      method: 'POST',
      jar: partnerBJar,
      body: {
        decision: 'rejected',
        readConfirmed: true,
        agreementDeclared: false,
        password: 'Protege@2026',
        rejectionReason: 'Solicito revisão do prazo de pagamento na cláusula 3.',
      },
    });
    expect(rej.status).toBe(201);
    expect(rej.json.contractStatus).toBe('rejected');

    const blk = await req('/api/remuneration/engine', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'calculate',
        operationKey: `OP-REJ-${stamp}`,
        partnerContractId: partnerBContractId,
        participantId: partnerBParticipantId,
        participantCategory: 'administradora_consorcio',
        partnerId: PARTNER_B_ID,
        operationType: 'consorcio',
        acquisitionChannel: `canal-${stamp}`,
        distributorRemunerationReais: 1000,
      },
    });
    expect(blk.status).toBe(422);
    expect(blk.json.blockCode).toBe('CONTRACT_REJECTED');
  });

  it('Testes 9, 10, 11, 12, 13 e 17: Hierarquia (Geral vs Específica), Percentual, Fixo, Híbrido, Conflito e Idempotência', async () => {
    // Teste 9 (Regra Geral — category 12% sobre R$ 500 = R$ 60 plataforma via preview para outro parceiro sem acordo específico)
    const prevGeneral = await req('/api/remuneration/engine', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'preview',
        participantCategory: 'seguradora',
        partnerId: '40000000-0000-4000-8000-000000000002', // Atlântico (sem regra específica para este canal)
        operationType: 'seguro_novo',
        acquisitionChannel: `canal-${stamp}`,
        distributorRemunerationReais: 500,
      },
    });
    expect(prevGeneral.status).toBe(200);
    const resGen = prevGeneral.json.resolution as { status: string; matchedScope: string; rule: { id: string } };
    const compGen = prevGeneral.json.computed as { platformAmountCents: number; participantAmountCents: number };
    expect(resGen.status).toBe('resolved');
    expect(resGen.matchedScope).toBe('category');
    expect(resGen.rule.id).toBe(categoryRuleId);
    expect(compGen.platformAmountCents).toBe(6000); // 12% (v2 da regra geral)

    // Teste 10 + 11 (Regra Específica de Parceiro vence Geral: Modelo A 20% sobre R$ 500 = R$ 100 plataforma / R$ 400 parceiro)
    const opKeyMain = `OP-MAIN-${stamp}`;
    const calcA = await req('/api/remuneration/engine', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'calculate',
        operationKey: opKeyMain,
        partnerContractId: partnerAContractId,
        participantId: partnerAParticipantId,
        participantCategory: 'seguradora',
        partnerId: PARTNER_A_ID,
        productId: PRODUCT_AUTO_A_ID,
        productCategoryId: CAT_AUTO_ID,
        operationType: 'seguro_novo',
        acquisitionChannel: `canal-${stamp}`,
        saleTotalReais: 3500,
        premiumReais: 3500,
        distributorRemunerationReais: 500,
      },
    });
    expect(calcA.status).toBe(201);
    expect(calcA.json.ok).toBe(true);
    expect(calcA.json.ruleId).toBe(partnerSpecificRuleId);
    expect(calcA.json.platformAmountCents).toBe(10000);
    expect(calcA.json.participantAmountCents).toBe(40000);
    calcMainId = String(calcA.json.calculationId);
    createdCalcIds.push(calcMainId);

    // Teste 17: Prevenção de duplicidade (mesma operationKey -> idempotentReplay=true e mesmo ID)
    const dupA = await req('/api/remuneration/engine', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'calculate',
        operationKey: opKeyMain,
        partnerContractId: partnerAContractId,
        participantId: partnerAParticipantId,
        participantCategory: 'seguradora',
        partnerId: PARTNER_A_ID,
        operationType: 'seguro_novo',
        acquisitionChannel: `canal-${stamp}`,
        distributorRemunerationReais: 500,
      },
    });
    expect(dupA.json.idempotentReplay).toBe(true);
    expect(dupA.json.calculationId).toBe(calcMainId);

    // Teste 12: Cálculo Fixo (Modelo B — R$ 30,00 fixo por operação para o Corretor)
    const calcFixed = await req('/api/remuneration/engine', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'calculate',
        operationKey: `OP-FIXED-${stamp}`,
        partnerContractId: brokerContractId,
        participantId: brokerParticipantId,
        participantCategory: 'corretor',
        sellerId: SELLER_BROKER_ID,
        brokerProfileId: BROKER_PROFILE_ID,
        operationType: 'renovacao_seguro',
        acquisitionChannel: `canal-fixo-${stamp}`,
        saleTotalReais: 2000,
        premiumReais: 2000,
        distributorRemunerationReais: 300,
      },
    });
    expect(calcFixed.status).toBe(201);
    expect(calcFixed.json.ruleId).toBe(fixedRuleId);
    expect(calcFixed.json.platformAmountCents).toBe(3000);
    expect(calcFixed.json.participantAmountCents).toBe(27000);
    calcCancelId = String(calcFixed.json.calculationId);
    createdCalcIds.push(calcCancelId);

    // Teste 13: Cálculo Híbrido (Modelo E — R$ 50,00 fixo + 10% sobre base R$ 1.000,00 = R$ 150,00 plataforma)
    const calcHybrid = await req('/api/remuneration/engine', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'calculate',
        operationKey: `OP-HYBRID-${stamp}`,
        partnerContractId: partnerAContractId,
        participantId: partnerAParticipantId,
        participantCategory: 'administradora_consorcio',
        partnerId: PARTNER_A_ID,
        operationType: 'consorcio',
        acquisitionChannel: `canal-hibrido-${stamp}`,
        saleTotalReais: 250000,
        consortiumCreditReais: 250000,
        distributorRemunerationReais: 1000,
        authorizedBaseOverrideReais: 1000,
      },
    });
    expect(calcHybrid.status).toBe(201);
    expect(calcHybrid.json.ruleId).toBe(hybridRuleId);
    expect(calcHybrid.json.platformAmountCents).toBe(15000);
    expect(calcHybrid.json.participantAmountCents).toBe(85000);
    calcClawbackId = String(calcHybrid.json.calculationId);
    createdCalcIds.push(calcClawbackId);

    // Teste 10b: Bloqueio por conflito de regras de mesma especificidade e prioridade + resolução administrativa
    const c1 = await req('/api/remuneration/rules', {
      method: 'POST',
      jar: adminJar,
      body: {
        name: `Conflito A ${tag}`,
        ruleScope: 'partner',
        partnerId: PARTNER_A_ID,
        operationType: 'financiamento',
        acquisitionChannel: `canal-conflito-${stamp}`,
        modelCode: 'fixed_per_operation',
        calculationBase: 'fixed_fee',
        fixedAmountReais: 40,
        priorityOrder: 50,
      },
    });
    const c2 = await req('/api/remuneration/rules', {
      method: 'POST',
      jar: adminJar,
      body: {
        name: `Conflito B ${tag}`,
        ruleScope: 'partner',
        partnerId: PARTNER_A_ID,
        operationType: 'financiamento',
        acquisitionChannel: `canal-conflito-${stamp}`,
        modelCode: 'fixed_per_operation',
        calculationBase: 'fixed_fee',
        fixedAmountReais: 60,
        priorityOrder: 50,
      },
    });
    conflictRule1Id = String(c1.json.id);
    conflictRule2Id = String(c2.json.id);
    createdRuleIds.push(conflictRule1Id, conflictRule2Id);

    const conflictRun = await req('/api/remuneration/engine', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'calculate',
        operationKey: `OP-CONFLICT-${stamp}`,
        partnerContractId: partnerAContractId,
        participantId: partnerAParticipantId,
        partnerId: PARTNER_A_ID,
        operationType: 'financiamento',
        acquisitionChannel: `canal-conflito-${stamp}`,
        distributorRemunerationReais: 500,
      },
    });
    expect(conflictRun.status).toBe(409);
    expect(conflictRun.json.blockCode).toBe('RULE_CONFLICT');
    calcConflictId = String(conflictRun.json.calculationId);
    createdCalcIds.push(calcConflictId);

    const resolved = await req('/api/remuneration/engine', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'resolve_conflict',
        conflictCalculationId: calcConflictId,
        explicitRuleId: conflictRule1Id,
        reason: 'Prevalece acordo Conflito A conforme ata comercial assinada.',
      },
    });
    expect(resolved.status).toBe(200);
    expect(resolved.json.status).toBe('calculada');
    expect(resolved.json.platformAmountCents).toBe(4000);
  });

  it('Testes 14, 15 e 16: Cancelamento, Estorno/Ajuste Manual e Recebimento Parcial (ciclo de 8 estados)', async () => {
    // Teste 14: Cancelamento
    const cancelRes = await req('/api/remuneration/engine', {
      method: 'PATCH',
      jar: adminJar,
      body: {
        calculationId: calcCancelId,
        action: 'cancel',
        reason: 'Cliente desistiu dentro do prazo legal de arrependimento (7 dias CDC).',
      },
    });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.json.status).toBe('estornada');

    // Teste 15: Estorno (clawback) + Ajuste manual auditado
    const adjRes = await req('/api/remuneration/engine', {
      method: 'PATCH',
      jar: adminJar,
      body: {
        calculationId: calcClawbackId,
        action: 'manual_adjustment',
        amountReais: -10,
        deltaParticipantReais: 10,
        reason: 'Ajuste contratual pontual validado pela diretoria financeira.',
      },
    });
    expect(adjRes.status).toBe(200);

    const clawRes = await req('/api/remuneration/engine', {
      method: 'PATCH',
      jar: adminJar,
      body: {
        calculationId: calcClawbackId,
        action: 'clawback',
        amountReais: 140,
        reason: 'Cancelamento da cota de consórcio pela administradora antes da 2ª parcela.',
      },
    });
    expect(clawRes.status).toBe(200);
    expect(clawRes.json.status).toBe('estornada');

    // Teste 16: Pagamento/recebimento parcial no calcMainId (plataforma = R$ 100,00)
    // Aprovar -> Faturar -> 1º recebimento parcial R$ 40,00 -> 2º recebimento R$ 60,00 -> Disponível
    const appRes = await req('/api/remuneration/engine', {
      method: 'PATCH',
      jar: adminJar,
      body: { calculationId: calcMainId, action: 'approve', reason: 'Apólice emitida e conferida.' },
    });
    expect(appRes.status).toBe(200);
    expect(appRes.json.status).toBe('aprovada');

    const invRes = await req('/api/remuneration/engine', {
      method: 'PATCH',
      jar: adminJar,
      body: { calculationId: calcMainId, action: 'invoice', referenceCode: `NF-${stamp}`, reason: 'NFS-e emitida.' },
    });
    expect(invRes.status).toBe(200);
    expect(invRes.json.status).toBe('faturada');

    // Recebimento parcial 1 (R$ 40 de R$ 100): NÃO vira 'recebida' nem 'disponivel' ainda
    const part1 = await req('/api/remuneration/engine', {
      method: 'PATCH',
      jar: adminJar,
      body: {
        calculationId: calcMainId,
        action: 'record_receipt',
        amountReais: 40,
        referenceCode: `PIX-P1-${stamp}`,
        idempotencyKey: `rec-p1-${stamp}`,
        reason: '1ª parcela parcial recebida em conta bancária.',
      },
    });
    expect(part1.status).toBe(200);
    expect(part1.json.status).toBe('faturada');
    expect(part1.json.receivedAmountCents).toBe(4000);

    // Recebimento parcial 2 (R$ 60 restantes -> total R$ 100 -> status 'recebida')
    const part2 = await req('/api/remuneration/engine', {
      method: 'PATCH',
      jar: adminJar,
      body: {
        calculationId: calcMainId,
        action: 'record_receipt',
        amountReais: 60,
        referenceCode: `PIX-P2-${stamp}`,
        idempotencyKey: `rec-p2-${stamp}`,
        reason: '2ª parcela quita integralmente a obrigação.',
      },
    });
    expect(part2.status).toBe(200);
    expect(part2.json.status).toBe('recebida');
    expect(part2.json.receivedAmountCents).toBe(10000);

    // Liberar como disponível para repasse
    const avail = await req('/api/remuneration/engine', {
      method: 'PATCH',
      jar: adminJar,
      body: { calculationId: calcMainId, action: 'mark_available', reason: 'Saldo compensado e liberado.' },
    });
    expect(avail.status).toBe(200);
    expect(avail.json.status).toBe('disponivel');
  });

  it('Testes 7 e 8: Nova versão contratual exige novo aceite (reacceptance_required) e Expiração bloqueia (CONTRACT_EXPIRED)', async () => {
    // Teste 8: Publicar v2 do modelo contratual + solicitar novo aceite no contrato ativo do Parceiro A
    const pubV2 = await req('/api/remuneration/contracts', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'publish_version',
        templateId: customTemplateId,
        remunerationTermsSummary: 'v2 — Cláusula de estorno atualizada com janela de 60 dias',
        changeSummary: 'Atualização material da cláusula 3 (janela de estorno ajustada de 90 para 60 dias, sem retroatividade).',
        requiresReacceptance: true,
        flagActiveContractsForReacceptance: true,
        clauses: [
          { number: '1', title: 'Partes', body: 'Partes: {{participant_name}} (CNPJ/CPF {{cpf_cnpj}}).' },
          { number: '2', title: 'Remuneração v2', body: 'Condições vigentes: {{remuneration_summary}}.' },
          { number: '3', title: 'Vigência e Estorno v2', body: 'Estorno em 60 dias. Sem efeito retroativo sobre operações concluídas.' },
        ],
      },
    });
    expect(pubV2.status).toBe(201);
    expect(pubV2.json.versionNumber).toBe(2);

    const reqReacc = await req('/api/remuneration/contracts', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'request_reacceptance',
        partnerContractId: partnerAContractId,
        newContractVersionId: String(pubV2.json.versionId),
        reason: 'Solicitação formal de aceite da versão v2 com destaque das alterações.',
      },
    });
    expect(reqReacc.status).toBe(200);

    // Bloqueia operação enquanto aguarda novo aceite!
    const blkReacc = await req('/api/remuneration/engine', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'calculate',
        operationKey: `OP-REACC-${stamp}`,
        partnerContractId: partnerAContractId,
        participantId: partnerAParticipantId,
        partnerId: PARTNER_A_ID,
        operationType: 'seguro_novo',
        acquisitionChannel: `canal-${stamp}`,
        distributorRemunerationReais: 500,
      },
    });
    expect(blkReacc.status).toBe(422);
    expect(blkReacc.json.blockCode).toBe('CONTRACT_REACCEPTANCE_REQUIRED');

    // Novo aceite da v2 reativa o contrato
    const reacceptOk = await req(`/api/remuneration/contracts/${partnerAContractId}/accept`, {
      method: 'POST',
      jar: partnerAJar,
      body: {
        decision: 'accepted',
        readConfirmed: true,
        agreementDeclared: true,
        password: 'Protege@2026',
      },
    });
    expect(reacceptOk.status).toBe(201);
    expect(reacceptOk.json.contractStatus).toBe('active');

    // Teste 7: Expiração de contrato bloqueia operações futuras (CONTRACT_EXPIRED)
    const expRes = await req('/api/remuneration/contracts', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'expire_contract',
        partnerContractId: brokerContractId,
        reason: 'Vigência anual encerrada sem aditivo de renovação.',
      },
    });
    expect(expRes.status).toBe(200);

    const blkExp = await req('/api/remuneration/engine', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'calculate',
        operationKey: `OP-EXP-${stamp}`,
        partnerContractId: brokerContractId,
        participantId: brokerParticipantId,
        sellerId: SELLER_BROKER_ID,
        operationType: 'renovacao_seguro',
        acquisitionChannel: `canal-fixo-${stamp}`,
        distributorRemunerationReais: 300,
      },
    });
    expect(blkExp.status).toBe(422);
    expect(blkExp.json.blockCode).toBe('CONTRACT_EXPIRED');
  });

  it('Teste 18: Repasses e Conciliação Bancária Verificável (conta criptografada, titularidade, mínimo, comprovante)', async () => {
    // 18a) Parceiro A cadastra conta PIX (salva criptografada AES-256-GCM, status pending)
    const acc = await req('/api/remuneration/payouts', {
      method: 'POST',
      jar: partnerAJar,
      body: {
        action: 'save_account',
        participantId: partnerAParticipantId,
        holderName: 'Horizonte Companhia de Seguros S.A.',
        holderCpfCnpj: '11.222.333/0001-01',
        accountType: 'pix',
        pixKeyType: 'cnpj',
        pixKey: '11.222.333/0001-01',
        bankName: 'Banco Itaú',
      },
    });
    expect(acc.status).toBe(201);
    expect(acc.json.titularityStatus).toBe('pending');
    partnerAAccountId = String(acc.json.id);
    createdAccountIds.push(partnerAAccountId);

    // 18b) Bloqueia solicitação de repasse antes da validação de titularidade
    const blkTit = await req('/api/remuneration/payouts', {
      method: 'POST',
      jar: partnerAJar,
      body: {
        action: 'request_payout',
        financialAccountId: partnerAAccountId,
        amountReais: 400,
        paymentMethod: 'pix',
        calculationIds: [calcMainId],
      },
    });
    expect(blkTit.status).toBe(400);

    // 18c) Admin valida titularidade
    const ver = await req('/api/remuneration/payouts', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'verify_titularity',
        accountId: partnerAAccountId,
        status: 'verified',
        notes: 'CNPJ da chave PIX validado contra cartão CNPJ e contrato social.',
      },
    });
    expect(ver.status).toBe(200);

    // 18d) Bloqueia valor abaixo do mínimo configurado (R$ 50,00 padrão)
    const blkMin = await req('/api/remuneration/payouts', {
      method: 'POST',
      jar: partnerAJar,
      body: {
        action: 'request_payout',
        financialAccountId: partnerAAccountId,
        amountReais: 10,
        paymentMethod: 'pix',
      },
    });
    expect(blkMin.status).toBe(400);

    // 18e) Solicitação legítima de repasse R$ 400,00
    const reqP = await req('/api/remuneration/payouts', {
      method: 'POST',
      jar: partnerAJar,
      body: {
        action: 'request_payout',
        financialAccountId: partnerAAccountId,
        amountReais: 400,
        paymentMethod: 'pix',
        calculationIds: [calcMainId],
      },
    });
    expect(reqP.status).toBe(201);
    payoutRequestId = String(reqP.json.id);
    createdPayoutIds.push(payoutRequestId);

    // 18f) Aprovar -> Bloquear conciliação sem bankReference -> Conciliar com comprovante bancário verificável
    const appP = await req('/api/remuneration/payouts', {
      method: 'PATCH',
      jar: adminJar,
      body: { payoutRequestId, action: 'approve', reason: 'Aprovado no lote semanal de repasses.' },
    });
    expect(appP.status).toBe(200);
    expect(appP.json.status).toBe('approved');

    const noRef = await req('/api/remuneration/payouts', {
      method: 'PATCH',
      jar: adminJar,
      body: { payoutRequestId, action: 'reconcile_payment', reason: 'Tentativa sem comprovante' },
    });
    expect(noRef.status).toBe(400);

    const recOk = await req('/api/remuneration/payouts', {
      method: 'PATCH',
      jar: adminJar,
      body: {
        payoutRequestId,
        action: 'reconcile_payment',
        bankReference: `E2E-PIX-BCB-${stamp}`,
        reconciledAmountReais: 400,
        reason: 'Transferência PIX confirmada no extrato bancário oficial.',
      },
    });
    expect(recOk.status).toBe(200);
    expect(recOk.json.status).toBe('paid');
    expect(recOk.json.receiptReference).toBe(`E2E-PIX-BCB-${stamp}`);
  });

  it('Teste 19: Controle rigoroso de permissões RBAC em todas as rotas privadas de remuneração e SaaS', async () => {
    // Anônimo -> 401
    for (const ep of [
      '/api/remuneration/overview',
      '/api/remuneration/rules',
      '/api/remuneration/contracts',
      '/api/remuneration/engine',
      '/api/remuneration/payouts',
      '/api/remuneration/saas',
      '/api/remuneration/audit',
      '/api/remuneration/portal-summary',
    ]) {
      const r = await req(ep);
      expect(r.status, `Endpoint privado ${ep} deveria exigir 401`).toBe(401);
    }

    // Cliente -> 403 em TODAS as rotas de monetização
    for (const ep of ['/api/remuneration/overview', '/api/remuneration/rules', '/api/remuneration/saas', '/api/remuneration/audit', '/api/remuneration/portal-summary']) {
      const r = await req(ep, { jar: customerJar });
      expect(r.status, `Cliente deveria receber 403 em ${ep}`).toBe(403);
    }

    // Parceiro e Corretor -> 403 em SaaS, Auditoria Financeira, Overview Admin e criação de regras
    expect((await req('/api/remuneration/saas', { jar: partnerAJar })).status).toBe(403);
    expect((await req('/api/remuneration/saas', { jar: brokerJar })).status).toBe(403);
    expect((await req('/api/remuneration/audit', { jar: partnerAJar })).status).toBe(403);
    expect((await req('/api/remuneration/overview', { jar: partnerAJar })).status).toBe(403);
    expect(
      (
        await req('/api/remuneration/rules', {
          method: 'POST',
          jar: partnerAJar,
          body: { name: 'Tentativa', ruleScope: 'partner', modelCode: 'fixed_per_operation', fixedAmountReais: 1 },
        })
      ).status
    ).toBe(403);

    // Super Admin -> 200 no overview e em todos os endpoints administrativos
    const ov = await req('/api/remuneration/overview', { jar: adminJar });
    expect(ov.status).toBe(200);
    expect(Array.isArray(ov.json.models)).toBe(true);
    expect((ov.json.models as unknown[]).length).toBe(6);
  });

  it('Teste 20 (CRÍTICO): Isolamento absoluto — Parceiro B NÃO acessa regras, contratos, PDFs, cálculos, contas nem repasses do Parceiro A (HTTP + PostgreSQL FORCE RLS)', async () => {
    // 20a) HTTP: Parceiro B consulta regras, contratos, cálculos, repasses e portal-summary
    const bPortal = await req('/api/remuneration/portal-summary', { jar: partnerBJar });
    expect(bPortal.status).toBe(200);
    const bRules = (bPortal.json.rules || []) as Array<{ id: string }>;
    const bContracts = (bPortal.json.contracts || []) as Array<{ id: string }>;
    const bCalcs = (bPortal.json.calculations || []) as Array<{ id: string }>;
    const bAccounts = (bPortal.json.accounts || []) as Array<{ id: string }>;
    const bPayouts = (bPortal.json.payouts || []) as Array<{ id: string }>;

    expect(bRules.some((x) => x.id === partnerSpecificRuleId)).toBe(false);
    expect(bContracts.some((x) => x.id === partnerAContractId)).toBe(false);
    expect(bCalcs.some((x) => x.id === calcMainId)).toBe(false);
    expect(bAccounts.some((x) => x.id === partnerAAccountId)).toBe(false);
    expect(bPayouts.some((x) => x.id === payoutRequestId)).toBe(false);

    // 20b) HTTP: Parceiro B tenta baixar PDF ou assinar o contrato do Parceiro A -> 404 (invisível via RLS)
    const bPdfSteal = await req(`/api/remuneration/contracts/${partnerAContractId}/pdf`, { jar: partnerBJar });
    expect(bPdfSteal.status).toBe(404);

    const bAcceptSteal = await req(`/api/remuneration/contracts/${partnerAContractId}/accept`, {
      method: 'POST',
      jar: partnerBJar,
      body: { decision: 'accepted', readConfirmed: true, agreementDeclared: true, password: 'Protege@2026' },
    });
    expect(bAcceptSteal.status).toBe(404);

    // 20c) HTTP: Parceiro A VÊ seus próprios dados normalmente
    const aPortal = await req('/api/remuneration/portal-summary', { jar: partnerAJar });
    expect(aPortal.status).toBe(200);
    expect(((aPortal.json.contracts || []) as Array<{ id: string }>).some((x) => x.id === partnerAContractId)).toBe(true);
    expect(((aPortal.json.calculations || []) as Array<{ id: string }>).some((x) => x.id === calcMainId)).toBe(true);
    expect(((aPortal.json.payouts || []) as Array<{ id: string }>).some((x) => x.id === payoutRequestId)).toBe(true);

    // 20d) PostgreSQL FORCE ROW LEVEL SECURITY direto: consulta crua sem WHERE como Parceiro B retorna 0 registros do Parceiro A!
    const directRls = await withRlsContext(
      {
        role: 'partner_admin',
        userId: PARTNER_B_USER_ID,
        organizationId: ORG_ID,
        partnerId: PARTNER_B_ID,
      },
      async (client) => {
        const r1 = await client.query(`SELECT id FROM public.remuneration_rules WHERE id = $1`, [partnerSpecificRuleId]);
        const r2 = await client.query(`SELECT id FROM public.partner_contracts WHERE id = $1`, [partnerAContractId]);
        const r3 = await client.query(`SELECT id FROM public.remuneration_calculations WHERE id = $1`, [calcMainId]);
        const r4 = await client.query(`SELECT id FROM public.financial_accounts WHERE id = $1`, [partnerAAccountId]);
        const r5 = await client.query(`SELECT id FROM public.payout_requests WHERE id = $1`, [payoutRequestId]);
        const r6 = await client.query(`SELECT id FROM public.subscription_plans`);
        const r7 = await client.query(`SELECT id FROM public.financial_audit_logs`);
        return {
          rules: r1.rows.length,
          contracts: r2.rows.length,
          calcs: r3.rows.length,
          accounts: r4.rows.length,
          payouts: r5.rows.length,
          saasPlans: r6.rows.length,
          auditLogs: r7.rows.length,
        };
      }
    );
    expect(directRls).toEqual({
      rules: 0,
      contracts: 0,
      calcs: 0,
      accounts: 0,
      payouts: 0,
      saasPlans: 0,
      auditLogs: 0,
    });
  });

  it('Teste 21: Planos SaaS privados (criar, editar, duplicar, arquivar, cupom) e privacidade estrita na landing page pública /', async () => {
    // 21a) Landing page pública NÃO pode vazar planos SaaS, percentuais de comissão, taxas de repasse ou valores da plataforma
    const homeRes = await fetch(`${BASE_URL}/`);
    expect(homeRes.status).toBe(200);
    const homeHtml = await homeRes.text();
    for (const forbidden of [
      'Planos de Assinatura SaaS',
      'subscription_plans',
      'percentual de comissão',
      'taxa de repasse',
      'REMUNERAÇÃO E MONETIZAÇÃO',
      'Valor mensal',
    ]) {
      expect(homeHtml.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }

    // 21b) Criar plano privado
    const p1 = await req('/api/remuneration/saas', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'create_plan',
        name: `Plano Teste ${tag}`,
        slug: `plano-teste-${stamp}`,
        internalDescription: 'Plano privado para testes de homologação',
        monthlyPriceReais: 599,
        annualPriceReais: 5990,
        trialDays: 14,
        maxUsers: 12,
        maxQuotesMonthly: 1500,
        maxPartners: 25,
        maxStorageMb: 10240,
        features: [
          { key: 'crm', label: 'CRM Kanban Completo', included: true },
          { key: 'revenue_engine', label: 'Revenue Engine', included: true, limitValue: 'Ilimitado' },
        ],
        status: 'active',
      },
    });
    expect(p1.status).toBe(201);
    saasPlanId = String(p1.json.id);
    createdPlanIds.push(saasPlanId);

    // 21c) Duplicar plano e arquivar a cópia
    const dup = await req('/api/remuneration/saas', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'duplicate_plan',
        sourcePlanId: saasPlanId,
        newName: `Plano Cópia ${tag}`,
        newSlug: `plano-copia-${stamp}`,
      },
    });
    expect(dup.status).toBe(201);
    saasDupPlanId = String(dup.json.id);
    createdPlanIds.push(saasDupPlanId);

    const arch = await req('/api/remuneration/saas', {
      method: 'PATCH',
      jar: adminJar,
      body: { action: 'update_plan', planId: saasDupPlanId, status: 'archived' },
    });
    expect(arch.status).toBe(200);

    // 21d) Criar cupom de desconto (15%)
    const coup = await req('/api/remuneration/saas', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'create_coupon',
        code: saasCouponCode,
        description: 'Desconto comercial de homologação',
        discountType: 'percentage',
        discountValue: 15,
        maxRedemptions: 10,
      },
    });
    expect(coup.status).toBe(201);
  });

  it('Teste 22: Gestão de assinaturas SaaS (criar com cupom, uso/limites, suspender, cancelar e controle de publicação)', async () => {
    const sub = await req('/api/remuneration/saas', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'create_subscription',
        subscriberOrganizationName: `Corretora Assinante ${tag}`,
        subscriberCnpj: '77.888.999/0001-77',
        subscriberEmail: `assinante.${stamp}@teste.protege.br`,
        planId: saasPlanId,
        couponCode: saasCouponCode,
        billingCycle: 'monthly',
        gatewayProvider: 'stripe',
        startTrial: true,
      },
    });
    expect(sub.status).toBe(201);
    expect(sub.json.status).toBe('trialing');
    // R$ 599,00 - 15% = R$ 509,15 (50915 centavos)
    expect(sub.json.effectiveAmountCents).toBe(50915);
    saasSubscriptionId = String(sub.json.id);
    createdSubIds.push(saasSubscriptionId);

    // Atualizar uso e suspender
    const susp = await req('/api/remuneration/saas', {
      method: 'PATCH',
      jar: adminJar,
      body: {
        action: 'update_subscription',
        subscriptionId: saasSubscriptionId,
        status: 'suspended',
        usageUsers: 4,
        usageQuotesMonth: 120,
        reason: 'Suspensão preventiva de homologação para validar controle operacional.',
      },
    });
    expect(susp.status).toBe(200);

    // Controle de publicação (admin_only -> voltar a in_preparation)
    const pubMode = await req('/api/remuneration/saas', {
      method: 'PATCH',
      jar: adminJar,
      body: {
        action: 'set_publication_mode',
        publicationMode: 'admin_only',
        reason: 'Restrição administrativa em homologação.',
      },
    });
    expect(pubMode.status).toBe(200);

    const saasState = await req('/api/remuneration/saas', { jar: adminJar });
    expect(saasState.status).toBe(200);
    expect(saasState.json.publicationMode).toBe('admin_only');
  });

  it('Teste 23: Webhooks de cobrança SaaS (Stripe e Mercado Pago — validação HMAC-SHA256, eventos e idempotência)', async () => {
    const stripeSecret = process.env.STRIPE_WEBHOOK_SECRET || process.env.SESSION_SECRET || '';
    const mpSecret = process.env.MERCADO_PAGO_WEBHOOK_SECRET || process.env.SESSION_SECRET || '';
    expect(stripeSecret.length).toBeGreaterThanOrEqual(16);

    // 23a) Assinatura inválida -> 401
    const badSig = await req('/api/webhooks/billing/stripe', {
      method: 'POST',
      rawBody: JSON.stringify({ id: `evt-bad-${stamp}`, type: 'invoice.paid', subscriptionId: saasSubscriptionId }),
      headers: { 'x-billing-signature': 'sha256=invalida' },
    });
    expect(badSig.status).toBe(401);

    // 23b) Stripe invoice.paid com HMAC-SHA256 válido -> ativa assinatura e registra pagamento
    const evtPaidId = `evt-stripe-paid-${stamp}`;
    createdBillingEventIds.push(evtPaidId);
    const bodyPaid = JSON.stringify({
      id: evtPaidId,
      type: 'invoice.paid',
      subscriptionId: saasSubscriptionId,
      amountCents: 50915,
    });
    const sigPaid = crypto.createHmac('sha256', stripeSecret).update(bodyPaid).digest('hex');
    const okPaid = await req('/api/webhooks/billing/stripe', {
      method: 'POST',
      rawBody: bodyPaid,
      headers: { 'x-billing-signature': `sha256=${sigPaid}` },
    });
    expect(okPaid.status).toBe(200);
    expect(okPaid.json.ok).toBe(true);
    expect(okPaid.json.idempotentReplay).toBeFalsy();

    // 23c) Reenvio do mesmo evento -> idempotentReplay: true (sem duplicar cobrança)
    const replayPaid = await req('/api/webhooks/billing/stripe', {
      method: 'POST',
      rawBody: bodyPaid,
      headers: { 'x-billing-signature': `sha256=${sigPaid}` },
    });
    expect(replayPaid.status).toBe(200);
    expect(replayPaid.json.idempotentReplay).toBe(true);

    // 23d) Mercado Pago payment.rejected -> move assinatura para inadimplente (past_due)
    const evtFailId = `evt-mp-fail-${stamp}`;
    createdBillingEventIds.push(evtFailId);
    const bodyFail = JSON.stringify({
      id: evtFailId,
      type: 'payment.rejected',
      subscriptionId: saasSubscriptionId,
      amountCents: 50915,
      failureReason: 'Cartão recusado pelo emissor',
    });
    const sigFail = crypto.createHmac('sha256', mpSecret).update(bodyFail).digest('hex');
    const okFail = await req('/api/webhooks/billing/mercado_pago', {
      method: 'POST',
      rawBody: bodyFail,
      headers: { 'x-billing-signature': `sha256=${sigFail}` },
    });
    expect(okFail.status).toBe(200);

    // Confirmar que assinatura ficou past_due e pagamentos foram registrados
    const saasCheck = await req('/api/remuneration/saas', { jar: adminJar });
    const subs = (saasCheck.json.subscriptions || []) as Array<{ id: string; status: string }>;
    expect(subs.find((s) => s.id === saasSubscriptionId)?.status).toBe('past_due');
  });

  it('Teste 24: Auditoria financeira imutável — integridade da cadeia SHA-256 + exportações CSV e PDF (auditoria e rentabilidade)', async () => {
    const auditJson = await req('/api/remuneration/audit', { jar: adminJar });
    expect(auditJson.status).toBe(200);
    const chain = auditJson.json.chain as { totalEntries: number; chainIntact: boolean; brokenAtId: string | null };
    expect(chain.totalEntries).toBeGreaterThanOrEqual(15);
    expect(chain.chainIntact).toBe(true);
    expect(chain.brokenAtId).toBeNull();

    // Exportação CSV da auditoria
    const auditCsv = await req('/api/remuneration/audit?kind=audit&format=csv', { jar: adminJar });
    expect(auditCsv.status).toBe(200);
    expect(auditCsv.text).toContain('Hash SHA-256');

    // Exportação PDF da auditoria
    const auditPdf = await req('/api/remuneration/audit?kind=audit&format=pdf', { jar: adminJar });
    expect(auditPdf.status).toBe(200);
    expect(auditPdf.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // Exportação CSV e PDF da rentabilidade
    const profCsv = await req('/api/remuneration/audit?kind=profitability&format=csv', { jar: adminJar });
    expect(profCsv.status).toBe(200);
    expect(profCsv.text).toContain('Receita Plataforma');

    const profPdf = await req('/api/remuneration/audit?kind=profitability&format=pdf', { jar: adminJar });
    expect(profPdf.status).toBe(200);
    expect(profPdf.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });
});
