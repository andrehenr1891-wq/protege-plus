import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { getCurrentSession, toRlsContext } from '@/lib/auth';

const chatSchema = z.object({
  conversationId: z.string().uuid().optional().nullable(),
  subject: z.string().min(2).max(150).optional(),
  content: z.string().min(1, 'Digite sua mensagem').max(2000),
});

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });

  try {
    const parsed = chatSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Mensagem inválida.' }, { status: 400 });
    }
    const d = parsed.data;
    const senderType = session.role === 'customer' ? 'customer' : 'consultant';

    const result = await withRlsContext(toRlsContext(session), async (client) => {
      let convId = d.conversationId ?? null;
      if (!convId) {
        const cvRes = await client.query<{ id: string }>(
          `INSERT INTO public.conversations (organization_id, customer_id, channel, subject, status, is_demo)
           VALUES ($1,$2,'web_chat',$3,'open',$4) RETURNING id`,
          [session.organizationId, session.customerId, d.subject || 'Atendimento Consultivo PROTEGE+', session.isDemo]
        );
        convId = cvRes.rows[0].id;
      }

      const msgRes = await client.query<{ id: string; created_at: string }>(
        `INSERT INTO public.messages (conversation_id, sender_type, sender_profile_id, content, is_demo)
         VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at`,
        [convId, senderType, session.userId, d.content, session.isDemo]
      );
      await client.query(`UPDATE public.conversations SET last_message_at = NOW() WHERE id = $1`, [convId]);

      return { conversationId: convId, messageId: msgRes.rows[0].id, createdAt: msgRes.rows[0].created_at };
    });

    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (err) {
    console.error('[api/client/chat POST]', err);
    return NextResponse.json({ error: 'Erro ao enviar mensagem.' }, { status: 500 });
  }
}
