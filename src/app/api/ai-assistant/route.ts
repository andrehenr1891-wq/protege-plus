import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { isDatabaseConfigured, withSystemContext } from '@/lib/db';
import { getCurrentSession } from '@/lib/auth';
import { generateAssistantResponse } from '@/lib/ai-assistant';

const aiSchema = z.object({
  message: z.string().min(2, 'Digite uma pergunta').max(1500),
  conversationId: z.string().uuid().optional().nullable(),
  requestHumanHandoff: z.boolean().optional(),
});

export async function POST(request: Request) {
  const startedAt = performance.now();
  try {
    const parsed = aiSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Mensagem inválida.' }, { status: 400 });
    }
    const { message, conversationId, requestHumanHandoff } = parsed.data;

    if (!isDatabaseConfigured()) {
      const reply = await generateAssistantResponse(null, message);
      const handoff = Boolean(requestHumanHandoff || reply.needsHumanHandoff);
      metric('ai.assistant_query', 1, { source: reply.source, handoff: String(handoff), persisted: 'false' });
      return NextResponse.json({
        conversationId: null,
        handoff,
        persisted: false,
        ...reply,
      });
    }

    const session = await getCurrentSession();

    const result = await withSystemContext(async (client) => {
      const reply = await generateAssistantResponse(client, message);
      const handoff = Boolean(requestHumanHandoff || reply.needsHumanHandoff);

      const orgRes = await client.query<{ id: string }>(
        `SELECT id FROM public.organizations WHERE active = TRUE ORDER BY created_at ASC LIMIT 1`
      );
      const orgId = session?.organizationId || orgRes.rows[0].id;

      let convId = conversationId ?? null;
      if (!convId) {
        const cv = await client.query<{ id: string }>(
          `INSERT INTO public.conversations (organization_id, customer_id, channel, subject, status, handoff_reason, is_demo)
           VALUES ($1,$2,'ai_assistant',$3,$4,$5,$6) RETURNING id`,
          [
            orgId,
            session?.customerId ?? null,
            `Assistente IA: ${message.slice(0, 60)}`,
            handoff ? 'waiting_human' : 'open',
            handoff ? 'Solicitação de transbordo para consultor/corretor habilitado' : null,
            session?.isDemo ?? false,
          ]
        );
        convId = cv.rows[0].id;
      } else if (handoff) {
        await client.query(
          `UPDATE public.conversations SET status = 'waiting_human', handoff_reason = 'Cliente solicitou atendimento humano', last_message_at = NOW() WHERE id = $1`,
          [convId]
        );
      }

      await client.query(
        `INSERT INTO public.messages (conversation_id, sender_type, sender_profile_id, content, is_demo)
         VALUES ($1,'customer',$2,$3,$4)`,
        [convId, session?.userId ?? null, message, session?.isDemo ?? false]
      );
      await client.query(
        `INSERT INTO public.messages (conversation_id, sender_type, content, metadata, is_demo)
         VALUES ($1,'ai_assistant',$2,$3,$4)`,
        [
          convId,
          reply.answer,
          JSON.stringify({ source: reply.source, detectedSegment: reply.detectedSegment, handoff }),
          session?.isDemo ?? false,
        ]
      );

      return { conversationId: convId, handoff, persisted: true, ...reply };
    });

    metric('ai.assistant_query', 1, {
      source: result.source,
      handoff: String(result.handoff),
      persisted: 'true',
    });
    return NextResponse.json(result);
  } catch (err) {
    console.error('[api/ai-assistant POST]', err);
    return NextResponse.json({ error: 'Erro ao processar mensagem no assistente.' }, { status: 500 });
  } finally {
    metric('ai.assistant_duration_ms', performance.now() - startedAt);
  }
}
