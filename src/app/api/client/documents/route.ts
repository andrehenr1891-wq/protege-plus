import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  isPartnerRole,
  isStaffRole,
  recordAuditLog,
  toRlsContext,
} from '@/lib/auth';
import { sha256Buffer } from '@/lib/crypto';

const ALLOWED_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/plain',
]);
const MAX_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB

const VALID_DOC_TYPES = new Set([
  'apolice',
  'proposta',
  'contrato_consorcio',
  'contrato_parceria',
  'identidade',
  'comprovante_residencia',
  'crlv',
  'termo_lgpd',
  'outro',
]);

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });

  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const documentType = String(formData.get('documentType') || 'outro');
    const contractId = formData.get('contractId') ? String(formData.get('contractId')) : null;
    const quoteRequestId = formData.get('quoteRequestId') ? String(formData.get('quoteRequestId')) : null;
    const requestedPartnerId = formData.get('partnerId') ? String(formData.get('partnerId')) : null;
    const requestedCustomerId = formData.get('customerId') ? String(formData.get('customerId')) : null;

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Envie um arquivo válido.' }, { status: 400 });
    }
    if (file.size > MAX_SIZE_BYTES) {
      return NextResponse.json({ error: 'Arquivo excede o limite de 4 MB.' }, { status: 413 });
    }
    if (!ALLOWED_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: 'Tipo de arquivo não suportado (aceito: PDF, JPG, PNG, WEBP, TXT).' },
        { status: 415 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const hash = sha256Buffer(buffer);
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `pgblob://${session.organizationId}/${session.userId}/${Date.now()}_${safeName}`;
    const meta = extractRequestMeta(request);
    const normalizedType = VALID_DOC_TYPES.has(documentType) ? documentType : 'outro';

    const effectiveCustomerId = isStaffRole(session.role)
      ? requestedCustomerId || session.customerId
      : session.customerId;
    const effectivePartnerId = isPartnerRole(session.role)
      ? session.partnerId
      : isStaffRole(session.role)
        ? requestedPartnerId || session.partnerId
        : null;

    const doc = await withRlsContext(toRlsContext(session), async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO public.documents
         (organization_id, owner_profile_id, customer_id, contract_id, quote_request_id, partner_id, document_type, file_name, mime_type, file_size_bytes, storage_path, sha256_hash, verification_status, uploaded_by, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending',$2,$13)
         RETURNING id`,
        [
          session.organizationId,
          session.userId,
          effectiveCustomerId,
          contractId,
          quoteRequestId,
          effectivePartnerId,
          normalizedType,
          file.name,
          file.type,
          file.size,
          storageKey,
          hash,
          session.isDemo,
        ]
      );
      const docId = rows[0].id;

      // Persistência durável no PostgreSQL (compatível com serverless Vercel + protegida por RLS)
      await client.query(
        `INSERT INTO public.document_contents (document_id, content) VALUES ($1, $2)`,
        [docId, buffer]
      );

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        partnerId: effectivePartnerId,
        action: 'document.uploaded',
        entityType: 'document',
        entityId: docId,
        newState: {
          fileName: file.name,
          documentType: normalizedType,
          sha256: hash,
          durableStorage: 'postgresql_rls',
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return { id: docId, fileName: file.name, sha256: hash, downloadUrl: `/api/documents/${docId}` };
    });

    return NextResponse.json({ ok: true, ...doc }, { status: 201 });
  } catch (err) {
    console.error('[api/client/documents POST]', err);
    return NextResponse.json({ error: 'Erro ao armazenar documento.' }, { status: 500 });
  }
}
