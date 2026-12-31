import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { withRlsContext, withSystemContext } from '@/lib/db';
import { verifySusepBrokerQualification } from '@/lib/auth';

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

const REQUIRED_34_TABLES = [
  'profiles',
  'organizations',
  'roles',
  'permissions',
  'customers',
  'partners',
  'insurers',
  'consortium_administrators',
  'products',
  'product_categories',
  'leads',
  'lead_assignments',
  'quote_requests',
  'quote_responses',
  'proposals',
  'contracts',
  'policy_records',
  'consortium_records',
  'commissions',
  'commission_installments',
  'commission_adjustments',
  'sellers',
  'campaigns',
  'referrals',
  'conversations',
  'messages',
  'notifications',
  'documents',
  'consent_records',
  'integrations',
  'integration_logs',
  'audit_logs',
  'renewal_reminders',
  'support_tickets',
];

describe('PROTEGE+ — Testes de Banco de Dados, Isolamento RLS e Gate SUSEP 2026', () => {
  beforeAll(() => {
    loadEnvLocal();
  });

  it('todas as 34 tabelas obrigatórias do modelo de dados existem no PostgreSQL', async () => {
    const existing = await withSystemContext(async (client) => {
      const { rows } = await client.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
      );
      return new Set(rows.map((r) => r.table_name));
    });

    for (const tbl of REQUIRED_34_TABLES) {
      expect(existing.has(tbl), `Tabela ausente: ${tbl}`).toBe(true);
    }
  });

  it('PostgreSQL FORCE ROW LEVEL SECURITY isola estritamente Parceiro A de Parceiro B', async () => {
    const partnerAId = '40000000-0000-4000-8000-000000000001'; // Horizonte Seguros
    const partnerBId = '40000000-0000-4000-8000-000000000003'; // Planalto Consórcios

    // Sessão RLS do Parceiro A
    const partnerAData = await withRlsContext(
      {
        role: 'partner_admin',
        userId: '50000000-0000-4000-8000-000000000004',
        partnerId: partnerAId,
      },
      async (client) => {
        const [leads, proposals, contracts, commissions] = await Promise.all([
          client.query<{ partner_id: string }>(`SELECT partner_id FROM public.leads`),
          client.query<{ partner_id: string }>(`SELECT partner_id FROM public.proposals`),
          client.query<{ partner_id: string }>(`SELECT partner_id FROM public.contracts`),
          client.query<{ partner_id: string }>(`SELECT partner_id FROM public.commissions`),
        ]);
        return {
          leads: leads.rows,
          proposals: proposals.rows,
          contracts: contracts.rows,
          commissions: commissions.rows,
        };
      }
    );

    expect(partnerAData.leads.length).toBeGreaterThan(0);
    expect(partnerAData.proposals.length).toBeGreaterThan(0);
    expect(partnerAData.contracts.length).toBeGreaterThan(0);
    expect(partnerAData.commissions.length).toBeGreaterThan(0);

    // GARANTIA ABSOLUTA: ZERO linhas de outro parceiro
    expect(partnerAData.leads.every((r) => r.partner_id === partnerAId)).toBe(true);
    expect(partnerAData.proposals.every((r) => r.partner_id === partnerAId)).toBe(true);
    expect(partnerAData.contracts.every((r) => r.partner_id === partnerAId)).toBe(true);
    expect(partnerAData.commissions.every((r) => r.partner_id === partnerAId)).toBe(true);

    // Sessão RLS do Parceiro B
    const partnerBData = await withRlsContext(
      {
        role: 'partner_admin',
        userId: '50000000-0000-4000-8000-000000000005',
        partnerId: partnerBId,
      },
      async (client) => {
        const [leads, contracts, commissions] = await Promise.all([
          client.query<{ partner_id: string }>(`SELECT partner_id FROM public.leads`),
          client.query<{ partner_id: string }>(`SELECT partner_id FROM public.contracts`),
          client.query<{ partner_id: string }>(`SELECT partner_id FROM public.commissions`),
        ]);
        return { leads: leads.rows, contracts: contracts.rows, commissions: commissions.rows };
      }
    );

    expect(partnerBData.leads.length).toBeGreaterThan(0);
    expect(partnerBData.leads.every((r) => r.partner_id === partnerBId)).toBe(true);
    expect(partnerBData.contracts.every((r) => r.partner_id === partnerBId)).toBe(true);
    expect(partnerBData.commissions.every((r) => r.partner_id === partnerBId)).toBe(true);
  });

  it('PostgreSQL RLS impede que Cliente A leia contratos ou leads de Cliente B', async () => {
    const customerAId = '52000000-0000-4000-8000-000000000001';
    const customerBId = '52000000-0000-4000-8000-000000000002';

    const rows = await withRlsContext(
      {
        role: 'customer',
        userId: '50000000-0000-4000-8000-000000000006',
        customerId: customerAId,
      },
      async (client) => {
        const contracts = await client.query<{ customer_id: string }>(`SELECT customer_id FROM public.contracts`);
        const leads = await client.query<{ customer_id: string }>(`SELECT customer_id FROM public.leads`);
        return { contracts: contracts.rows, leads: leads.rows };
      }
    );

    expect(rows.contracts.length).toBeGreaterThan(0);
    expect(rows.contracts.every((c) => c.customer_id === customerAId)).toBe(true);
    expect(rows.contracts.some((c) => c.customer_id === customerBId)).toBe(false);
    expect(rows.leads.every((l) => l.customer_id === customerAId)).toBe(true);
  });

  it('Gate Regulatório SUSEP 2026 bloqueia vendedor sem habilitação e autoriza corretor verificado', async () => {
    const brokerVerifiedId = '50000000-0000-4000-8000-000000000002';
    const sellerWithoutSusepId = '50000000-0000-4000-8000-000000000003';

    await withSystemContext(async (client) => {
      const ok = await verifySusepBrokerQualification(client, brokerVerifiedId, 'auto');
      expect(ok.allowed).toBe(true);
      expect(ok.susepCode).toBe('SUSEP-2026-44109');

      const blockedSeller = await verifySusepBrokerQualification(client, sellerWithoutSusepId, 'auto');
      expect(blockedSeller.allowed).toBe(false);

      const blockedNull = await verifySusepBrokerQualification(client, null, 'auto');
      expect(blockedNull.allowed).toBe(false);
    });
  });
});
