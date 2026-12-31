import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, recordAuditLog, toRlsContext } from '@/lib/auth';
import { sha256Buffer } from '@/lib/crypto';

const ALLOWED_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/plain',
]);
const MAX_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB (compatível com limite de 4.5 MB Vercel Functions)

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

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Envie um arquivo válido.' }, { status: 400 });
    }
    if (file.size > MAX_SIZE_BYTES) {
      return NextResponse.json({ error: 'Arquivo excede o limite de 4 MB.' }, { status: 413 });
    }
    if (!ALLOWED_TYPES.has(file.type)) {
      return NextResponse.json({ error: 'Tipo de arquivo não suportado (aceito: PDF, JPG, PNG, WEBP, TXT).' }, { status: 415 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const hash = sha256Buffer(buffer);
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `${session.userId}/${Date.now()}_${safeName}`;
    const uploadsBase = process.env.VERCEL
      ? path.resolve('/tmp', 'protege-uploads')
      : path.resolve(process.cwd(), 'uploads');
    const targetDir = path.resolve(uploadsBase, session.userId);
    await fs.mkdir(targetDir, { recursive: true });
    await fs.writeFile(path.resolve(uploadsBase, storageKey), buffer);

    const meta = extractRequestMeta(request);
    const validDocTypes = ['apolice', 'proposta', 'contrato_consorcio', 'identidade', 'comprovante_residencia', 'crlv', 'termo_lgpd', 'outro'];
    const normalizedType = validDocTypes.includes(documentType) ? documentType : 'outro';

    const doc = await withRlsContext(toRlsContext(session), async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO public.documents
         (organization_id, owner_profile_id, customer_id, contract_id, partner_id, document_type, file_name, mime_type, file_size_bytes, storage_path, sha256_hash, verification_status, uploaded_by, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending',$2,$12)
         RETURNING id`,
        [
          session.organizationId,
          session.userId,
          session.customerId,
          contractId,
          session.partnerId,
          normalizedType,
          file.name,
          file.type,
          file.size,
          storageKey,
          hash,
          session.isDemo,
        ]
      );

      await recordAuditLog(client, {
        actorProfileId: session.userId,
        actorRole: session.role,
        organizationId: session.organizationId,
        action: 'document.uploaded',
        entityType: 'document',
        entityId: rows[0].id,
        newState: { fileName: file.name, documentType: normalizedType, sha256: hash },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return { id: rows[0].id, fileName: file.name, sha256: hash };
    });

    return NextResponse.json({ ok: true, ...doc }, { status: 201 });
  } catch (err) {
    console.error('[api/client/documents POST]', err);
    return NextResponse.json({ error: 'Erro ao armazenar documento.' }, { status: 500 });
  }
}
