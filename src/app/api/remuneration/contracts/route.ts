import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, hasPermission, isPartnerRole, toRlsContext } from '@/lib/auth';
import { formatDateBR, formatDateTimeBR } from '@/lib/format';
import { generateContractDocumentPdf } from '@/lib/pdf-export';
import { recordFinancialAuditLog } from '@/lib/revenue/audit';
import {
  CALCULATION_BASE_LABELS,
  describeRuleTerms,
  MODEL_LABELS,
  renderContractText,
  type ContractClause,
} from '@/lib/revenue/contracts';

const clauseSchema = z.object({
  number: z.string().min(1).max(16),
  title: z.string().min(2).max(160),
  body: z.string().min(5).max(4000),
});

const createTemplateSchema = z.object({
  action: z.literal('create_template'),
  code: z.string().min(3).max(80).regex(/^[a-z0-9-]+$/),
  title: z.string().min(5).max(200),
  participantCategory: z.enum([
    'seguradora',
    'administradora_consorcio',
    'corretora',
    'corretor',
    'fornecedor',
    'parceiro_comercial',
    'representante',
    'correspondente',
    'geral',
  ]),
  partnerId: z.string().uuid().optional().nullable(),
  defaultRuleId: z.string().uuid().optional().nullable(),
  validityMonths: z.coerce.number().int().min(1).max(120).default(12),
  clauses: z.array(clauseSchema).min(3),
  remunerationTermsSummary: z.string().min(3).max(500).default('Conforme regra de remuneração vinculada'),
  publishNow: z.boolean().default(true),
});

const publishVersionSchema = z.object({
  action: z.literal('publish_version'),
  templateId: z.string().uuid(),
  title: z.string().min(5).max(200).optional(),
  clauses: z.array(clauseSchema).min(3),
  remunerationTermsSummary: z.string().min(3).max(500),
  changeSummary: z.string().min(5, 'Identifique claramente as alterações da nova versão contratual').max(1000),
  requiresReacceptance: z.boolean().default(true),
  flagActiveContractsForReacceptance: z.boolean().default(true),
});

const generateContractSchema = z.object({
  action: z.literal('generate_contract'),
  participantId: z.string().uuid(),
  templateId: z.string().uuid(),
  linkedRuleId: z.string().uuid().optional().nullable(),
  validityDays: z.coerce.number().int().min(1).max(3650).default(365),
});

const requestReacceptanceSchema = z.object({
  action: z.literal('request_reacceptance'),
  partnerContractId: z.string().uuid(),
  newContractVersionId: z.string().uuid().optional(),
  linkedRuleId: z.string().uuid().optional().nullable(),
  reason: z.string().min(5).max(500),
});

const updateContractLifecycleSchema = z.object({
  action: z.enum(['expire_contract', 'revoke_contract']),
  partnerContractId: z.string().uuid(),
  reason: z.string().min(5).max(500),
});

const postSchema = z.discriminatedUnion('action', [
  createTemplateSchema,
  publishVersionSchema,
  generateContractSchema,
  requestReacceptanceSchema,
  updateContractLifecycleSchema,
]);

