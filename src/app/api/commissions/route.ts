import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  isPartnerRole,
  isStaffRole,
  recordAuditLog,
  toRlsContext,
} from '@/lib/auth';

const createRuleSchema = z.object({
  partnerId: z.string().uuid(),
  productId: z.string().uuid().optional().nullable(),
  categoryId: z.string().uuid().optional().nullable(),
  ruleName: z.string().min(3),
  ruleType: z.enum(['percentage', 'fixed', 'percentage_received_commission', 'recurring']),
  commissionPct: z.coerce.number().min(0).max(100).optional().nullable(),
  fixedAmountReais: z.coerce.number().min(0).optional().nullable(),
  installmentsCount: z.coerce.number().min(1).max(60).default(1),
  clawbackWindowDays: z.coerce.number().min(0).max(730).default(90),
  defaultSellerRepassePct: z.coerce.number().min(0).max(100).default(30),
  requiresSusepBroker: z.boolean().default(false),
  contractReference: z.string().max(120).optional().nullable(),
});

const updateCommissionSchema = z.object({
  commissionId: z.string().uuid(),
  action: z.enum(['approve', 'mark_received', 'clawback', 'pay_installment', 'reconcile', 'set_partner_payout']),
  installmentId: z.string().uuid().optional(),
  amountReais: z.coerce.number().min(0).optional(),
  partnerPayoutReais: z.coerce.number().min(0).optional(),
  reason: z.string().max(400).optional(),
  referenceCode: z.string().max(80).optional(),
  reconciliationRef: z.string().max(120).optional(),
  effectivePaymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (session.role === 'customer') {
    return NextResponse.json({ error: 'Acesso financeiro restrito.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');
  const partnerId = searchParams.get('partnerId');
  const demo = searchParams.get('demo');

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const conds: string[] = [];
      const params: unknown[] = [];
      if (isPartnerRole(session.role)) {
        params.push(session.partnerId);
        conds.push(`cm.partner_id = $${params.length}`);
      } else if (session.role === 'seller') {
        params.push(session.sellerId);
        conds.push(`cm.seller_id = $${params.length}`);
      }
      if (status) {
        params.push(status);
        conds.push(`cm.status = $${params.length}`);
      }
      if (partnerId && !isPartnerRole(session.role)) {
        params.push(partnerId);
        conds.push(`cm.partner_id = $${params.length}`);
      }
      if (demo === 'real') conds.push('cm.is_demo = FALSE');
      else if (demo === 'demo') conds.push('cm.is_demo = TRUE');

      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const commRes = await client.query(
        `SELECT
          cm.*,
          ct.contract_number, ct.segment, ct.status AS contract_status,
          pt.name AS partner_name,
          pr.name AS product_name,
          s.display_name AS seller_name,
          bp.full_name AS broker_name, bp.susep_code AS broker_susep_code,
          cu.full_name AS customer_name
         FROM public.commissions cm
         JOIN public.contracts ct ON ct.id = cm.contract_id
         JOIN public.partners pt ON pt.id = cm.partner_id
         JOIN public.products pr ON pr.id = cm.product_id
         JOIN public.customers cu ON cu.id = ct.customer_id
         LEFT JOIN public.sellers s ON s.id = cm.seller_id
         LEFT JOIN public.profiles bp ON bp.id = cm.responsible_broker_profile_id
         ${where}
         ORDER BY cm.created_at DESC
         LIMIT 200`,
        params
      );

      const commIds = commRes.rows.map((r) => r.id);
      let installments: unknown[] = [];
      let adjustments: unknown[] = [];
      if (commIds.length > 0) {
        const instRes = await client.query(
          `SELECT * FROM public.commission_installments WHERE commission_id = ANY($1::uuid[]) ORDER BY installment_number ASC`,
          [commIds]
        );
        const adjRes = await client.query(
          `SELECT ca.*, p.full_name AS created_by_name
           FROM public.commission_adjustments ca
           LEFT JOIN public.profiles p ON p.id = ca.created_by
           WHERE ca.commission_id = ANY($1::uuid[])
           ORDER BY ca.created_at DESC`,
          [commIds]
        );
        installments = instRes.rows;
        adjustments = adjRes.rows;
      }

      const rulesRes = await client.query(
        `SELECT r.*, pt.name AS partner_name, pr.name AS product_name, pc.name AS category_name
         FROM public.partner_commission_rules r
         JOIN public.partners pt ON pt.id = r.partner_id
         LEFT JOIN public.products pr ON pr.id = r.product_id
         LEFT JOIN public.product_categories pc ON pc.id = r.category_id
         WHERE ($1::uuid IS NULL OR r.partner_id = $1::uuid)
         ORDER BY pt.name, r.rule_name`,
        [isPartnerRole(session.role) ? session.partnerId : null]
      );

      // Resumo rigoroso: NUNCA soma prevista como recebida!
      const summary = commRes.rows.reduce(
        (acc, row) => {
          acc.totalSalesCents += Number(row.sale_value_cents || 0);
          acc.contractedCents += Number(row.contracted_amount_cents || 0);
          acc.expectedCents += Number(row.expected_amount_cents || 0);
          acc.approvedCents += Number(row.approved_amount_cents || 0);
          acc.receivedCents += Number(row.received_amount_cents || 0);
          acc.clawbackCents += Number(row.clawback_amount_cents || 0);
          acc.sellerRepasseCents += Number(row.seller_repasse_cents || 0);
          acc.netCents += Number(row.net_amount_cents || 0);
          return acc;
        },
        {
          totalSalesCents: 0,
          contractedCents: 0,
          expectedCents: 0,
          approvedCents: 0,
          receivedCents: 0,
          clawbackCents: 0,
          sellerRepasseCents: 0,
          netCents: 0,
        }
      );

      // Lucratividade por produto, parceiro e vendedor + Relatório mensal real (Seção 3.7)
      const byPartnerMap = new Map<string, { name: string; salesCents: number; receivedCents: number; expectedCents: number; clawbackCents: number; netCents: number; count: number }>();
      const byProductMap = new Map<string, { name: string; segment: string; salesCents: number; receivedCents: number; expectedCents: number; netCents: number; count: number }>();
      const bySellerMap = new Map<string, { name: string; salesCents: number; receivedCents: number; repasseCents: number; netCents: number; count: number }>();
      const monthlyMap = new Map<string, { month: string; salesCents: number; receivedCents: number; expectedCents: number; clawbackCents: number; netCents: number; count: number }>();

      for (const row of commRes.rows) {
        const pEntry = byPartnerMap.get(row.partner_name) ?? {
          name: row.partner_name,
          salesCents: 0,
          receivedCents: 0,
          expectedCents: 0,
          clawbackCents: 0,
          netCents: 0,
          count: 0,
        };
        pEntry.salesCents += Number(row.sale_value_cents || 0);
        pEntry.receivedCents += Number(row.received_amount_cents || 0);
        pEntry.expectedCents += Number(row.expected_amount_cents || 0);
        pEntry.clawbackCents += Number(row.clawback_amount_cents || 0);
        pEntry.netCents += Number(row.net_amount_cents || 0);
        pEntry.count += 1;
        byPartnerMap.set(row.partner_name, pEntry);

        const prEntry = byProductMap.get(row.product_name) ?? {
          name: row.product_name,
          segment: row.segment,
          salesCents: 0,
          receivedCents: 0,
          expectedCents: 0,
          netCents: 0,
          count: 0,
        };
        prEntry.salesCents += Number(row.sale_value_cents || 0);
        prEntry.receivedCents += Number(row.received_amount_cents || 0);
        prEntry.expectedCents += Number(row.expected_amount_cents || 0);
        prEntry.netCents += Number(row.net_amount_cents || 0);
        prEntry.count += 1;
        byProductMap.set(row.product_name, prEntry);

        const sellerName = row.seller_name || 'Sem vendedor vinculado';
        const sEntry = bySellerMap.get(sellerName) ?? {
          name: sellerName,
          salesCents: 0,
          receivedCents: 0,
          repasseCents: 0,
          netCents: 0,
          count: 0,
        };
        sEntry.salesCents += Number(row.sale_value_cents || 0);
        sEntry.receivedCents += Number(row.received_amount_cents || 0);
        sEntry.repasseCents += Number(row.seller_repasse_cents || 0);
        sEntry.netCents += Number(row.net_amount_cents || 0);
        sEntry.count += 1;
        bySellerMap.set(sellerName, sEntry);

        const month = new Date(row.created_at).toISOString().slice(0, 7);
        const mEntry = monthlyMap.get(month) ?? {
          month,
          salesCents: 0,
          receivedCents: 0,
          expectedCents: 0,
          clawbackCents: 0,
          netCents: 0,
          count: 0,
        };
        mEntry.salesCents += Number(row.sale_value_cents || 0);
        mEntry.receivedCents += Number(row.received_amount_cents || 0);
        mEntry.expectedCents += Number(row.expected_amount_cents || 0);
        mEntry.clawbackCents += Number(row.clawback_amount_cents || 0);
        mEntry.netCents += Number(row.net_amount_cents || 0);
        mEntry.count += 1;
        monthlyMap.set(month, mEntry);
      }

      const accountsReceivable = (installments as Array<Record<string, unknown>>).filter(
        (inst) => inst.status === 'prevista' || inst.status === 'aprovada'
      );

      return {
        commissions: commRes.rows,
        installments,
        accountsReceivable,
        adjustments,
        rules: rulesRes.rows,
        summary,
        profitabilityByPartner: Array.from(byPartnerMap.values()),
        profitabilityByProduct: Array.from(byProductMap.values()),
        profitabilityBySeller: Array.from(bySellerMap.values()),
        monthlySummary: Array.from(monthlyMap.values()).sort((a, b) => b.month.localeCompare(a.month)),
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/commissions GET]', err);
    return NextResponse.json({ error: 'Erro ao consultar comissões.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!isStaffRole(session.role)) {
    return NextResponse.json({ error: 'Sem permissão para criar regras comerciais de comissão.' }, { status: 403 });
  }

  try {
    const parsed = createRuleSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados da regra inválidos.' },
        { status: 400 }
      );
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const created = await withRlsContext(toRlsContext(session), async (client) => {
      const ins = await client.query<{ id: string }>(
        `INSERT INTO public.partner_commission_rules
         (partner_id, product_id, category_id, rule_name, rule_type, commission_pct, fixed_amount_cents, installments_count, clawback_window_days, default_seller_repasse_pct, requires_susep_broker, contract_reference, active, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,TRUE,FALSE)
         RETURNING id`,
        [
          d.partnerId,
          d.productId ?? null,
          d.categoryId ?? null,
          d.ruleName,
          d.ruleType,
          d.commissionPct ?? null,
          d.fixedAmountReais != null ? Math.round(d.fixedAmountReais * 100) : null,
          d.installmentsCount,
          d.clawbackWindowDays,
          d.defaultSellerRepassePct,
          d.requiresSusepBroker,
          d.contractReference ?? null,
        ]
      );
      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        partnerId: d.partnerId,
        action: 'commission_rule.created',
        entityType: 'partner_commission_rule',
        entityId: ins.rows[0].id,
        newState: { ruleName: d.ruleName, ruleType: d.ruleType, commissionPct: d.commissionPct ?? null },
        ipAddress: meta.ipAddress,
      });
      return ins.rows[0];
    });

    return NextResponse.json({ ok: true, id: created.id }, { status: 201 });
  } catch (err) {
    console.error('[api/commissions POST]', err);
    return NextResponse.json({ error: 'Erro ao cadastrar regra comercial.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!isStaffRole(session.role) && !isPartnerRole(session.role)) {
    return NextResponse.json({ error: 'Sem permissão para movimentar comissões.' }, { status: 403 });
  }

  try {
    const parsed = updateCommissionSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Dados inválidos.', issues: parsed.error.issues }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const updated = await withRlsContext(toRlsContext(session), async (client) => {
      const { rows } = await client.query<{
        id: string;
        partner_id: string;
        contracted_amount_cents: string;
        expected_amount_cents: string;
        approved_amount_cents: string;
        received_amount_cents: string;
        clawback_amount_cents: string;
        seller_repasse_pct: string;
        status: string;
        is_demo: boolean;
      }>(`SELECT * FROM public.commissions WHERE id = $1 LIMIT 1`, [d.commissionId]);

      if (rows.length === 0) return null;
      const cm = rows[0];
      if (isPartnerRole(session.role) && cm.partner_id !== session.partnerId) return null;
      const contracted = Number(cm.contracted_amount_cents);
      const repassePct = Number(cm.seller_repasse_pct);

      if (d.action === 'approve') {
        await client.query(
          `UPDATE public.commissions
           SET status = 'aprovada', approved_amount_cents = GREATEST(approved_amount_cents, expected_amount_cents), expected_amount_cents = 0
           WHERE id = $1`,
          [cm.id]
        );
        await client.query(
          `UPDATE public.commission_installments SET status = 'aprovada' WHERE commission_id = $1 AND status = 'prevista'`,
          [cm.id]
        );
      } else if (d.action === 'mark_received') {
        const payDate = d.effectivePaymentDate || new Date().toISOString().slice(0, 10);
        const repasse = Math.round(contracted * (repassePct / 100));
        await client.query(
          `UPDATE public.commissions
           SET status = 'recebida',
               expected_amount_cents = 0,
               approved_amount_cents = 0,
               received_amount_cents = contracted_amount_cents,
               seller_repasse_cents = $2,
               net_amount_cents = contracted_amount_cents - $2 - clawback_amount_cents - partner_payout_cents,
               effective_payment_date = $3
           WHERE id = $1`,
          [cm.id, repasse, payDate]
        );
        await client.query(
          `UPDATE public.commission_installments SET status = 'recebida', paid_date = $2, reference_code = COALESCE($3, reference_code) WHERE commission_id = $1 AND status <> 'estornada'`,
          [cm.id, payDate, d.referenceCode ?? null]
        );
      } else if (d.action === 'reconcile') {
        const ref = d.reconciliationRef?.trim() || d.referenceCode?.trim() || `CONC-${Date.now()}`;
        await client.query(
          `UPDATE public.commissions
           SET reconciled_at = NOW(), reconciliation_ref = $2
           WHERE id = $1`,
          [cm.id, ref]
        );
      } else if (d.action === 'set_partner_payout') {
        const payoutCents = Math.round((d.partnerPayoutReais ?? 0) * 100);
        await client.query(
          `UPDATE public.commissions
           SET partner_payout_cents = $2,
               net_amount_cents = received_amount_cents - seller_repasse_cents - clawback_amount_cents - $2
           WHERE id = $1`,
          [cm.id, payoutCents]
        );
      } else if (d.action === 'pay_installment' && d.installmentId) {
        const payDate = d.effectivePaymentDate || new Date().toISOString().slice(0, 10);
        await client.query(
          `UPDATE public.commission_installments SET status = 'recebida', paid_date = $2, reference_code = COALESCE($3, reference_code) WHERE id = $1 AND commission_id = $4`,
          [d.installmentId, payDate, d.referenceCode ?? null, cm.id]
        );
        const totals = await client.query<{
          prevista: string;
          aprovada: string;
          recebida: string;
          estornada: string;
        }>(
          `SELECT
            COALESCE(SUM(amount_cents) FILTER (WHERE status = 'prevista'), 0)::text AS prevista,
            COALESCE(SUM(amount_cents) FILTER (WHERE status = 'aprovada'), 0)::text AS aprovada,
            COALESCE(SUM(amount_cents) FILTER (WHERE status = 'recebida'), 0)::text AS recebida,
            COALESCE(SUM(amount_cents) FILTER (WHERE status = 'estornada'), 0)::text AS estornada
           FROM public.commission_installments WHERE commission_id = $1`,
          [cm.id]
        );
        const t = totals.rows[0];
        const rec = Number(t.recebida);
        const prev = Number(t.prevista);
        const appr = Number(t.aprovada);
        const est = Number(t.estornada);
        const nextStatus = prev === 0 && appr === 0 && rec > 0 ? 'recebida' : appr > 0 ? 'aprovada' : 'prevista';
        const repasse = Math.round(rec * (repassePct / 100));
        await client.query(
          `UPDATE public.commissions
           SET status = $2, expected_amount_cents = $3, approved_amount_cents = $4, received_amount_cents = $5,
               clawback_amount_cents = $6, seller_repasse_cents = $7, net_amount_cents = $5 - $7 - $6 - partner_payout_cents,
               effective_payment_date = CASE WHEN $2 = 'recebida' THEN $8::date ELSE effective_payment_date END
           WHERE id = $1`,
          [cm.id, nextStatus, prev, appr, rec, est, repasse, payDate]
        );
      } else if (d.action === 'clawback') {
        const reason = d.reason?.trim() || 'Estorno por cancelamento ou inadimplência do contrato';
        const clawbackCents =
          d.amountReais !== undefined && d.amountReais > 0
            ? Math.round(d.amountReais * 100)
            : contracted;
        await client.query(
          `UPDATE public.commissions
           SET status = 'estornada',
               expected_amount_cents = 0,
               approved_amount_cents = 0,
               clawback_amount_cents = clawback_amount_cents + $2,
               seller_repasse_cents = 0,
               net_amount_cents = received_amount_cents - (clawback_amount_cents + $2),
               notes = $3
           WHERE id = $1`,
          [cm.id, clawbackCents, reason]
        );
        await client.query(
          `UPDATE public.commission_installments SET status = 'estornada' WHERE commission_id = $1 AND status IN ('prevista','aprovada')`,
          [cm.id]
        );
        await client.query(
          `INSERT INTO public.commission_adjustments (commission_id, adjustment_type, amount_cents, reason, created_by, is_demo)
           VALUES ($1,'estorno',$2,$3,$4,$5)`,
          [cm.id, -clawbackCents, reason, session.userId, cm.is_demo]
        );
      }

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        partnerId: cm.partner_id,
        action: `commission.${d.action}`,
        entityType: 'commission',
        entityId: cm.id,
        previousState: { status: cm.status },
        newState: { action: d.action, reason: d.reason ?? null, reconciliationRef: d.reconciliationRef ?? null },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return { id: cm.id };
    });

    if (!updated) {
      return NextResponse.json({ error: 'Comissão não encontrada ou sem permissão.' }, { status: 404 });
    }

    metric('commissions.updated', 1, { action: d.action });
    return NextResponse.json({ ok: true, id: updated.id });
  } catch (err) {
    console.error('[api/commissions PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar comissão.' }, { status: 500 });
  }
}
