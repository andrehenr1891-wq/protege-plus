import { afterAll, describe, expect, it } from 'vitest';
import { withSystemContext } from '@/lib/db';
import fs from 'node:fs';
import path from 'node:path';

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
  options: { method?: string; body?: unknown; jar?: CookieJar } = {}
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const cookieHeader = options.jar?.header();
  if (cookieHeader) headers.Cookie = cookieHeader;

  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  options.jar?.capture(res);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, res };
}

describe.skipIf(!RUN_HTTP)('PROTEGE+ — Suite E2E Completa de Homologação SaaS Operacional', () => {
  const stamp = Date.now();
  const testEmail = `homolog.${stamp}@teste.protege.br`;
  const testPartnerCnpj = `99.${String(stamp).slice(-6, -3)}.${String(stamp).slice(-3)}/0001-99`;
  const testFinanceEmail = `finance.${stamp}@teste.protege.br`;

  afterAll(async () => {
    await withSystemContext(async (client) => {
      await client.query(
        `DELETE FROM public.contracts WHERE customer_id IN (SELECT id FROM public.customers WHERE email LIKE 'homolog.%@teste.protege.br')`
      );
      await client.query(`DELETE FROM public.contact_messages WHERE email LIKE 'homolog.%@teste.protege.br'`);
      await client.query(`DELETE FROM public.leads WHERE email LIKE 'homolog.%@teste.protege.br'`);
      await client.query(`DELETE FROM public.customers WHERE email LIKE 'homolog.%@teste.protege.br'`);
      await client.query(`DELETE FROM public.auth_users WHERE email LIKE 'homolog.%@teste.protege.br' OR email LIKE 'finance.%@teste.protege.br'`);
      await client.query(`DELETE FROM public.partners WHERE cnpj = $1`, [testPartnerCnpj]);
      await client.query(`DELETE FROM public.integrations WHERE provider_slug LIKE 'e2e-test-%'`);
      await client.query(`DELETE FROM public.faq_items WHERE question LIKE 'Pergunta E2E %'`);
    });
  });

  it('1. Health check, catálogo (18 categorias), páginas públicas (/seguros, /consorcios, /faq, /contato, /seja-parceiro) respondem 200', async () => {
    const h = await req('/api/health');
    expect(h.status).toBe(200);
    expect(h.json.database).toBe('connected');
    expect(Number(h.json.categoriesActive)).toBeGreaterThanOrEqual(18);

    for (const p of ['/seguros', '/consorcios', '/solucoes-financeiras', '/seja-parceiro', '/faq', '/contato']) {
      const r = await fetch(`${BASE_URL}${p}`);
      expect(r.status, `Página ${p} falhou`).toBe(200);
    }
  });

  it('2. Cadastro, bloqueio de duplicidade, login, recuperação de senha, LGPD e upload+download durável de documento', async () => {
    const jar = new CookieJar();
    const reg = await req('/api/auth/register', {
      method: 'POST',
      jar,
      body: {
        fullName: 'Teste Homologação Cliente',
        email: testEmail,
        password: 'SenhaForte@2026',
        cpfCnpj: '123.456.789-01',
        phone: '(11) 98888-7777',
        acceptedTerms: true,
        acceptedPrivacy: true,
        allowWhatsapp: true,
      },
    });
    expect(reg.status).toBe(201);

    const dup = await req('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Teste Duplicado',
        email: testEmail,
        password: 'SenhaForte@2026',
        acceptedTerms: true,
        acceptedPrivacy: true,
      },
    });
    expect(dup.status).toBe(409);

    const adminAttempt = await req('/api/admin/overview', { jar });
    expect(adminAttempt.status).toBe(403);

    const resetReq = await req('/api/auth/reset-password', {
      method: 'POST',
      body: { email: testEmail },
    });
    expect(resetReq.status).toBe(200);
    expect(typeof resetReq.json.devResetToken).toBe('string');

    const resetPut = await req('/api/auth/reset-password', {
      method: 'PUT',
      body: { token: resetReq.json.devResetToken, newPassword: 'NovaSenha@2026' },
    });
    expect(resetPut.status).toBe(200);

    const newJar = new CookieJar();
    const okLogin = await req('/api/auth/login', {
      method: 'POST',
      jar: newJar,
      body: { email: testEmail, password: 'NovaSenha@2026' },
    });
    expect(okLogin.status).toBe(200);

    // Upload durável em PostgreSQL document_contents + Download autenticado
    const fd = new FormData();
    fd.append('file', new Blob(['Comprovante E2E PROTEGE+ 2026'], { type: 'text/plain' }), 'comprovante-e2e.txt');
    fd.append('documentType', 'identidade');
    const upRes = await fetch(`${BASE_URL}/api/client/documents`, {
      method: 'POST',
      headers: { Cookie: newJar.header() },
      body: fd,
    });
    expect(upRes.status).toBe(201);
    const upJson = (await upRes.json()) as { id: string; downloadUrl: string };
    expect(upJson.downloadUrl).toContain(upJson.id);

    const dlRes = await fetch(`${BASE_URL}${upJson.downloadUrl}`, {
      headers: { Cookie: newJar.header() },
    });
    expect(dlRes.status).toBe(200);
    expect(await dlRes.text()).toBe('Comprovante E2E PROTEGE+ 2026');

    // Usuário não autenticado NÃO baixa o documento (401)
    const anonDl = await fetch(`${BASE_URL}${upJson.downloadUrl}`);
    expect(anonDl.status).toBe(401);

    const lgpdExport = await req('/api/client/lgpd', { jar: newJar });
    expect(lgpdExport.status).toBe(200);
    expect(lgpdExport.json.legalBasis).toContain('LGPD');
  });

  it('3. Isolamento de parceiros via HTTP API + atualização cadastral + mensagem à administração', async () => {
    const partnerAJar = new CookieJar();
    const login = await req('/api/auth/login', {
      method: 'POST',
      jar: partnerAJar,
      body: { email: 'parceiro.seg@protegemais.demo', password: 'Protege@2026' },
    });
    expect(login.status).toBe(200);

    const ov = await req('/api/partner/overview', { jar: partnerAJar });
    expect(ov.status).toBe(200);
    const partnerAId = '40000000-0000-4000-8000-000000000001';
    const leads = ov.json.leads as Array<{ partner_id: string }>;
    expect(leads.length).toBeGreaterThan(0);
    expect(leads.every((l) => l.partner_id === partnerAId)).toBe(true);

    const msg = await req('/api/partner/overview', {
      method: 'POST',
      jar: partnerAJar,
      body: { subject: 'Atualização comercial E2E', message: 'Tabela de auto atualizada para homologação.' },
    });
    expect(msg.status).toBe(201);
  });

  it('4. Fluxo Comercial Completo: cotação multi-provedor, gate SUSEP, aceite pendente de confirmação verificável do parceiro, confirmação oficial, comissão 5 estados + conciliação + estorno', async () => {
    const clientJar = new CookieJar();
    await req('/api/auth/login', {
      method: 'POST',
      jar: clientJar,
      body: { email: testEmail, password: 'NovaSenha@2026' },
    });

    const unavail = await req('/api/quotes', {
      method: 'POST',
      jar: clientJar,
      body: {
        categorySlug: 'seguro-viagem',
        productId: '60000000-0000-4000-8000-000000000008',
        fullName: 'Teste Homologação Cliente',
        email: testEmail,
        phone: '(11) 98888-7777',
        consentDataSharing: true,
      },
    });
    expect(unavail.status).toBe(422);

    const q1 = await req('/api/quotes', {
      method: 'POST',
      jar: clientJar,
      body: {
        categorySlug: 'seguro-auto',
        productId: '60000000-0000-4000-8000-000000000001',
        fullName: 'Teste Homologação Cliente',
        email: testEmail,
        phone: '(11) 98888-7777',
        estimatedValueReais: 85000,
        formData: { placa: 'TST1A23', marca_modelo: 'Honda HR-V', ano_modelo: 2025, cep_pernoite: '01310-100' },
        consentDataSharing: true,
      },
    });
    expect(q1.status).toBe(201);
    expect(q1.json.deduplicated).toBe(false);
    const quoteRequestId = String(q1.json.quoteRequestId);

    // Gate SUSEP 2026
    const sellerNoSusepJar = new CookieJar();
    await req('/api/auth/login', {
      method: 'POST',
      jar: sellerNoSusepJar,
      body: { email: 'vendedor@protegemais.demo', password: 'Protege@2026' },
    });
    const blockedProp = await req('/api/proposals', {
      method: 'POST',
      jar: sellerNoSusepJar,
      body: {
        quoteRequestId,
        productId: '60000000-0000-4000-8000-000000000001',
        title: 'Tentativa irregular sem SUSEP',
        totalPriceReais: 3100,
        monthlyInstallmentReais: 310,
        deductibleReais: 3500,
        coverages: ['Colisão 100% FIPE'],
        relevantExclusions: ['Uso comercial não declarado'],
        validUntil: '2027-02-01',
      },
    });
    expect(blockedProp.status).toBe(403);
    expect(blockedProp.json.code).toBe('SUSEP_QUALIFICATION_REQUIRED');

    // Corretor SUSEP emite proposta
    const brokerJar = new CookieJar();
    await req('/api/auth/login', {
      method: 'POST',
      jar: brokerJar,
      body: { email: 'corretor@protegemais.demo', password: 'Protege@2026' },
    });
    const okProp = await req('/api/proposals', {
      method: 'POST',
      jar: brokerJar,
      body: {
        quoteRequestId,
        productId: '60000000-0000-4000-8000-000000000001',
        title: 'Horizonte Auto Homologação E2E',
        totalPriceReais: 3200,
        monthlyInstallmentReais: 320,
        deductibleReais: 3200,
        coverages: ['Colisão, incêndio, roubo e furto (100% FIPE)', 'Terceiros R$ 200.000'],
        relevantExclusions: ['Embriaguez comprovada'],
        validUntil: '2027-02-01',
      },
    });
    expect(okProp.status).toBe(201);
    const proposalId = String(okProp.json.id);

    // Cliente aceita proposta -> nasce AGUARDANDO CONFIRMAÇÃO VERIFICÁVEL DO PARCEIRO (Seção 3.6)
    const accept = await req(`/api/proposals/${proposalId}/accept`, {
      method: 'POST',
      jar: clientJar,
    });
    expect(accept.status).toBe(201);
    expect(accept.json.partnerConfirmationStatus).toBe('awaiting_partner_confirmation');
    expect(accept.json.contractStatus).toBe('pending_docs');
    expect(accept.json.commissionStatus).toBe('prevista');
    const contractId = String(accept.json.contractId);
    const commissionId = String(accept.json.commissionId);

    // Parceiro confirma emissão verificável -> contrato passa para active + confirmed_by_partner
    const partnerJar = new CookieJar();
    await req('/api/auth/login', {
      method: 'POST',
      jar: partnerJar,
      body: { email: 'parceiro.seg@protegemais.demo', password: 'Protege@2026' },
    });
    const confirm = await req(`/api/contracts/${contractId}/confirm`, {
      method: 'POST',
      jar: partnerJar,
      body: { decision: 'confirm', confirmationCode: 'HORIZ-EMISSAO-2026-991', policyNumber: `AP-E2E-${stamp}` },
    });
    expect(confirm.status).toBe(200);
    expect(confirm.json.partnerConfirmationStatus).toBe('confirmed_by_partner');
    expect(confirm.json.status).toBe('active');

    // Admin aprova, liquida, concilia e estorna comissão
    const adminJar = new CookieJar();
    await req('/api/auth/login', {
      method: 'POST',
      jar: adminJar,
      body: { email: 'admin@protegemais.demo', password: 'Protege@2026' },
    });

    expect((await req('/api/commissions', { method: 'PATCH', jar: adminJar, body: { commissionId, action: 'approve' } })).status).toBe(200);
    expect((await req('/api/commissions', { method: 'PATCH', jar: adminJar, body: { commissionId, action: 'mark_received' } })).status).toBe(200);
    expect((await req('/api/commissions', { method: 'PATCH', jar: adminJar, body: { commissionId, action: 'reconcile', reconciliationRef: 'EXTRATO-2026-12' } })).status).toBe(200);
    expect((await req('/api/commissions', { method: 'PATCH', jar: adminJar, body: { commissionId, action: 'clawback', reason: 'Teste E2E de estorno' } })).status).toBe(200);
  });

  it('5. Central de Parcerias (/api/partners/apply + /api/admin/partnerships), Central de Integrações (teste HTTP real + falha SSRF), FAQ CRUD, Contato → CRM, RBAC Financeiro e Exportação CSV/PDF', async () => {
    // 5a. Credenciamento público via /seja-parceiro
    const apply = await req('/api/partners/apply', {
      method: 'POST',
      body: {
        name: 'Seguradora Teste E2E',
        legalName: 'Seguradora Teste E2E S.A.',
        cnpj: testPartnerCnpj,
        partnerType: 'insurer',
        regulatoryAuthority: 'susep',
        regulatoryCode: 'SUSEP-99999',
        contactName: 'Roberto Parcerias',
        contactEmail: `parceria.${stamp}@teste.protege.br`,
        contactPhone: '(11) 97777-6666',
        productsOfferedNotes: 'Seguro Auto, Residencial e Empresarial com API REST.',
        hasApi: true,
        consentLgpd: true,
      },
    });
    expect(apply.status).toBe(201);
    const newPartnerId = String(apply.json.partnerId);

    // 5b. Formulário público /contato criando oportunidade no CRM
    const contact = await req('/api/contact', {
      method: 'POST',
      body: {
        fullName: 'Visitante Contato E2E',
        email: testEmail,
        department: 'comercial',
        subject: 'Interesse Seguro Frota E2E',
        message: 'Gostaria de cotar seguro para 5 veículos comerciais da minha empresa.',
        consentLgpd: true,
      },
    });
    expect(contact.status).toBe(201);
    expect(contact.json.leadId).toBeTruthy();

    // 5c. Admin opera Central de Parcerias (estágio + checklist + convite)
    const adminJar = new CookieJar();
    await req('/api/auth/login', {
      method: 'POST',
      jar: adminJar,
      body: { email: 'admin@protegemais.demo', password: 'Protege@2026' },
    });

    const pList = await req('/api/admin/partnerships', { jar: adminJar });
    expect(pList.status).toBe(200);
    expect((pList.json.partners as Array<{ id: string }>).some((p) => p.id === newPartnerId)).toBe(true);

    const pUpdate = await req('/api/admin/partnerships', {
      method: 'POST',
      jar: adminJar,
      body: {
        action: 'update_partner',
        partnerId: newPartnerId,
        partnershipStage: 'em_homologacao',
        homologationChecklist: { cnpj_regular: true, registro_regulatorio_validado: true },
      },
    });
    expect(pUpdate.status).toBe(200);

    const pInvite = await req('/api/admin/partnerships', {
      method: 'POST',
      jar: adminJar,
      body: { action: 'send_invite', partnerId: newPartnerId },
    });
    expect(pInvite.status).toBe(200);
    expect(['sent', 'awaiting_provider']).toContain(pInvite.json.deliveryStatus);

    // 5d. Central de Integrações: cadastrar conector e executar teste real (bloqueia SSRF com erro honesto!)
    const intCreate = await req('/api/admin/integrations', {
      method: 'POST',
      jar: adminJar,
      body: {
        partnerId: newPartnerId,
        name: 'Conector E2E SSRF Check',
        providerSlug: `e2e-test-${stamp}`,
        providerType: 'insurer_api',
        environment: 'homologacao',
        modality: 'api_automated',
        endpointUrl: 'http://127.0.0.1:9999/fake',
        authType: 'none',
        isActive: false,
      },
    });
    expect(intCreate.status).toBe(201);
    const integId = String(intCreate.json.id);

    const intTest = await req('/api/admin/integrations', {
      method: 'PUT',
      jar: adminJar,
      body: { integrationId: integId },
    });
    expect(intTest.status).toBe(200);
    expect(intTest.json.ok).toBe(false);
    expect(intTest.json.availabilityStatus).toBe('unavailable');

    // 5e. FAQ CRUD
    const faqCreate = await req('/api/faq', {
      method: 'POST',
      jar: adminJar,
      body: { category: 'seguros', question: `Pergunta E2E ${stamp}`, answer: 'Resposta real gravada no PostgreSQL para homologação.' },
    });
    expect(faqCreate.status).toBe(201);

    // 5f. RBAC 9 perfis: criar usuário Financeiro -> acessa comissões e relatórios, mas BLOQUEADO (403) em usuários/parcerias
    const finUser = await req('/api/admin/users', {
      method: 'POST',
      jar: adminJar,
      body: {
        fullName: 'Analista Financeiro E2E',
        email: testFinanceEmail,
        password: 'Financeiro@2026',
        roleCode: 'finance',
      },
    });
    expect(finUser.status).toBe(201);

    const finJar = new CookieJar();
    const finLogin = await req('/api/auth/login', {
      method: 'POST',
      jar: finJar,
      body: { email: testFinanceEmail, password: 'Financeiro@2026' },
    });
    expect(finLogin.status).toBe(200);
    expect((await req('/api/commissions', { jar: finJar })).status).toBe(200);
    expect((await req('/api/admin/users', { jar: finJar })).status).toBe(403);
    expect((await req('/api/admin/partnerships', { jar: finJar })).status).toBe(403);

    // 5g. Relatórios reais (12 indicadores) + Exportação CSV e PDF 1.4 válido + Fila de Automações
    const rep = await req('/api/reports?days=365', { jar: adminJar });
    expect(rep.status).toBe(200);
    expect(Array.isArray(rep.json.quotesByProduct)).toBe(true);
    expect(Array.isArray(rep.json.salesByPeriod)).toBe(true);

    const csvRes = await fetch(`${BASE_URL}/api/reports/export?type=commissions&format=csv`, {
      headers: { Cookie: adminJar.header() },
    });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    expect(await csvRes.text()).toContain('Contrato');

    const pdfRes = await fetch(`${BASE_URL}/api/reports/export?type=sales&format=pdf`, {
      headers: { Cookie: adminJar.header() },
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBuf.toString('latin1', 0, 8)).toBe('%PDF-1.4');

    const autoRun = await req('/api/automations/run', { method: 'POST', jar: adminJar });
    expect(autoRun.status).toBe(200);
    expect(autoRun.json.ok).toBe(true);
  });
});