const patchTemplateSchema = z.object({
  templateId: z.string().uuid(),
  status: z.enum(['draft', 'published', 'suspended']).optional(),
  legalReviewStatus: z.enum(['pending_legal_review', 'reviewed_for_homologation', 'approved_by_counsel']).optional(),
  reason: z.string().min(3).max(400),
});

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'remuneration.read') && !hasPermission(session, 'contracts.accept')) {
    return NextResponse.json({ error: 'Sem permissão para consultar contratos comerciais.' }, { status: 403 });
  }

  try {
    const isAdmin = ['super_admin', 'admin', 'finance'].includes(session.role);
    const scopedPartnerId = isPartnerRole(session.role) ? session.partnerId : null;
    const scopedSellerId = ['broker_susep', 'seller'].includes(session.role) ? session.sellerId : null;

    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const templates = isAdmin
        ? await client.query(
            `SELECT t.*, r.name AS default_rule_name, pt.name AS partner_name
             FROM public.contract_templates t
             LEFT JOIN public.remuneration_rules r ON r.id = t.default_rule_id
             LEFT JOIN public.partners pt ON pt.id = t.partner_id
             WHERE t.organization_id = $1
             ORDER BY t.created_at DESC`,
            [session.organizationId]
          )
        : { rows: [] };

      const versions = isAdmin
        ? await client.query(
            `SELECT cv.*, ct.code AS template_code
             FROM public.contract_versions cv
             JOIN public.contract_templates ct ON ct.id = cv.template_id
             WHERE cv.organization_id = $1
             ORDER BY cv.created_at DESC LIMIT 80`,
            [session.organizationId]
          )
        : { rows: [] };

      const contracts = await client.query(
        `SELECT pc.*,
                rp.legal_name AS participant_name, rp.participant_category, rp.cpf_cnpj, rp.email AS participant_email,
                ct.code AS template_code, ct.title AS template_title,
                cv.version_number, cv.change_summary, cv.remuneration_terms_summary,
                rr.name AS rule_name, rr.model_code AS rule_model_code,
                (SELECT cd.id FROM public.contract_documents cd WHERE cd.partner_contract_id = pc.id ORDER BY cd.created_at DESC LIMIT 1) AS latest_document_id
         FROM public.partner_contracts pc
         JOIN public.remuneration_participants rp ON rp.id = pc.participant_id
         LEFT JOIN public.contract_templates ct ON ct.id = pc.template_id
         LEFT JOIN public.contract_versions cv ON cv.id = pc.contract_version_id
         LEFT JOIN public.remuneration_rules rr ON rr.id = pc.linked_rule_id
         WHERE pc.organization_id = $1
           AND ($2::uuid IS NULL OR pc.partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR pc.seller_id = $3::uuid OR pc.profile_id = $4::uuid)
         ORDER BY pc.created_at DESC`,
        [session.organizationId, scopedPartnerId, scopedSellerId, session.userId]
      );

      const acceptances = await client.query(
        `SELECT ca.*,
                pc.contract_code,
                COALESCE(cv.version_number, 1) AS version_number,
                rp.legal_name AS participant_name,
                p.full_name AS accepted_by_name, p.email AS accepted_by_email
         FROM public.contract_acceptances ca
         JOIN public.partner_contracts pc ON pc.id = ca.partner_contract_id
         LEFT JOIN public.contract_versions cv ON cv.id = ca.contract_version_id
         JOIN public.remuneration_participants rp ON rp.id = ca.participant_id
         JOIN public.profiles p ON p.id = ca.accepted_by_profile_id
         WHERE ca.organization_id = $1
           AND ($2::uuid IS NULL OR ca.partner_id = $2::uuid)
           AND ($3::uuid IS NULL OR ca.seller_id = $3::uuid OR ca.accepted_by_profile_id = $4::uuid)
         ORDER BY ca.decided_at DESC LIMIT 100`,
        [session.organizationId, scopedPartnerId, scopedSellerId, session.userId]
      );

      return {
        templates: templates.rows,
        versions: versions.rows,
        contracts: contracts.rows,
        acceptances: acceptances.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/remuneration/contracts GET]', err);
    return NextResponse.json({ error: 'Erro ao consultar contratos de adesão.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'contracts.manage_templates')) {
    return NextResponse.json({ error: 'Apenas administradores podem gerenciar modelos e contratos.' }, { status: 403 });
  }

  try {
    const parsed = postSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const outcome = await withRlsContext(toRlsContext(session), async (client) => {
      if (d.action === 'create_template') {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO public.contract_templates
           (organization_id, code, title, participant_category, partner_id, default_rule_id, clauses, status, current_version, validity_months, created_by_profile_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,1,$9,$10)
           RETURNING id`,
          [
            session.organizationId,
            d.code,
            d.title,
            d.participantCategory,
            d.partnerId ?? null,
            d.defaultRuleId ?? null,
            JSON.stringify(d.clauses),
            d.publishNow ? 'published' : 'draft',
            d.validityMonths,
            session.userId,
          ]
        );
        const tplId = ins.rows[0].id;
        const sha = crypto.createHash('sha256').update(`${tplId}:v1:${JSON.stringify(d.clauses)}`).digest('hex');
        const ver = await client.query<{ id: string }>(
          `INSERT INTO public.contract_versions
           (template_id, organization_id, version_number, title, clauses, rendered_template_body, remuneration_terms_summary, change_summary, document_sha256, published_by_profile_id)
           VALUES ($1,$2,1,$3,$4::jsonb,$5,$6,'Versão inicial do modelo',$7,$8)
           RETURNING id`,
          [
            tplId,
            session.organizationId,
            d.title,
            JSON.stringify(d.clauses),
            d.clauses.map((c) => `CLÁUSULA ${c.number} — ${c.title}: ${c.body}`).join('\n\n'),
            d.remunerationTermsSummary,
            sha,
            session.userId,
          ]
        );
        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'contract_template.created',
          entityType: 'contract_template',
          entityId: tplId,
          newState: { code: d.code, title: d.title, version: 1, sha },
          reason: 'Criação de modelo dinâmico de contrato de adesão',
          ipAddress: meta.ipAddress,
        });
        return { templateId: tplId, versionId: ver.rows[0].id, versionNumber: 1, status: 201 };
      }

      if (d.action === 'publish_version') {
        const tplRes = await client.query(
          `SELECT * FROM public.contract_templates WHERE id = $1 AND organization_id = $2 LIMIT 1`,
          [d.templateId, session.organizationId]
        );
        if (tplRes.rows.length === 0) return { error: 'Modelo contratual não encontrado.', status: 404 };
        const tpl = tplRes.rows[0];
        const nextVer = Number(tpl.current_version) + 1;
        const title = d.title || tpl.title;
        const sha = crypto.createHash('sha256').update(`${tpl.id}:v${nextVer}:${JSON.stringify(d.clauses)}`).digest('hex');

        const verIns = await client.query<{ id: string }>(
          `INSERT INTO public.contract_versions
           (template_id, organization_id, version_number, title, clauses, rendered_template_body, remuneration_terms_summary, change_summary, document_sha256, requires_reacceptance, published_by_profile_id)
           VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11)
           RETURNING id`,
          [
            tpl.id,
            session.organizationId,
            nextVer,
            title,
            JSON.stringify(d.clauses),
            d.clauses.map((c) => `CLÁUSULA ${c.number} — ${c.title}: ${c.body}`).join('\n\n'),
            d.remunerationTermsSummary,
            d.changeSummary,
            sha,
            d.requiresReacceptance,
            session.userId,
          ]
        );

        await client.query(
          `UPDATE public.contract_templates SET title = $2, clauses = $3::jsonb, current_version = $4, status = 'published' WHERE id = $1`,
          [tpl.id, title, JSON.stringify(d.clauses), nextVer]
        );

        let flaggedCount = 0;
        if (d.flagActiveContractsForReacceptance && d.requiresReacceptance) {
          // Não altera retroativamente contratos já aceitos; exige novo aceite da nova versão!
          const upd = await client.query(
            `UPDATE public.partner_contracts
             SET status = 'reacceptance_required',
                 contract_version_id = $2,
                 document_sha256 = $3
             WHERE template_id = $1 AND status = 'active'
             RETURNING id`,
            [tpl.id, verIns.rows[0].id, sha]
          );
          flaggedCount = upd.rows.length;
        }

        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'contract_template.version_published',
          entityType: 'contract_version',
          entityId: verIns.rows[0].id,
          previousState: { version: tpl.current_version },
          newState: { version: nextVer, changeSummary: d.changeSummary, flaggedForReacceptance: flaggedCount },
          reason: d.changeSummary,
          ipAddress: meta.ipAddress,
        });

        return { versionId: verIns.rows[0].id, versionNumber: nextVer, flaggedForReacceptance: flaggedCount, status: 201 };
      }

      if (d.action === 'generate_contract') {
        const partRes = await client.query(
          `SELECT * FROM public.remuneration_participants WHERE id = $1 AND organization_id = $2 LIMIT 1`,
          [d.participantId, session.organizationId]
        );
        if (partRes.rows.length === 0) return { error: 'Participante não encontrado.', status: 404 };
        const part = partRes.rows[0];

        if (part.onboarding_status === 'pending_review' || part.onboarding_status === 'rejected') {
          return {
            error: `Participante está com status "${part.onboarding_status}". Aprove o cadastro na Etapa 2 antes de emitir o contrato.`,
            status: 400,
          };
        }

        const tplRes = await client.query(
          `SELECT t.*, cv.id AS version_id, cv.version_number, cv.clauses AS ver_clauses, cv.title AS ver_title
           FROM public.contract_templates t
           JOIN public.contract_versions cv ON cv.template_id = t.id AND cv.version_number = t.current_version
           WHERE t.id = $1 AND t.organization_id = $2 LIMIT 1`,
          [d.templateId, session.organizationId]
        );
        if (tplRes.rows.length === 0) return { error: 'Modelo de contrato ou versão publicada não encontrada.', status: 404 };
        const tpl = tplRes.rows[0];
        if (tpl.status === 'suspended') {
          return { error: 'Este modelo contratual está suspenso e não pode ser emitido.', status: 400 };
        }

        const ruleId = d.linkedRuleId || tpl.default_rule_id || null;
        let rule: Record<string, unknown> | null = null;
        let ruleVersionId: string | null = null;
        if (ruleId) {
          const rRes = await client.query(`SELECT * FROM public.remuneration_rules WHERE id = $1 LIMIT 1`, [ruleId]);
          rule = rRes.rows[0] ?? null;
          if (rule) {
            const rv = await client.query<{ id: string }>(
              `SELECT id FROM public.remuneration_rule_versions WHERE rule_id = $1 ORDER BY version_number DESC LIMIT 1`,
              [ruleId]
            );
            ruleVersionId = rv.rows[0]?.id ?? null;
          }
        }

        const validFrom = new Date();
        const validUntil = new Date(Date.now() + d.validityDays * 86400000);
        const contractCode = `CAD-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

        const modelCode = String(rule?.model_code || 'custom_agreement');
        const calcBase = String(rule?.calculation_base || 'authorized_contract_base');
        const variables: Record<string, string> = {
          participant_name: part.legal_name,
          cpf_cnpj: part.cpf_cnpj,
          responsible_name: part.responsible_name,
          email: part.email,
          address: part.address || 'Endereço cadastrado no dossiê',
          professional_registry: part.professional_registry || 'Não aplicável / Em verificação',
          remuneration_model_name: MODEL_LABELS[modelCode] || modelCode,
          remuneration_model_code: modelCode,
          calculation_base_label: CALCULATION_BASE_LABELS[calcBase] || calcBase,
          remuneration_summary: rule
            ? describeRuleTerms(rule as Parameters<typeof describeRuleTerms>[0])
            : 'Conforme condição comercial anexa aprovada entre as partes.',
          rule_version: String(rule?.current_version ?? 1),
          payment_terms: String(rule?.payment_terms || 'Conforme calendário de repasses configurado após conciliação verificável'),
          clawback_rules: String(rule?.clawback_rules || 'Estorno proporcional em caso de cancelamento ou inadimplência confirmada pelo fornecedor'),
          cancellation_conditions: String(rule?.cancellation_conditions || 'Operações canceladas antes da efetivação não geram saldo disponível'),
          valid_from: formatDateBR(validFrom),
          valid_until: formatDateBR(validUntil),
        };

        const rendered = renderContractText({
          title: tpl.ver_title,
          contractCode,
          versionNumber: tpl.version_number,
          clauses: (tpl.ver_clauses as ContractClause[]) || [],
          variables,
        });

        const pcIns = await client.query<{ id: string }>(
          `INSERT INTO public.partner_contracts
           (organization_id, contract_code, participant_id, partner_id, seller_id, profile_id,
            template_id, contract_version_id, linked_rule_id, linked_rule_version_id,
            rendered_body, document_sha256, status, valid_from, valid_until)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending_acceptance',$13,$14)
           RETURNING id`,
          [
            session.organizationId,
            contractCode,
            part.id,
            part.partner_id ?? null,
            part.seller_id ?? null,
            part.profile_id ?? null,
            tpl.id,
            tpl.version_id,
            ruleId,
            ruleVersionId,
            rendered.renderedBody,
            rendered.sha256,
            validFrom.toISOString(),
            validUntil.toISOString(),
          ]
        );
        const partnerContractId = pcIns.rows[0].id;

        const pdfBuf = generateContractDocumentPdf({
          title: tpl.ver_title,
          contractCode,
          versionNumber: tpl.version_number,
          documentSha256: rendered.sha256,
          generatedAt: formatDateTimeBR(new Date()),
          paragraphs: rendered.paragraphs,
        });

        await client.query(
          `INSERT INTO public.contract_documents
           (organization_id, partner_contract_id, contract_version_id, partner_id, seller_id, profile_id,
            file_name, mime_type, file_size_bytes, document_sha256, pdf_content)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'application/pdf',$8,$9,$10)`,
          [
            session.organizationId,
            partnerContractId,
            tpl.version_id,
            part.partner_id ?? null,
            part.seller_id ?? null,
            part.profile_id ?? null,
            `${contractCode}-v${tpl.version_number}.pdf`,
            pdfBuf.length,
            rendered.sha256,
            pdfBuf,
          ]
        );

        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'partner_contract.generated',
          entityType: 'partner_contract',
          entityId: partnerContractId,
          newState: {
            contractCode,
            templateId: tpl.id,
            versionNumber: tpl.version_number,
            linkedRuleId: ruleId,
            documentSha256: rendered.sha256,
            status: 'pending_acceptance',
          },
          reason: 'Etapa 3 — Contrato dinâmico gerado e apresentado para leitura e aceite eletrônico',
          relatedContractId: partnerContractId,
          affectedParticipantId: part.id,
          ipAddress: meta.ipAddress,
        });

        return {
          id: partnerContractId,
          contractCode,
          documentSha256: rendered.sha256,
          status: 201,
        };
      }

      if (d.action === 'request_reacceptance') {
        const curRes = await client.query(
          `SELECT pc.*, rp.legal_name, rp.cpf_cnpj, rp.responsible_name, rp.email, rp.address, rp.professional_registry
           FROM public.partner_contracts pc
           JOIN public.remuneration_participants rp ON rp.id = pc.participant_id
           WHERE pc.id = $1 AND pc.organization_id = $2 LIMIT 1`,
          [d.partnerContractId, session.organizationId]
        );
        if (curRes.rows.length === 0) return { error: 'Contrato não encontrado.', status: 404 };
        const cur = curRes.rows[0];

        const verRes = d.newContractVersionId
          ? await client.query(`SELECT * FROM public.contract_versions WHERE id = $1 LIMIT 1`, [d.newContractVersionId])
          : await client.query(
              `SELECT * FROM public.contract_versions WHERE template_id = $1 ORDER BY version_number DESC LIMIT 1`,
              [cur.template_id]
            );
        if (verRes.rows.length === 0) return { error: 'Versão contratual não encontrada.', status: 404 };
        const ver = verRes.rows[0];

        const newRuleId = d.linkedRuleId ?? cur.linked_rule_id;
        let rule: Record<string, unknown> | null = null;
        let ruleVersionId: string | null = cur.linked_rule_version_id;
        if (newRuleId) {
          rule = (await client.query(`SELECT * FROM public.remuneration_rules WHERE id = $1 LIMIT 1`, [newRuleId])).rows[0] ?? null;
          if (rule) {
            ruleVersionId =
              (
                await client.query<{ id: string }>(
                  `SELECT id FROM public.remuneration_rule_versions WHERE rule_id = $1 ORDER BY version_number DESC LIMIT 1`,
                  [newRuleId]
                )
              ).rows[0]?.id ?? null;
          }
        }

        const modelCode = String(rule?.model_code || 'custom_agreement');
        const calcBase = String(rule?.calculation_base || 'authorized_contract_base');
        const rendered = renderContractText({
          title: ver.title,
          contractCode: cur.contract_code,
          versionNumber: ver.version_number,
          clauses: (ver.clauses as ContractClause[]) || [],
          variables: {
            participant_name: cur.legal_name,
            cpf_cnpj: cur.cpf_cnpj,
            responsible_name: cur.responsible_name,
            email: cur.email,
            address: cur.address || 'Endereço cadastrado',
            professional_registry: cur.professional_registry || 'Não aplicável',
            remuneration_model_name: MODEL_LABELS[modelCode] || modelCode,
            remuneration_model_code: modelCode,
            calculation_base_label: CALCULATION_BASE_LABELS[calcBase] || calcBase,
            remuneration_summary: rule
              ? describeRuleTerms(rule as Parameters<typeof describeRuleTerms>[0])
              : ver.remuneration_terms_summary,
            rule_version: String(rule?.current_version ?? 1),
            payment_terms: String(rule?.payment_terms || 'Conforme calendário oficial após conciliação'),
            clawback_rules: String(rule?.clawback_rules || 'Estorno proporcional'),
            cancellation_conditions: String(rule?.cancellation_conditions || 'Operações canceladas não geram saldo'),
            valid_from: formatDateBR(cur.valid_from),
            valid_until: formatDateBR(cur.valid_until),
          },
        });

        await client.query(
          `UPDATE public.partner_contracts
           SET contract_version_id = $2,
               linked_rule_id = $3,
               linked_rule_version_id = $4,
               rendered_body = $5,
               document_sha256 = $6,
               status = 'reacceptance_required'
           WHERE id = $1`,
          [cur.id, ver.id, newRuleId, ruleVersionId, rendered.renderedBody, rendered.sha256]
        );

        const pdfBuf = generateContractDocumentPdf({
          title: ver.title,
          contractCode: cur.contract_code,
          versionNumber: ver.version_number,
          documentSha256: rendered.sha256,
          generatedAt: formatDateTimeBR(new Date()),
          paragraphs: [
            `RESUMO DAS ALTERAÇÕES (v${ver.version_number}): ${ver.change_summary}. Alterações aplicáveis somente após novo aceite e sem retroatividade sobre operações concluídas.`,
            ...rendered.paragraphs,
          ],
        });

        await client.query(
          `INSERT INTO public.contract_documents
           (organization_id, partner_contract_id, contract_version_id, partner_id, seller_id, profile_id,
            file_name, mime_type, file_size_bytes, document_sha256, pdf_content)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'application/pdf',$8,$9,$10)`,
          [
            session.organizationId,
            cur.id,
            ver.id,
            cur.partner_id ?? null,
            cur.seller_id ?? null,
            cur.profile_id ?? null,
            `${cur.contract_code}-v${ver.version_number}.pdf`,
            pdfBuf.length,
            rendered.sha256,
            pdfBuf,
          ]
        );

        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'partner_contract.reacceptance_requested',
          entityType: 'partner_contract',
          entityId: cur.id,
          previousState: { contractVersionId: cur.contract_version_id, status: cur.status },
          newState: { contractVersionId: ver.id, versionNumber: ver.version_number, status: 'reacceptance_required' },
          reason: d.reason,
          relatedContractId: cur.id,
          affectedParticipantId: cur.participant_id,
          ipAddress: meta.ipAddress,
        });

        return { id: cur.id, versionNumber: ver.version_number, contractStatus: 'reacceptance_required', status: 200 };
      }

      // expire_contract / revoke_contract
      const cur = (
        await client.query(`SELECT * FROM public.partner_contracts WHERE id = $1 AND organization_id = $2 LIMIT 1`, [
          d.partnerContractId,
          session.organizationId,
        ])
      ).rows[0];
      if (!cur) return { error: 'Contrato não encontrado.', status: 404 };

      const nextStatus = d.action === 'expire_contract' ? 'expired' : 'revoked';
      await client.query(
        `UPDATE public.partner_contracts
         SET status = $2,
             valid_until = CASE WHEN $2 = 'expired' THEN NOW() - INTERVAL '1 minute' ELSE valid_until END,
             revoked_at = CASE WHEN $2 = 'revoked' THEN NOW() ELSE revoked_at END,
             revocation_reason = $3
         WHERE id = $1`,
        [cur.id, nextStatus, d.reason]
      );

      await recordFinancialAuditLog(client, {
        organizationId: session.organizationId,
        actorProfileId: session.userId,
        actorRole: session.role,
        action: `partner_contract.${nextStatus}`,
        entityType: 'partner_contract',
        entityId: cur.id,
        previousState: { status: cur.status },
        newState: { status: nextStatus },
        reason: d.reason,
        relatedContractId: cur.id,
        affectedParticipantId: cur.participant_id,
        ipAddress: meta.ipAddress,
      });

      return { id: cur.id, contractStatus: nextStatus, status: 200 };
    });

    if ('error' in outcome && outcome.error) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }
    return NextResponse.json({ ok: true, ...outcome }, { status: outcome.status });
  } catch (err) {
    console.error('[api/remuneration/contracts POST]', err);
    return NextResponse.json({ error: 'Erro ao gerenciar contratos de adesão.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'contracts.manage_templates')) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  try {
    const parsed = patchTemplateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    await withRlsContext(toRlsContext(session), async (client) => {
      const prev = (await client.query(`SELECT status, legal_review_status FROM public.contract_templates WHERE id = $1`, [d.templateId])).rows[0];
      await client.query(
        `UPDATE public.contract_templates
         SET status = COALESCE($2, status),
             legal_review_status = COALESCE($3, legal_review_status)
         WHERE id = $1 AND organization_id = $4`,
        [d.templateId, d.status ?? null, d.legalReviewStatus ?? null, session.organizationId]
      );
      await recordFinancialAuditLog(client, {
        organizationId: session.organizationId,
        actorProfileId: session.userId,
        actorRole: session.role,
        action: 'contract_template.updated',
        entityType: 'contract_template',
        entityId: d.templateId,
        previousState: prev ?? null,
        newState: d,
        reason: d.reason,
        ipAddress: meta.ipAddress,
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[api/remuneration/contracts PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar modelo contratual.' }, { status: 500 });
  }
}
