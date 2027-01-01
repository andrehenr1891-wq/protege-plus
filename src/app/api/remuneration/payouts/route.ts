import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext, withSystemContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, hasPermission, isPartnerRole, toRlsContext } from '@/lib/auth';
import { encryptCredentials } from '@/lib/crypto';
import { recordFinancialAuditLog } from '@/lib/revenue/audit';

const saveAccountSchema = z.object({
  action: z.literal('save_account'),
  participantId: z.string().uuid().optional().nullable(),
  partnerId: z.string().uuid().optional().nullable(),
  sellerId: z.string().uuid().optional().nullable(),
  holderName: z.string().min(3).max(160),
  holderCpfCnpj: z.string().min(11).max(24),
  accountType: z.enum(['pix', 'corrente', 'poupanca', 'pagamento']).default('pix'),
  pixKeyType: z.enum(['cpf', 'cnpj', 'email', 'telefone', 'aleatoria']).optional().nullable(),
  pixKey: z.string().max(160).optional().nullable(),
  bankCode: z.string().max(12).optional().nullable(),
  bankName: z.string().max(100).optional().nullable(),
  branch: z.string().max(20).optional().nullable(),
  accountNumber: z.string().max(30).optional().nullable(),
});

const verifyTitularitySchema = z.object({
  action: z.literal('verify_titularity'),
  accountId: z.string().uuid(),
  status: z.enum(['verified', 'rejected']),
  notes: z.string().min(3).max(500),
});

const requestPayoutSchema = z.object({
  action: z.literal('request_payout'),
  financialAccountId: z.string().uuid(),
  amountReais: z.coerce.number().positive(),
  paymentMethod: z.enum(['pix', 'ted', 'boleto', 'gateway_transfer']).default('pix'),
  calculationIds: z.array(z.string().uuid()).default([]),
  scheduledFor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});

const postSchema = z.discriminatedUnion('action', [saveAccountSchema, verifyTitularitySchema, requestPayoutSchema]);

const patchPayoutSchema = z.object({
  payoutRequestId: z.string().uuid(),
  action: z.enum(['approve', 'schedule', 'reject', 'mark_failed', 'reconcile_payment', 'reverse']),
  scheduledFor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  bankReference: z.string().max(160).optional().nullable(),
  statementDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  reconciledAmountReais: z.coerce.number().positive().optional(),
  providerName: z.string().max(80).optional(),
  reason: z.string().min(3, 'Informe a justificativa ou referência operacional').max(500),
});

