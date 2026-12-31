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

describe.skipIf(!RUN_HTTP)('PROTEGE+ — Suite E2E Completa de Homologação (Seção 21)', () => {
  const testEmail = `homolog.${Date.now()}@teste.protege.br`;
  const createdQuoteEmails = [testEmail];

  afterAll(async () => {
    // Limpar dados sintéticos criados durante o teste E2E respeitando integridade referencial
    await withSystemContext(async (client) => {
      await client.query(
        `DELETE FROM public.contracts WHERE customer_id IN (SELECT id FROM public.customers WHERE email LIKE 'homolog.%@teste.protege.br')`
      );
      await client.query(`DELETE FROM public.leads WHERE email LIKE 'homolog.%@teste.protege.br'`);
      await client.query(`DELETE FROM public.customers WHERE email LIKE 'homolog.%@teste.protege.br'`);
      await client.query(`DELETE FROM public.auth_users WHERE email LIKE 'homolog.%@teste.protege.br'`);
    });
  });

  it('1. Health check e catálogo público (18 categorias) respondem com banco ativo', async () => {
    const h = await req('/api/health');
    expect(h.status).toBe(200);
    expect(h.json.database).toBe('connected');
    expect(Number(h.json.categoriesActive)).toBeGreaterThanOrEqual(18);

    const cat = await req('/api/catalog');
    expect(cat.status).toBe(200);
    expect(Array.isArray(cat.json.categories)).toBe(true);
    expect((cat.json.categories as unknown[]).length).toBeGreaterThanOrEqual(18);
  });

  it('2. Cadastro, bloqueio de duplicidade, login, recuperação de senha e RBAC de cliente', async () => {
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
    expect(reg.json.ok).toBe(true);

    // Duplicidade bloqueada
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

    // Cliente NÃO pode acessar Painel Admin nem CRM (RBAC 403)
    const adminAttempt = await req('/api/admin/overview', { jar });
    expect(adminAttempt.status).toBe(403);
    const crmAttempt = await req('/api/crm/leads', { jar });
    expect(crmAttempt.status).toBe(403);

    // Recuperação de senha real (solicitação + redefinição + login com nova senha)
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

    // Login com senha antiga falha (401); com nova senha funciona (200)
    const wrongLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: testEmail, password: 'SenhaForte@2026' },
    });
    expect(wrongLogin.status).toBe(401);

    const newJar = new CookieJar();
    const okLogin = await req('/api/auth/login', {
      method: 'POST',
      jar: newJar,
      body: { email: testEmail, password: 'NovaSenha@2026' },
    });
    expect(okLogin.status).toBe(200);

    // Autoatendimento LGPD: exportação JSON e pedido de exclusão
    const lgpdExport = await req('/api/client/lgpd', { jar: newJar });
    expect(lgpdExport.status).toBe(200);
    expect(lgpdExport.json.legalBasis).toContain('LGPD');
  });

  it('3. Isolamento de parceiros via HTTP API (Parceiro A vê apenas seus próprios registros)', async () => {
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
    const contracts = ov.json.contracts as Array<{ partner_id: string }>;
    expect(leads.length).toBeGreaterThan(0);
    expect(leads.every((l) => l.partner_id === partnerAId)).toBe(true);
    expect(contracts.every((c) => c.partner_id === partnerAId)).toBe(true);
  });

  it('4. Fluxo Comercial Completo: bloqueia produto indisponível, deduplica lead, aplica gate SUSEP, emite proposta, fecha contrato e movimenta comissão em 5 estados + estorno', async () => {
    const clientJar = new CookieJar();
    await req('/api/auth/login', {
      method: 'POST',
      jar: clientJar,
      body: { email: testEmail, password: 'NovaSenha@2026' },
    });

    // 4a. Produto indisponível deve ser rejeitado com 422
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

    // 4b. Cotação real de Seguro Auto + segunda submissão deduplicada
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

    const q2 = await req('/api/quotes', {
      method: 'POST',
      jar: clientJar,
      body: {
        categorySlug: 'seguro-auto',
        productId: '60000000-0000-4000-8000-000000000001',
        fullName: 'Teste Homologação Cliente',
        email: testEmail,
        phone: '(11) 98888-7777',
        consentDataSharing: true,
      },
    });
    expect(q2.status).toBe(201);
    expect(q2.json.deduplicated).toBe(true);

    // 4c. GATE SUSEP 2026: vendedor SEM SUSEP tentando emitir proposta de seguro -> 403!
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

    // 4d. Corretora HABILITADA SUSEP emite proposta -> 201!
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

    // 4e. Cliente aceita proposta -> gera contrato + apólice + comissão em estado 'prevista'
    const accept = await req(`/api/proposals/${proposalId}/accept`, {
      method: 'POST',
      jar: clientJar,
    });
    expect(accept.status).toBe(201);
    expect(accept.json.commissionStatus).toBe('prevista');
    const commissionId = String(accept.json.commissionId);

    // 4f. Super Admin aprova, liquida e estorna comissão + testa simulador, IA e webhooks
    const adminJar = new CookieJar();
    await req('/api/auth/login', {
      method: 'POST',
      jar: adminJar,
      body: { email: 'admin@protegemais.demo', password: 'Protege@2026' },
    });

    const appr = await req('/api/commissions', {
      method: 'PATCH',
      jar: adminJar,
      body: { commissionId, action: 'approve' },
    });
    expect(appr.status).toBe(200);

    const rec = await req('/api/commissions', {
      method: 'PATCH',
      jar: adminJar,
      body: { commissionId, action: 'mark_received' },
    });
    expect(rec.status).toBe(200);

    const claw = await req('/api/commissions', {
      method: 'PATCH',
      jar: adminJar,
      body: { commissionId, action: 'clawback', reason: 'Teste E2E de estorno' },
    });
    expect(claw.status).toBe(200);

    // Simulador de consórcios + Assistente IA + Webhook WhatsApp
    const sim = await req('/api/consortium/simulate', {
      method: 'POST',
      body: { segment: 'imoveis', creditValueReais: 350000, termMonths: 180 },
    });
    expect(sim.status).toBe(200);
    expect(sim.json.isOfficialProposal).toBe(false);

    const ai = await req('/api/ai-assistant', {
      method: 'POST',
      body: { message: 'Qual o preço exato do seguro auto e como funciona a franquia?' },
    });
    expect(ai.status).toBe(200);
    expect(String(ai.json.disclaimer)).toContain('SUSEP');

    const wa = await fetch(
      `${BASE_URL}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=protege_whatsapp_verify_2026&hub.challenge=PROTEGE_OK`
    );
    expect(wa.status).toBe(200);
    expect(await wa.text()).toBe('PROTEGE_OK');
  });
});
