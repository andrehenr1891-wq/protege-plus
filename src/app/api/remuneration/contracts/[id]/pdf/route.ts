import { NextResponse } from 'next/server';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { getCurrentSession, isPartnerRole, toRlsContext } from '@/lib/auth';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });

  const { id: partnerContractId } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(partnerContractId)) {
    return NextResponse.json({ error: 'ID inválido.' }, { status: 400 });
  }

  try {
    const doc = await withRlsContext(toRlsContext(session), async (client) => {
      const { rows } = await client.query<{
        file_name: string;
        mime_type: string;
        pdf_content: Buffer;
        partner_id: string | null;
        seller_id: string | null;
        profile_id: string | null;
      }>(
        `SELECT file_name, mime_type, pdf_content, partner_id, seller_id, profile_id
         FROM public.contract_documents
         WHERE partner_contract_id = $1
         ORDER BY created_at DESC LIMIT 1`,
        [partnerContractId]
      );
      if (rows.length === 0) return null;
      const row = rows[0];
      if (!['super_admin', 'admin', 'finance'].includes(session.role)) {
        if (isPartnerRole(session.role) && row.partner_id !== session.partnerId) return null;
        if (['broker_susep', 'seller'].includes(session.role) && row.seller_id !== session.sellerId && row.profile_id !== session.userId) {
          return null;
        }
      }
      return row;
    });

    if (!doc) {
      return NextResponse.json({ error: 'Documento contratual não encontrado ou fora do seu escopo.' }, { status: 404 });
    }

    return new NextResponse(new Uint8Array(doc.pdf_content), {
      status: 200,
      headers: {
        'Content-Type': doc.mime_type || 'application/pdf',
        'Content-Disposition': `attachment; filename="${doc.file_name.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('[api/remuneration/contracts/[id]/pdf GET]', err);
    return NextResponse.json({ error: 'Erro ao baixar PDF do contrato.' }, { status: 500 });
  }
}