function maskTail(val: string | null | undefined, visible = 4): string | null {
  if (!val) return null;
  const clean = val.trim();
  if (clean.length <= visible) return '****';
  return `${'*'.repeat(Math.min(8, clean.length - visible))}${clean.slice(-visible)}`;
}

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'payouts.read')) {
    return NextResponse.json({ error: 'Sem permissão para acessar dados de repasses.' }, { status: 403 });
  }

  const scopedPartnerId = isPartnerRole(session.role) ? session.partnerId : null;
  const scopedSellerId = ['broker_susep', 'seller'].includes(session.role) ? session.sellerId : null;

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const accounts = await client.query(
        `SELECT id, participant_id, partner_id, seller_id, owner_profile_id, holder_name, holder_cpf_cnpj,
                account_type, pix_key_type, pix_key_masked, bank_code, bank_name, branch_masked, account_number_masked,
                titularity_status, titularity_notes, verified_at, is_default, active, created_at
         FROM public.financial_accounts
         WHERE organization_id = $1
           AND ($2::uuid IS NULL OR partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR seller_id = $3::uuid OR owner_profile_id = $4::uuid)
         ORDER BY created_at DESC`,
        [session.organizationId, scopedPartnerId, scopedSellerId, session.userId]
      );

      const requests = await client.query(
        `SELECT pr.*, fa.holder_name, fa.account_type, fa.pix_key_masked, fa.bank_name, fa.titularity_status,
                pt.name AS partner_name, s.display_name AS seller_name
         FROM public.payout_requests pr
         JOIN public.financial_accounts fa ON fa.id = pr.financial_account_id
         LEFT JOIN public.partners pt ON pt.id = pr.partner_id
         LEFT JOIN public.sellers s ON s.id = pr.seller_id
         WHERE pr.organization_id = $1
           AND ($2::uuid IS NULL OR pr.partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR pr.seller_id = $3::uuid OR pr.requester_profile_id = $4::uuid)
         ORDER BY pr.created_at DESC LIMIT 80`,
        [session.organizationId, scopedPartnerId, scopedSellerId, session.userId]
      );

      const transactions = await client.query(
        `SELECT pt.*, pr.request_code
         FROM public.payout_transactions pt
         JOIN public.payout_requests pr ON pr.id = pt.payout_request_id
         WHERE pt.organization_id = $1
           AND ($2::uuid IS NULL OR pt.partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR pt.seller_id = $3::uuid)
         ORDER BY pt.created_at DESC LIMIT 80`,
        [session.organizationId, scopedPartnerId, scopedSellerId]
      );

      const reconciliations = await client.query(
        `SELECT rec.*, pr.request_code, p.full_name AS reconciled_by_name
         FROM public.payout_reconciliations rec
         JOIN public.payout_requests pr ON pr.id = rec.payout_request_id
         LEFT JOIN public.profiles p ON p.id = rec.reconciled_by_profile_id
         WHERE rec.organization_id = $1
           AND ($2::uuid IS NULL OR rec.partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR rec.seller_id = $3::uuid)
         ORDER BY rec.reconciled_at DESC LIMIT 80`,
        [session.organizationId, scopedPartnerId, scopedSellerId]
      );

      return {
        accounts: accounts.rows,
        requests: requests.rows,
        transactions: transactions.rows,
        reconciliations: reconciliations.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/remuneration/payouts GET]', err);
    return NextResponse.json({ error: 'Erro ao consultar módulo de repasses e conciliação.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'payouts.read')) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  try {
    const parsed = postSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    if (d.action === 'verify_titularity' && !hasPermission(session, 'payouts.manage')) {
      return NextResponse.json({ error: 'Apenas Administração/Financeiro pode validar titularidade bancária.' }, { status: 403 });
    }

    const outcome = await withRlsContext(toRlsContext(session), async (client) => {
      if (d.action === 'save_account') {
        const effectivePartnerId = isPartnerRole(session.role) ? session.partnerId : d.partnerId ?? null;
        const effectiveSellerId = ['broker_susep', 'seller'].includes(session.role) ? session.sellerId : d.sellerId ?? null;
        const encryptedPayload = encryptCredentials({
          pixKey: d.pixKey ?? null,
          bankCode: d.bankCode ?? null,
          branch: d.branch ?? null,
          accountNumber: d.accountNumber ?? null,
        });
        const ins = await client.query<{ id: string }>(
          `INSERT INTO public.financial_accounts
           (organization_id, participant_id, partner_id, seller_id, owner_profile_id,
            holder_name, holder_cpf_cnpj, account_type, pix_key_type, pix_key_masked,
            bank_code, bank_name, branch_masked, account_number_masked, encrypted_account_payload, titularity_status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'pending')
           RETURNING id`,
          [
            session.organizationId,
            d.participantId ?? null,
            effectivePartnerId,
            effectiveSellerId,
            session.userId,
            d.holderName,
            d.holderCpfCnpj,
            d.accountType,
            d.pixKeyType ?? null,
            maskTail(d.pixKey, 4),
            d.bankCode ?? null,
            d.bankName ?? null,
            maskTail(d.branch, 2),
            maskTail(d.accountNumber, 4),
            encryptedPayload,
          ]
        );
        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'financial_account.created',
          entityType: 'financial_account',
          entityId: ins.rows[0].id,
          newState: { holderName: d.holderName, accountType: d.accountType, titularityStatus: 'pending' },
          reason: 'Cadastro de conta bancária/PIX criptografada (AES-256-GCM) aguardando validação de titularidade',
          ipAddress: meta.ipAddress,
        });
        return { id: ins.rows[0].id, titularityStatus: 'pending', httpStatus: 201 };
      }

      if (d.action === 'verify_titularity') {
        const prev = (
          await client.query(`SELECT titularity_status FROM public.financial_accounts WHERE id = $1 AND organization_id = $2`, [
            d.accountId,
            session.organizationId,
          ])
        ).rows[0];
        if (!prev) return { error: 'Conta financeira não encontrada.', httpStatus: 404 };

        await client.query(
          `UPDATE public.financial_accounts
           SET titularity_status = $2, titularity_notes = $3, verified_by_profile_id = $4, verified_at = NOW()
           WHERE id = $1`,
          [d.accountId, d.status, d.notes, session.userId]
        );
        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: `financial_account.titularity_${d.status}`,
          entityType: 'financial_account',
          entityId: d.accountId,
          previousState: prev,
          newState: { titularityStatus: d.status, notes: d.notes },
          reason: d.notes,
          approvalProfileId: session.userId,
          ipAddress: meta.ipAddress,
        });
        return { id: d.accountId, titularityStatus: d.status, httpStatus: 200 };
      }

      // request_payout
      const acc = (
        await client.query(
          `SELECT * FROM public.financial_accounts WHERE id = $1 AND organization_id = $2 AND active = TRUE LIMIT 1`,
          [d.financialAccountId, session.organizationId]
        )
      ).rows[0];
      if (!acc) return { error: 'Conta de recebimento não encontrada ou fora do seu escopo.', httpStatus: 404 };

      const cfg = await withSystemContext(async (sys) => {
        const res = await sys.query<{
          require_titularity_validation: boolean;
          min_payout_cents: string;
          max_single_payout_cents: string;
        }>(
          `SELECT require_titularity_validation, min_payout_cents, max_single_payout_cents
           FROM public.monetization_settings WHERE organization_id = $1 LIMIT 1`,
          [session.organizationId]
        );
        return (
          res.rows[0] ?? {
            require_titularity_validation: true,
            min_payout_cents: '5000',
            max_single_payout_cents: '5000000',
          }
        );
      });

      const amountCents = Math.round(d.amountReais * 100);
      if (cfg.require_titularity_validation && acc.titularity_status !== 'verified') {
        return {
          error: 'A titularidade bancária precisa estar validada pela administração antes de solicitar repasse.',
          httpStatus: 400,
        };
      }
      if (amountCents < Number(cfg.min_payout_cents)) {
        return {
          error: `Valor abaixo do mínimo configurado para repasse (mínimo: R$ ${(Number(cfg.min_payout_cents) / 100).toFixed(2)}).`,
          httpStatus: 400,
        };
      }
      if (amountCents > Number(cfg.max_single_payout_cents)) {
        return { error: 'Valor excede o limite operacional por transferência.', httpStatus: 400 };
      }

      const requestCode = `REP-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const ins = await client.query<{ id: string }>(
        `INSERT INTO public.payout_requests
         (organization_id, request_code, participant_id, partner_id, seller_id, requester_profile_id,
          financial_account_id, calculation_ids, requested_amount_cents, payment_method, scheduled_for, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::uuid[],$9,$10,$11::date,'requested')
         RETURNING id`,
        [
          session.organizationId,
          requestCode,
          acc.participant_id ?? null,
          acc.partner_id ?? null,
          acc.seller_id ?? null,
          session.userId,
          acc.id,
          d.calculationIds,
          amountCents,
          d.paymentMethod,
          d.scheduledFor ?? null,
        ]
      );

      await recordFinancialAuditLog(client, {
        organizationId: session.organizationId,
        actorProfileId: session.userId,
        actorRole: session.role,
        action: 'payout_request.created',
        entityType: 'payout_request',
        entityId: ins.rows[0].id,
        newState: { requestCode, amountCents, paymentMethod: d.paymentMethod, status: 'requested' },
        reason: 'Solicitação formal de repasse financeiro (aguardando aprovação e conciliação verificável)',
        affectedParticipantId: acc.participant_id ?? null,
        ipAddress: meta.ipAddress,
      });

      return { id: ins.rows[0].id, requestCode, status: 'requested', httpStatus: 201 };
    });

    if ('error' in outcome && outcome.error) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.httpStatus });
    }
    return NextResponse.json({ ok: true, ...outcome }, { status: outcome.httpStatus });
  } catch (err) {
    console.error('[api/remuneration/payouts POST]', err);
    return NextResponse.json({ error: 'Erro ao processar conta ou solicitação de repasse.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'payouts.manage')) {
    return NextResponse.json({ error: 'Apenas Administração/Financeiro pode aprovar ou conciliar repasses.' }, { status: 403 });
  }

  try {
    const parsed = patchPayoutSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const outcome = await withRlsContext(toRlsContext(session), async (client) => {
      const pr = (
        await client.query(`SELECT * FROM public.payout_requests WHERE id = $1 AND organization_id = $2 LIMIT 1`, [
          d.payoutRequestId,
          session.organizationId,
        ])
      ).rows[0];
      if (!pr) return { error: 'Solicitação de repasse não encontrada.', httpStatus: 404 };

      if (d.action === 'approve') {
        await client.query(
          `UPDATE public.payout_requests SET status = 'approved', approved_by_profile_id = $2, approved_at = NOW() WHERE id = $1`,
          [pr.id, session.userId]
        );
      } else if (d.action === 'schedule') {
        await client.query(
          `UPDATE public.payout_requests SET status = 'scheduled', scheduled_for = COALESCE($2::date, CURRENT_DATE + 3) WHERE id = $1`,
          [pr.id, d.scheduledFor ?? null]
        );
      } else if (d.action === 'reject' || d.action === 'mark_failed') {
        const st = d.action === 'reject' ? 'rejected' : 'failed';
        await client.query(
          `UPDATE public.payout_requests SET status = $2, rejection_or_failure_reason = $3 WHERE id = $1`,
          [pr.id, st, d.reason]
        );
        if (d.action === 'mark_failed') {
          await client.query(
            `INSERT INTO public.payout_transactions
             (organization_id, payout_request_id, partner_id, seller_id, idempotency_key, provider_name, amount_cents, status, receipt_notes, executed_by_profile_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'failed',$8,$9) ON CONFLICT (idempotency_key) DO NOTHING`,
            [
              session.organizationId,
              pr.id,
              pr.partner_id,
              pr.seller_id,
              `payout:${pr.id}:failed:${Date.now()}`,
              d.providerName || 'manual_bank_reconciliation',
              pr.requested_amount_cents,
              d.reason,
              session.userId,
            ]
          );
        }
      } else if (d.action === 'reconcile_payment') {
        // Seção 9: SOMENTE marcar como pago após confirmação verificável do provedor ou conciliação bancária!
        if (!d.bankReference || d.bankReference.trim().length < 4) {
          return {
            error: 'Informe o código/comprovante bancário ou ID verificável do provedor para conciliar e marcar como pago.',
            httpStatus: 400,
          };
        }
        const expected = Number(pr.requested_amount_cents);
        const reconciled =
          d.reconciledAmountReais !== undefined ? Math.round(d.reconciledAmountReais * 100) : expected;
        const divergence = reconciled - expected;
        const recStatus = divergence === 0 ? 'reconciled' : 'divergent';

        const txIns = await client.query<{ id: string }>(
          `INSERT INTO public.payout_transactions
           (organization_id, payout_request_id, partner_id, seller_id, idempotency_key, provider_name, external_transfer_id, amount_cents, status, receipt_notes, executed_by_profile_id, confirmed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'confirmed',$9,$10,NOW())
           ON CONFLICT (idempotency_key) DO UPDATE SET status = 'confirmed'
           RETURNING id`,
          [
            session.organizationId,
            pr.id,
            pr.partner_id,
            pr.seller_id,
            `payout:${pr.id}:reconciled:${d.bankReference.trim()}`,
            d.providerName || 'manual_bank_reconciliation',
            d.bankReference.trim(),
            reconciled,
            d.reason,
            session.userId,
          ]
        );

        await client.query(
          `INSERT INTO public.payout_reconciliations
           (organization_id, payout_request_id, payout_transaction_id, partner_id, seller_id,
            bank_reference, statement_date, expected_amount_cents, reconciled_amount_cents, divergence_cents, status, notes, reconciled_by_profile_id)
           VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::date, CURRENT_DATE),$8,$9,$10,$11,$12,$13)`,
          [
            session.organizationId,
            pr.id,
            txIns.rows[0].id,
            pr.partner_id,
            pr.seller_id,
            d.bankReference.trim(),
            d.statementDate ?? null,
            expected,
            reconciled,
            divergence,
            recStatus,
            d.reason,
            session.userId,
          ]
        );

        await client.query(
          `UPDATE public.payout_requests
           SET status = 'paid', receipt_reference = $2, paid_at = NOW()
           WHERE id = $1`,
          [pr.id, d.bankReference.trim()]
        );

        // Atualizar cálculos vinculados como 'paga'
        if (Array.isArray(pr.calculation_ids) && pr.calculation_ids.length > 0) {
          await client.query(
            `UPDATE public.remuneration_calculations
             SET status = 'paga', paid_amount_cents = GREATEST(paid_amount_cents, participant_amount_cents), paid_at = NOW()
             WHERE id = ANY($1::uuid[]) AND organization_id = $2`,
            [pr.calculation_ids, session.organizationId]
          );
        }
      } else if (d.action === 'reverse') {
        await client.query(
          `UPDATE public.payout_requests SET status = 'reversed', rejection_or_failure_reason = $2 WHERE id = $1`,
          [pr.id, d.reason]
        );
        await client.query(
          `INSERT INTO public.payout_transactions
           (organization_id, payout_request_id, partner_id, seller_id, idempotency_key, provider_name, amount_cents, status, receipt_notes, executed_by_profile_id)
           VALUES ($1,$2,$3,$4,$5,'reversal',$6,'reversed',$7,$8) ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            session.organizationId,
            pr.id,
            pr.partner_id,
            pr.seller_id,
            `payout:${pr.id}:reversal:${Date.now()}`,
            pr.requested_amount_cents,
            d.reason,
            session.userId,
          ]
        );
      }

      const updated = (await client.query(`SELECT status, receipt_reference FROM public.payout_requests WHERE id = $1`, [pr.id])).rows[0];
      await recordFinancialAuditLog(client, {
        organizationId: session.organizationId,
        actorProfileId: session.userId,
        actorRole: session.role,
        action: `payout_request.${d.action}`,
        entityType: 'payout_request',
        entityId: pr.id,
        previousState: { status: pr.status },
        newState: { status: updated.status, bankReference: d.bankReference ?? null },
        reason: d.reason,
        affectedParticipantId: pr.participant_id ?? null,
        approvalProfileId: session.userId,
        ipAddress: meta.ipAddress,
      });

      return { id: pr.id, status: updated.status, receiptReference: updated.receipt_reference, httpStatus: 200 };
    });

    if ('error' in outcome && outcome.error) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.httpStatus });
    }
    return NextResponse.json({ ok: true, ...outcome }, { status: outcome.httpStatus });
  } catch (err) {
    console.error('[api/remuneration/payouts PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar repasse ou conciliação.' }, { status: 500 });
  }
}
