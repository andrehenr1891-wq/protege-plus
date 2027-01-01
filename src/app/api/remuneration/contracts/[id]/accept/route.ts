import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext, withSystemContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, isPartnerRole, toRlsContext } from '@/lib/auth';
import { verifyPassword } from '@/lib/crypto';
import { formatDateTimeBR } from '@/lib/format';
import { generateContractDocumentPdf } from '@/lib/pdf-export';
import { recordFinancialAuditLog } from '@/lib/revenue/audit';

const acceptSchema = z.object({
  decision: z.enum(['accepted', 'rejected']),
  readConfirmed: z.boolean().default(false),
  agreementDeclared: z.boolean().default(false),
  password: z.string().min(6, 'Informe sua senha atual para confirmar sua identidade eletronicamente'),
  rejectionReason: z.string().max(1000).optional().nullable(),
});

/**
 * Etapas 4, 5 e 6 (Seção 5):
 * Leitura obrigatória + concordância explícita (nunca pré-marcada) + reautenticação de identidade
 * + registro imutável em contract_acceptances + PDF com evidência + ativação comercial.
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

  const { id: partnerContractId } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(partnerContractId)) {
    return NextResponse.json({ error: 'Identificador de contrato inválido.' }, { status: 400 });
  }

  try {
    const parsed = acceptSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    if (d.decision === 'accepted' && (!d.readConfirmed || !d.agreementDeclared)) {
      return NextResponse.json(
        { error: 'É obrigatório confirmar a leitura integral e marcar expressamente a declaração de concordância.' },
        { status: 400 }
      );
    }
    if (d.decision === 'rejected' && (!d.rejectionReason || d.rejectionReason.trim().length < 5)) {
      return NextResponse.json(
        { error: 'Informe o motivo da recusa contratual (mínimo 5 caracteres).' },
        { status: 400 }
      );
    }

    // Reautenticação forte do titular (evidência probatória de identidade)
    const passwordValid = await withSystemContext(async (client) => {
      const u = await client.query<{ password_hash: string }>(
        `SELECT password_hash FROM public.auth_users WHERE id = $1 LIMIT 1`,
        [session.userId]
      );
      if (u.rows.length === 0) return false;
      return verifyPassword(d.password, u.rows[0].password_hash);
    });
    if (!passwordValid) {
      return NextResponse.json(
        { error: 'Senha incorreta. A reconfirmação de identidade é obrigatória para assinar ou recusar o contrato.' },
        { status: 401 }
      );
    }

    // Verificar escopo via RLS antes de operar
    const visible = await withRlsContext(toRlsContext(session), async (client) => {
      const res = await client.query<{
        id: string;
        partner_id: string | null;
        seller_id: string | null;
        profile_id: string | null;
      }>(
        `SELECT id, partner_id, seller_id, profile_id FROM public.partner_contracts WHERE id = $1 LIMIT 1`,
        [partnerContractId]
      );
      if (res.rows.length === 0) return false;
      const row = res.rows[0];
      if (['super_admin', 'admin'].includes(session.role)) return true;
      if (isPartnerRole(session.role) && row.partner_id === session.partnerId) return true;
      if (['broker_susep', 'seller'].includes(session.role) && (row.seller_id === session.sellerId || row.profile_id === session.userId)) {
        return true;
      }
      return row.profile_id === session.userId;
    });

    if (!visible) {
      return NextResponse.json({ error: 'Contrato não encontrado ou fora do seu escopo de acesso.' }, { status: 404 });
    }

    const result = await withSystemContext(async (client) => {
      const cRes = await client.query<{
        id: string;
        organization_id: string;
        contract_code: string;
        participant_id: string;
        partner_id: string | null;
        seller_id: string | null;
        profile_id: string | null;
        contract_version_id: string;
        rendered_body: string;
        document_sha256: string;
        status: string;
        valid_until: string;
        version_number: number;
        template_title: string;
      }>(
        `SELECT pc.*, cv.version_number, cv.title AS template_title
         FROM public.partner_contracts pc
         JOIN public.contract_versions cv ON cv.id = pc.contract_version_id
         WHERE pc.id = $1 LIMIT 1`,
        [partnerContractId]
      );
      if (cRes.rows.length === 0) return { error: 'Contrato não encontrado.', errStatus: 404 } as const;
      const ctr = cRes.rows[0];

      if (ctr.status === 'revoked') {
        return { error: 'Contrato rescindido/revogado não pode ser aceito.', errStatus: 409 } as const;
      }
      if (d.decision === 'accepted' && (ctr.status === 'expired' || new Date(ctr.valid_until) < new Date())) {
        await client.query(`UPDATE public.partner_contracts SET status = 'expired' WHERE id = $1`, [ctr.id]);
        return { error: 'Contrato expirado. Solicite emissão de nova vigência à administração.', errStatus: 409 } as const;
      }

      const decidedAtIso = new Date().toISOString();
      const authEvidenceHash = crypto
        .createHash('sha256')
        .update(`${session.userId}|${ctr.id}|${ctr.document_sha256}|${d.decision}|${decidedAtIso}|${meta.ipAddress || 'unknown'}`)
        .digest('hex');

      const accIns = await client.query<{ id: string }>(
        `INSERT INTO public.contract_acceptances
         (organization_id, partner_contract_id, contract_version_id, participant_id, partner_id, seller_id,
          accepted_by_profile_id, decision, read_confirmed, agreement_declared, document_sha256,
          auth_method, auth_evidence_hash, signature_method, rejection_reason, ip_address, user_agent, decided_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'session_password_reauth',$12,'electronic_clickwrap_reauth',$13,$14,$15,$16)
         RETURNING id`,
        [
          ctr.organization_id,
          ctr.id,
          ctr.contract_version_id,
          ctr.participant_id,
          ctr.partner_id,
          ctr.seller_id,
          session.userId,
          d.decision,
          d.readConfirmed,
          d.agreementDeclared,
          ctr.document_sha256,
          authEvidenceHash,
          d.decision === 'rejected' ? d.rejectionReason ?? null : null,
          meta.ipAddress,
          meta.userAgent,
          decidedAtIso,
        ]
      );

      if (d.decision === 'accepted') {
        await client.query(
          `UPDATE public.partner_contracts SET status = 'active', accepted_at = NOW(), rejection_reason = NULL WHERE id = $1`,
          [ctr.id]
        );
        // Etapa 6: ativar participante comercial somente após aceite completo!
        await client.query(
          `UPDATE public.remuneration_participants
           SET onboarding_status = 'active', activated_at = COALESCE(activated_at, NOW())
           WHERE id = $1`,
          [ctr.participant_id]
        );

        // Gerar PDF assinado com bloco de evidência eletrônica para ambas as partes
        const signedPdf = generateContractDocumentPdf({
          title: ctr.template_title,
          contractCode: ctr.contract_code,
          versionNumber: ctr.version_number,
          documentSha256: ctr.document_sha256,
          generatedAt: formatDateTimeBR(new Date()),
          paragraphs: ctr.rendered_body.split('\n\n'),
          acceptanceSummary: [
            `Decisao: ACEITO ELETRONICAMENTE`,
            `Signatario: ${session.fullName} (${session.email})`,
            `Data/Hora UTC: ${decidedAtIso}`,
            `Metodo de Autenticacao: Reconfirmacao de senha + sessao autenticada (session_password_reauth)`,
            `Hash de Evidencia: ${authEvidenceHash}`,
            `IP Registrado: ${meta.ipAddress || 'nao informado'}`,
          ].join('\n'),
        });

        await client.query(
          `INSERT INTO public.contract_documents
           (organization_id, partner_contract_id, contract_version_id, partner_id, seller_id, profile_id,
            file_name, mime_type, file_size_bytes, document_sha256, pdf_content)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'application/pdf',$8,$9,$10)`,
          [
            ctr.organization_id,
            ctr.id,
            ctr.contract_version_id,
            ctr.partner_id,
            ctr.seller_id,
            ctr.profile_id,
            `${ctr.contract_code}-v${ctr.version_number}-ACEITO.pdf`,
            signedPdf.length,
            ctr.document_sha256,
            signedPdf,
          ]
        );
      } else {
        await client.query(
          `UPDATE public.partner_contracts SET status = 'rejected', rejected_at = NOW(), rejection_reason = $2 WHERE id = $1`,
          [ctr.id, d.rejectionReason ?? 'Recusado pelo participante']
        );
      }

      await recordFinancialAuditLog(client, {
        organizationId: ctr.organization_id,
        actorProfileId: session.userId,
        actorRole: session.role,
        action: d.decision === 'accepted' ? 'partner_contract.accepted' : 'partner_contract.rejected',
        entityType: 'contract_acceptance',
        entityId: accIns.rows[0].id,
        previousState: { contractStatus: ctr.status },
        newState: {
          contractStatus: d.decision === 'accepted' ? 'active' : 'rejected',
          decision: d.decision,
          versionNumber: ctr.version_number,
          documentSha256: ctr.document_sha256,
          authEvidenceHash,
        },
        reason:
          d.decision === 'accepted'
            ? 'Etapa 5/6 — Aceite eletrônico autenticado e ativação comercial'
            : `Contrato recusado pelo participante: ${d.rejectionReason}`,
        relatedContractId: ctr.id,
        affectedParticipantId: ctr.participant_id,
        ipAddress: meta.ipAddress,
      });

      return {
        ok: true,
        acceptanceId: accIns.rows[0].id,
        decision: d.decision,
        contractStatus: d.decision === 'accepted' ? 'active' : 'rejected',
        documentSha256: ctr.document_sha256,
        authEvidenceHash,
      };
    });

    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.errStatus });
    }
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    console.error('[api/remuneration/contracts/[id]/accept POST]', err);
    return NextResponse.json({ error: 'Erro ao registrar decisão contratual.' }, { status: 500 });
  }
}
