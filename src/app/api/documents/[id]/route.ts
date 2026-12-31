import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { getCurrentSession, isPartnerRole, isStaffRole, toRlsContext } from '@/lib/auth';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });

  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: 'ID de documento inválido.' }, { status: 400 });
  }

  try {
    const fileRecord = await withRlsContext(toRlsContext(session), async (client) => {
      const { rows } = await client.query<{
        id: string;
        file_name: string;
        mime_type: string;
        customer_id: string | null;
        partner_id: string | null;
        owner_profile_id: string | null;
        content: Buffer | null;
      }>(
        `SELECT d.id, d.file_name, d.mime_type, d.customer_id, d.partner_id, d.owner_profile_id, dc.content
         FROM public.documents d
         LEFT JOIN public.document_contents dc ON dc.document_id = d.id
         WHERE d.id = $1 LIMIT 1`,
        [id]
      );
      if (rows.length === 0) return null;
      const row = rows[0];

      // Defesa em profundidade além do RLS
      if (!isStaffRole(session.role)) {
        const ownsAsCustomer = session.role === 'customer' && row.customer_id === session.customerId;
        const ownsAsPartner = isPartnerRole(session.role) && row.partner_id === session.partnerId;
        const ownsAsUploader = row.owner_profile_id === session.userId;
        if (!ownsAsCustomer && !ownsAsPartner && !ownsAsUploader) return null;
      }
      return row;
    });

    if (!fileRecord) {
      return NextResponse.json({ error: 'Documento não encontrado ou acesso negado.' }, { status: 404 });
    }
    if (!fileRecord.content) {
      return NextResponse.json(
        { error: 'Metadado registrado sem conteúdo binário anexado (documento legado de referência).' },
        { status: 404 }
      );
    }

    const safeFileName = fileRecord.file_name.replace(/["\r\n]/g, '');
    return new NextResponse(new Uint8Array(fileRecord.content), {
      status: 200,
      headers: {
        'Content-Type': fileRecord.mime_type || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${safeFileName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('[api/documents/[id] GET]', err);
    return NextResponse.json({ error: 'Erro ao baixar documento.' }, { status: 500 });
  }
}
