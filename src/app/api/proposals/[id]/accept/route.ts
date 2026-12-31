import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext, withSystemContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  isPartnerRole,
  isStaffRole,
  recordAuditLog,
  toRlsContext,
  verifySusepBrokerQualification,
} from '@/lib/auth';
import { sendConsentAwareNotification } from '@/lib/integrations/connector';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.json({ error: 'Autenticação necessária para contratar uma proposta.' }, { status: 401 });
  }

  const { id: proposalId } = await context.params;
  const meta = extractRequestMeta(request);

  try {
    // 1. Verificar visibilidade da proposta sob RLS do usuário atual
    const visible = await withRlsContext(toRlsContext(session), async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM public.proposals WHERE id = $1 LIMIT 1`,
        [proposalId]
      );
      return rows.length > 0;
    });

    if (!visible) {
      return NextResponse.json({ error: 'Proposta não encontrada ou sem permissão de acesso.' }, { status: 404 });
    }

    // 2. Transação atômica de contratação: valida validade + SUSEP + cria contrato + apólice/consórcio + comissão prevista + parcelas + lembretes de renovação
    const result = await withSystemContext(async (client) => {
      const { rows } = await client.query<{
        id: string;
        organization_id: string;
        quote_request_id: string;
        partner_id: string;
        insurer_id: string | null;
        consortium_administrator_id: string | null;
        product_id: string;
        responsible_broker_profile_id: string | null;
        proposal_code: string;
        title: string;
        total_price_cents: string;
        monthly_installment_cents: string;
        deductible_cents: string | null;
        coverages: unknown;
        consortium_breakdown: Record<string, unknown> | null;
        valid_until: string;
        status: string;
        is_demo: boolean;
        segment: string;
        requires_susep_broker: boolean;
        commercial_rules: Record<string, unknown> | null;
        lead_id: string;
        customer_id: string | null;
        assigned_seller_id: string | null;
        customer_profile_id: string | null;
        susep_process_number: string | null;
        form_data: Record<string, unknown> | null;
      }>(
        `SELECT p.*, pc.segment, pc.requires_susep_broker, pc.commercial_rules,
                qr.lead_id, qr.customer_id, qr.form_data,
                l.assigned_seller_id, c.profile_id AS customer_profile_id,
                pr.susep_process_number
         FROM public.proposals p
         JOIN public.quote_requests qr ON qr.id = p.quote_request_id
         JOIN public.leads l ON l.id = qr.lead_id
         JOIN public.products pr ON pr.id = p.product_id
         JOIN public.product_categories pc ON pc.id = pr.category_id
         LEFT JOIN public.customers c ON c.id = qr.customer_id
         WHERE p.id = $1 LIMIT 1`,
        [proposalId]
      );

      if (rows.length === 0) return { errorStatus: 404, error: 'Proposta não localizada.' } as const;
      const p = rows[0];

      if (p.status === 'accepted') {
        return { errorStatus: 409, error: 'Esta proposta já foi contratada anteriormente.' } as const;
      }
      if (new Date(p.valid_until) < new Date(new Date().toISOString().slice(0, 10))) {
        return { errorStatus: 422, error: 'Proposta vencida. Solicite atualização ao parceiro.' } as const;
      }
      if (!p.customer_id) {
        return { errorStatus: 422, error: 'Cliente não vinculado à solicitação de cotação.' } as const;
      }

      // Autorização adicional: cliente só contrata própria proposta; parceiro só sua proposta
      if (session.role === 'customer' && p.customer_id !== session.customerId) {
        return { errorStatus: 403, error: 'Você só pode contratar propostas vinculadas ao seu CPF/conta.' } as const;
      }
      if (isPartnerRole(session.role) && p.partner_id !== session.partnerId) {
        return { errorStatus: 403, error: 'Parceiro não autorizado.' } as const;
      }
      if (!isStaffRole(session.role) && !isPartnerRole(session.role) && session.role !== 'customer') {
        return { errorStatus: 403, error: 'Perfil sem permissão para efetivar contratação.' } as const;
      }

      // Gate SUSEP obrigatório em seguros
      if (p.requires_susep_broker || p.segment === 'seguros') {
        const requiredSegment =
          typeof p.commercial_rules?.susep_segment === 'string'
            ? p.commercial_rules.susep_segment
            : null;
        const susepCheck = await verifySusepBrokerQualification(
          client,
          p.responsible_broker_profile_id,
          requiredSegment
        );
        if (!susepCheck.allowed) {
          await recordAuditLog(client, {
            actorProfileId: session.userId,
            actorRole: session.role,
            organizationId: p.organization_id,
            partnerId: p.partner_id,
            action: 'compliance.susep_contract_blocked',
            entityType: 'proposal',
            entityId: p.id,
            newState: { reason: susepCheck.reason },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          });
          return {
            errorStatus: 403,
            error: susepCheck.reason || 'Contratação de seguro bloqueada sem corretor habilitado SUSEP.',
            code: 'SUSEP_QUALIFICATION_REQUIRED',
          } as const;
        }
      }

      // Ler confirmação verificável opcional do parceiro quando enviada no aceite por parceiro/admin
      let partnerConfirmationCode: string | null = null;
      try {
        const cloned = request.clone();
        const bodyJson = (await cloned.json().catch(() => ({}))) as Record<string, unknown>;
        if (typeof bodyJson?.partnerConfirmationCode === 'string' && bodyJson.partnerConfirmationCode.trim().length >= 3) {
          partnerConfirmationCode = bodyJson.partnerConfirmationCode.trim();
        }
      } catch {
        // body vazio é normal para cliente aceitando proposta
      }

      const isPartnerConfirmedNow = Boolean(
        partnerConfirmationCode && (isPartnerRole(session.role) || isStaffRole(session.role))
      );

      // Atualizar proposta, cotação e lead (Seção 3.6: venda só conclui após confirmação verificável do parceiro)
      await client.query(
        `UPDATE public.proposals
         SET status = 'accepted',
             accepted_at = NOW(),
             analysis_status = $2
         WHERE id = $1`,
        [p.id, isPartnerConfirmedNow ? 'emitida' : 'enviada_fornecedor']
      );
      await client.query(`UPDATE public.quote_requests SET status = $2 WHERE id = $1`, [
        p.quote_request_id,
        isPartnerConfirmedNow ? 'contracted' : 'selected',
      ]);
      await client.query(`UPDATE public.leads SET stage = $2 WHERE id = $1`, [
        p.lead_id,
        isPartnerConfirmedNow ? 'venda_efetivada' : 'aguardando_contratacao',
      ]);

      const contractNumber = `CTR-${p.segment.slice(0, 3).toUpperCase()}-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
      const endsAtExpr = p.segment === 'seguros' ? `CURRENT_DATE + 365` : `CURRENT_DATE + 1800`;

      const ctrRes = await client.query<{ id: string }>(
        `INSERT INTO public.contracts
         (organization_id, proposal_id, customer_id, partner_id, product_id, seller_id, responsible_broker_profile_id, contract_number, segment, total_value_cents, status, partner_confirmation_status, partner_confirmed_at, partner_confirmed_by, partner_confirmation_code, emission_status, starts_at, ends_at, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,CURRENT_DATE,${endsAtExpr},$17)
         RETURNING id`,
        [
          p.organization_id,
          p.id,
          p.customer_id,
          p.partner_id,
          p.product_id,
          p.assigned_seller_id,
          p.responsible_broker_profile_id,
          contractNumber,
          p.segment,
          Number(p.total_price_cents),
          isPartnerConfirmedNow ? 'active' : 'pending_docs',
          isPartnerConfirmedNow ? 'confirmed_by_partner' : 'awaiting_partner_confirmation',
          isPartnerConfirmedNow ? new Date() : null,
          isPartnerConfirmedNow ? session.userId : null,
          partnerConfirmationCode,
          isPartnerConfirmedNow ? 'issued' : 'in_underwriting',
          p.is_demo,
        ]
      );
      const contractId = ctrRes.rows[0].id;

      // Criar registro de apólice + lembretes automáticos de renovação (60 e 30 dias antes) OU consórcio
      if (p.segment === 'seguros' && p.insurer_id) {
        const policyNumber = `AP-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
        const assetDesc =
          (p.form_data && typeof p.form_data.marca_modelo === 'string' ? p.form_data.marca_modelo : null) ||
          p.title;
        const polRes = await client.query<{ id: string }>(
          `INSERT INTO public.policy_records
           (contract_id, insurer_id, policy_number, susep_process_number, insured_asset_description, coverage_summary, deductible_cents, premium_cents, starts_at, ends_at, renewal_status, is_demo)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CURRENT_DATE,CURRENT_DATE + 365,'active',$9)
           RETURNING id`,
          [
            contractId,
            p.insurer_id,
            policyNumber,
            p.susep_process_number,
            assetDesc,
            JSON.stringify(p.coverages ?? []),
            Number(p.deductible_cents ?? 0),
            Number(p.total_price_cents),
            p.is_demo,
          ]
        );
        const policyId = polRes.rows[0].id;

        // Lembretes automáticos de renovação (60 e 30 dias antes do vencimento)
        for (const daysBefore of [60, 30]) {
          await client.query(
            `INSERT INTO public.renewal_reminders
             (contract_id, policy_record_id, customer_id, seller_id, policy_end_date, remind_at, days_before_expiry, status, is_demo)
             VALUES ($1,$2,$3,$4,CURRENT_DATE + 365, CURRENT_DATE + (365 - $5), $5, 'scheduled', $6)`,
            [contractId, policyId, p.customer_id, p.assigned_seller_id, daysBefore, p.is_demo]
          );
        }
      } else if (p.segment === 'consorcios' && p.consortium_administrator_id) {
        const cb = p.consortium_breakdown || {};
        await client.query(
          `INSERT INTO public.consortium_records
           (contract_id, consortium_administrator_id, credit_value_cents, term_months, monthly_installment_cents, admin_fee_pct, reserve_fund_pct, insurance_pct, adjustment_index, group_code, quota_number, contemplation_status, is_demo)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'participating',$12)`,
          [
            contractId,
            p.consortium_administrator_id,
            Number(p.total_price_cents),
            Number(cb.term_months ?? 120),
            Math.max(100, Number(p.monthly_installment_cents)),
            Number(cb.admin_fee_pct ?? 16),
            Number(cb.reserve_fund_pct ?? 2),
            Number(cb.insurance_pct ?? 0.03),
            String(cb.adjustment_index ?? 'INCC'),
            String(cb.group_code ?? 'EM-ALOCACAO'),
            String(cb.quota_number ?? 'PENDENTE'),
            p.is_demo,
          ]
        );
      }

      // Buscar regra comercial específica do parceiro × produto (nunca presumir taxa igual!)
      const ruleRes = await client.query<{
        id: string;
        rule_type: 'percentage' | 'fixed';
        commission_pct: string | null;
        fixed_amount_cents: string | null;
        installments_count: number;
        default_seller_repasse_pct: string;
      }>(
        `SELECT id, rule_type, commission_pct, fixed_amount_cents, installments_count, default_seller_repasse_pct
         FROM public.partner_commission_rules
         WHERE partner_id = $1 AND active = TRUE
           AND (product_id = $2 OR product_id IS NULL)
         ORDER BY (product_id IS NOT NULL) DESC, created_at DESC
         LIMIT 1`,
        [p.partner_id, p.product_id]
      );

      const rule = ruleRes.rows[0];
      const saleCents = Number(p.total_price_cents);
      const ruleType = rule?.rule_type ?? 'percentage';
      const ratePct = rule?.commission_pct ? Number(rule.commission_pct) : p.segment === 'consorcios' ? 3.0 : 15.0;
      const contractedCents =
        ruleType === 'fixed' && rule?.fixed_amount_cents
          ? Number(rule.fixed_amount_cents)
          : Math.round(saleCents * (ratePct / 100));
      const repassePct = rule ? Number(rule.default_seller_repasse_pct) : 30.0;
      const repasseCents = p.assigned_seller_id ? Math.round(contractedCents * (repassePct / 100)) : 0;
      const installmentsCount = rule?.installments_count ?? 1;

      // IMPORTANTE (Seção 10): comissão nasce como 'prevista' (received_amount_cents = 0) — NUNCA como caixa recebido!
      const commRes = await client.query<{ id: string }>(
        `INSERT INTO public.commissions
         (organization_id, contract_id, partner_id, product_id, seller_id, responsible_broker_profile_id, commission_rule_id, sale_value_cents, rule_type, commission_rate_pct, contracted_amount_cents, expected_amount_cents, approved_amount_cents, received_amount_cents, clawback_amount_cents, seller_repasse_pct, seller_repasse_cents, net_amount_cents, status, expected_payment_date, notes, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,0,0,0,$12,$13,$14,'prevista',CURRENT_DATE + 30,'Gerada automaticamente na contratação; aguardando aprovação e liquidação pelo parceiro.',$15)
         RETURNING id`,
        [
          p.organization_id,
          contractId,
          p.partner_id,
          p.product_id,
          p.assigned_seller_id,
          p.responsible_broker_profile_id,
          rule?.id ?? null,
          saleCents,
          ruleType,
          ruleType === 'percentage' ? ratePct : null,
          contractedCents,
          repassePct,
          repasseCents,
          contractedCents - repasseCents,
          p.is_demo,
        ]
      );
      const commissionId = commRes.rows[0].id;

      // Gerar cronograma de parcelas da comissão
      const baseInstallment = Math.floor(contractedCents / installmentsCount);
      const remainder = contractedCents - baseInstallment * installmentsCount;
      for (let i = 1; i <= installmentsCount; i++) {
        const instAmount = i === 1 ? baseInstallment + remainder : baseInstallment;
        await client.query(
          `INSERT INTO public.commission_installments
           (commission_id, installment_number, total_installments, amount_cents, expected_date, status, is_demo)
           VALUES ($1,$2,$3,$4,CURRENT_DATE + ($2 * 30),'prevista',$5)`,
          [commissionId, i, installmentsCount, instAmount, p.is_demo]
        );
      }

      if (p.customer_profile_id) {
        await sendConsentAwareNotification(client, {
          recipientProfileId: p.customer_profile_id,
          eventType: 'contract_confirmed',
          title: `Contratação registrada: ${contractNumber}`,
          body: `Sua proposta "${p.title}" foi confirmada e já consta no Meu Painel de Proteção.`,
          linkUrl: '/cliente',
          requestedChannels: ['in_app', 'email', 'whatsapp'],
          isDemo: p.is_demo,
        });
      }

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: p.organization_id,
        partnerId: p.partner_id,
        action: 'contract.created_from_proposal',
        entityType: 'contract',
        entityId: contractId,
        newState: {
          contractNumber,
          proposalId: p.id,
          commissionId,
          commissionStatus: 'prevista',
          contractedAmountCents: contractedCents,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return {
        contractId,
        contractNumber,
        contractStatus: isPartnerConfirmedNow ? 'active' : 'pending_docs',
        partnerConfirmationStatus: isPartnerConfirmedNow ? 'confirmed_by_partner' : 'awaiting_partner_confirmation',
        commissionId,
        commissionStatus: 'prevista',
      };
    });

    if ('error' in result) {
      metric('contracts.closed', 1, { outcome: 'rejected' });
      return NextResponse.json(
        { error: result.error, code: 'code' in result ? result.code : undefined },
        { status: result.errorStatus }
      );
    }

    metric('contracts.closed', 1, { outcome: 'success' });
    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (err) {
    metric('contracts.closed', 1, { outcome: 'error' });
    console.error('[api/proposals/[id]/accept]', err);
    return NextResponse.json({ error: 'Erro ao registrar contratação.' }, { status: 500 });
  }
}
