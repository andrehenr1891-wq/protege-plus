import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext, withSystemContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  hasPermission,
  isPartnerRole,
  recordAuditLog,
  toRlsContext,
} from '@/lib/auth';
import { sendConsentAwareNotification } from '@/lib/integrations/connector';

const confirmSchema = z.object({
  decision: z.enum(['confirm', 'reject']).default('confirm'),
  confirmationCode: z.string().min(3, 'Informe o código/protocolo oficial de confirmação do parceiro').max(100),
  policyNumber: z.string().max(80).optional().nullable(),
  groupCode: z.string().max(40).optional().nullable(),
  quotaNumber: z.string().max(40).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});

/**
 * Confirmação verificável de contratação/emissão pelo parceiro (Seção 3.6).
 * A contratação somente é considerada concluída/ativa após confirmação verificável
 * da seguradora, administradora ou corretor autorizado com protocolo oficial.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'contracts.confirm')) {
    return NextResponse.json({ error: 'Sem permissão para confirmar emissão de contrato.' }, { status: 403 });
  }

  const { id: contractId } = await context.params;
  const meta = extractRequestMeta(request);

  try {
    const parsed = confirmSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Informe o código de confirmação do parceiro.' },
        { status: 400 }
      );
    }
    const d = parsed.data;

    // Validar acesso sob RLS antes de operar
    const visible = await withRlsContext(toRlsContext(session), async (client) => {
      const { rows } = await client.query<{ id: string; partner_id: string }>(
        `SELECT id, partner_id FROM public.contracts WHERE id = $1 LIMIT 1`,
        [contractId]
      );
      if (rows.length === 0) return false;
      if (isPartnerRole(session.role) && rows[0].partner_id !== session.partnerId) return false;
      return true;
    });
    if (!visible) {
      return NextResponse.json({ error: 'Contrato não encontrado ou fora do seu escopo.' }, { status: 404 });
    }

    const outcome = await withSystemContext(async (client) => {
      const { rows } = await client.query<{
        id: string;
        organization_id: string;
        proposal_id: string | null;
        customer_id: string;
        partner_id: string;
        contract_number: string;
        segment: string;
        customer_profile_id: string | null;
        lead_id: string | null;
        is_demo: boolean;
      }>(
        `SELECT ct.id, ct.organization_id, ct.proposal_id, ct.customer_id, ct.partner_id, ct.contract_number, ct.segment, ct.is_demo,
                cu.profile_id AS customer_profile_id, qr.lead_id
         FROM public.contracts ct
         JOIN public.customers cu ON cu.id = ct.customer_id
         LEFT JOIN public.proposals p ON p.id = ct.proposal_id
         LEFT JOIN public.quote_requests qr ON qr.id = p.quote_request_id
         WHERE ct.id = $1 LIMIT 1`,
        [contractId]
      );
      if (rows.length === 0) return { error: 'Contrato não encontrado.', errorStatus: 404 } as const;
      const ctr = rows[0];

      if (d.decision === 'reject') {
        await client.query(
          `UPDATE public.contracts
           SET status = 'cancelled',
               partner_confirmation_status = 'rejected_by_partner',
               emission_status = 'cancelled',
               partner_confirmation_code = $2,
               cancellation_reason = COALESCE($3, 'Recusado na subscrição/análise do parceiro'),
               cancelled_at = NOW()
           WHERE id = $1`,
          [ctr.id, d.confirmationCode, d.notes ?? null]
        );
        if (ctr.proposal_id) {
          await client.query(
            `UPDATE public.proposals SET analysis_status = 'recusada_fornecedor', status = 'rejected' WHERE id = $1`,
            [ctr.proposal_id]
          );
        }
        await client.query(
          `UPDATE public.commissions SET status = 'estornada', expected_amount_cents = 0, approved_amount_cents = 0, net_amount_cents = 0, notes = $2 WHERE contract_id = $1`,
          [ctr.id, `Recusado pelo parceiro (${d.confirmationCode})`]
        );
        await recordAuditLog(client, {
          actorProfileId: session.userId,
          actorRole: session.role,
          organizationId: ctr.organization_id,
          partnerId: ctr.partner_id,
          action: 'contract.partner_rejected',
          entityType: 'contract',
          entityId: ctr.id,
          newState: { confirmationCode: d.confirmationCode, notes: d.notes ?? null },
          ipAddress: meta.ipAddress,
        });
        return { ok: true, status: 'cancelled', partnerConfirmationStatus: 'rejected_by_partner' };
      }

      await client.query(
        `UPDATE public.contracts
         SET status = 'active',
             partner_confirmation_status = 'confirmed_by_partner',
             partner_confirmed_at = NOW(),
             partner_confirmed_by = $2,
             partner_confirmation_code = $3,
             emission_status = 'issued'
         WHERE id = $1`,
        [ctr.id, session.userId, d.confirmationCode]
      );

      if (ctr.proposal_id) {
        await client.query(
          `UPDATE public.proposals SET analysis_status = 'emitida', status = 'accepted' WHERE id = $1`,
          [ctr.proposal_id]
        );
      }
      if (ctr.lead_id) {
        await client.query(`UPDATE public.leads SET stage = 'venda_efetivada' WHERE id = $1`, [ctr.lead_id]);
      }

      if (d.policyNumber && ctr.segment === 'seguros') {
        await client.query(
          `UPDATE public.policy_records SET policy_number = $2 WHERE contract_id = $1`,
          [ctr.id, d.policyNumber]
        );
      }
      if ((d.groupCode || d.quotaNumber) && ctr.segment === 'consorcios') {
        await client.query(
          `UPDATE public.consortium_records
           SET group_code = COALESCE($2, group_code), quota_number = COALESCE($3, quota_number)
           WHERE contract_id = $1`,
          [ctr.id, d.groupCode ?? null, d.quotaNumber ?? null]
        );
      }

      if (ctr.customer_profile_id) {
        await sendConsentAwareNotification(client, {
          recipientProfileId: ctr.customer_profile_id,
          organizationId: ctr.organization_id,
          eventType: 'contract_partner_confirmed',
          title: `Emissão confirmada pelo parceiro — ${ctr.contract_number}`,
          body: `Seu contrato ${ctr.contract_number} foi oficialmente confirmado pelo parceiro (protocolo ${d.confirmationCode}) e já está ativo no Meu Painel de Proteção.`,
          linkUrl: '/cliente',
          requestedChannels: ['in_app', 'email', 'whatsapp'],
          dedupKeyBase: `contract-confirmed:${ctr.id}`,
          isDemo: ctr.is_demo,
        });
      }

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: ctr.organization_id,
        partnerId: ctr.partner_id,
        action: 'contract.partner_confirmed',
        entityType: 'contract',
        entityId: ctr.id,
        newState: {
          confirmationCode: d.confirmationCode,
          policyNumber: d.policyNumber ?? null,
          groupCode: d.groupCode ?? null,
          quotaNumber: d.quotaNumber ?? null,
        },
        ipAddress: meta.ipAddress,
      });

      return { ok: true, status: 'active', partnerConfirmationStatus: 'confirmed_by_partner' };
    });

    if ('error' in outcome) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.errorStatus });
    }
    return NextResponse.json(outcome);
  } catch (err) {
    console.error('[api/contracts/[id]/confirm POST]', err);
    return NextResponse.json({ error: 'Erro ao confirmar contrato.' }, { status: 500 });
  }
}
