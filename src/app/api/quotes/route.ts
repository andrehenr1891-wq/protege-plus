import { NextResponse } from 'next/server';
import { z } from 'zod';
import { metric } from '@vercel/functions';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext, withSystemContext } from '@/lib/db';
import {
  extractRequestMeta,
  getCurrentSession,
  isPartnerRole,
  recordAuditLog,
  recordConsent,
  toRlsContext,
} from '@/lib/auth';
import { executeMultiProviderQuote, sendConsentAwareNotification } from '@/lib/integrations/connector';
import { checkRateLimit } from '@/lib/rate-limit';

const createQuoteSchema = z.object({
  categorySlug: z.string().min(2),
  productId: z.string().uuid().optional().nullable(),
  fullName: z.string().min(3, 'Informe seu nome completo'),
  email: z.string().email('E-mail inválido').transform((v) => v.toLowerCase().trim()),
  phone: z.string().min(10, 'Informe telefone/WhatsApp com DDD'),
  cpfCnpj: z.string().min(11, 'Informe um CPF ou CNPJ válido').optional().or(z.literal('')),
  estimatedValueReais: z.coerce.number().min(0).default(0),
  formData: z.record(z.string(), z.unknown()).default({}),
  sourceChannel: z.string().max(60).default('site_protege'),
  utmSource: z.string().max(80).optional().nullable(),
  utmMedium: z.string().max(80).optional().nullable(),
  utmCampaign: z.string().max(80).optional().nullable(),
  referralCodeUsed: z.string().max(40).optional().nullable(),
  consentDataSharing: z.literal(true, {
    message: 'É necessário autorizar o compartilhamento dos dados com parceiros para cotação (LGPD).',
  }),
  isDemo: z.boolean().default(false),
});

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const demoFilter = searchParams.get('demo'); // 'real' | 'demo' | 'all'

  try {
    const rows = await withRlsContext(toRlsContext(session), async (client) => {
      const conditions: string[] = [];
      const params: unknown[] = [];
      if (isPartnerRole(session.role)) {
        params.push(session.partnerId);
        conditions.push(`qr.partner_id = $${params.length}`);
      } else if (session.role === 'customer') {
        params.push(session.customerId);
        conditions.push(`qr.customer_id = $${params.length}`);
      } else if (session.role === 'seller') {
        params.push(session.sellerId);
        conditions.push(`l.assigned_seller_id = $${params.length}`);
      }
      if (demoFilter === 'real') {
        conditions.push('qr.is_demo = FALSE');
      } else if (demoFilter === 'demo') {
        conditions.push('qr.is_demo = TRUE');
      }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

      const res = await client.query(
        `SELECT
          qr.id, qr.protocol_number, qr.quoting_modality, qr.form_data, qr.status, qr.is_demo, qr.created_at,
          qr.lead_id, qr.customer_id, qr.partner_id, qr.product_id, qr.assigned_broker_profile_id,
          pc.slug AS category_slug, pc.name AS category_name, pc.segment, pc.requires_susep_broker,
          pr.name AS product_name,
          pt.name AS partner_name,
          l.full_name AS lead_name, l.email AS lead_email, l.phone AS lead_phone, l.stage AS lead_stage,
          bp.full_name AS broker_name, bp.susep_code AS broker_susep_code,
          (SELECT COUNT(*)::int FROM public.proposals p WHERE p.quote_request_id = qr.id) AS proposals_count
         FROM public.quote_requests qr
         JOIN public.product_categories pc ON pc.id = qr.product_category_id
         JOIN public.leads l ON l.id = qr.lead_id
         LEFT JOIN public.products pr ON pr.id = qr.product_id
         LEFT JOIN public.partners pt ON pt.id = qr.partner_id
         LEFT JOIN public.profiles bp ON bp.id = qr.assigned_broker_profile_id
         ${where}
         ORDER BY qr.created_at DESC
         LIMIT 100`,
        params
      );
      return res.rows;
    });

    return NextResponse.json({ quotes: rows });
  } catch (err) {
    console.error('[api/quotes GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar solicitações de cotação.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const startedAt = performance.now();
  try {
    const body = await request.json();
    const parsed = createQuoteSchema.safeParse(body);
    if (!parsed.success) {
      metric('quotes.created', 1, { outcome: 'validation_error' });
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados da cotação inválidos.', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const session = await getCurrentSession();
    const meta = extractRequestMeta(request);

    const rl = await checkRateLimit({
      key: `quotes:ip:${meta.ipAddress || 'unknown'}`,
      limit: 25,
      windowSeconds: 60,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Limite temporário de solicitações atingido. Aguarde um minuto e tente novamente.' },
        { status: 429 }
      );
    }

    const result = await withSystemContext(async (client) => {
      // 1. Validar categoria ativa
      const catRes = await client.query<{
        id: string;
        slug: string;
        name: string;
        segment: string;
        requires_susep_broker: boolean;
      }>(
        `SELECT id, slug, name, segment, requires_susep_broker
         FROM public.product_categories WHERE slug = $1 AND is_active = TRUE LIMIT 1`,
        [d.categorySlug]
      );
      if (catRes.rows.length === 0) {
        return { errorStatus: 404, error: 'Categoria de produto não encontrada ou inativa.' } as const;
      }
      const category = catRes.rows[0];

      // 2. Validar produto selecionado (NUNCA aceitar produto indisponível!)
      interface ProductRow {
        id: string;
        partner_id: string;
        quoting_modality: 'manual_assisted' | 'api_automated' | 'partner_redirect';
        partner_redirect_url: string | null;
        availability_status: string;
        name: string;
      }
      let product: ProductRow | null = null;

      if (d.productId) {
        const prodRes = await client.query<ProductRow>(
          `SELECT id, partner_id, quoting_modality, partner_redirect_url, availability_status, name
           FROM public.products WHERE id = $1 AND active = TRUE LIMIT 1`,
          [d.productId]
        );
        if (prodRes.rows.length === 0) {
          return { errorStatus: 404, error: 'Produto não encontrado.' } as const;
        }
        if (prodRes.rows[0].availability_status !== 'available') {
          return {
            errorStatus: 422,
            error: `O produto "${prodRes.rows[0].name}" está atualmente indisponível (${prodRes.rows[0].availability_status}). Não geramos ofertas fictícias para produtos indisponíveis.`,
          } as const;
        }
        product = prodRes.rows[0];
      } else {
        // Identificar primeiro parceiro disponível na categoria
        const prodRes = await client.query<ProductRow>(
          `SELECT id, partner_id, quoting_modality, partner_redirect_url, availability_status, name
           FROM public.products
           WHERE category_id = $1 AND active = TRUE AND availability_status = 'available'
           ORDER BY created_at ASC LIMIT 1`,
          [category.id]
        );
        product = prodRes.rows[0] ?? null;
      }

      const orgRes = await client.query<{ id: string }>(
        `SELECT id FROM public.organizations WHERE active = TRUE ORDER BY created_at ASC LIMIT 1`
      );
      const orgId = session?.organizationId || orgRes.rows[0].id;

      // 3. Resolver ou criar cliente
      let customerId = session?.customerId ?? null;
      if (!customerId) {
        const existingCust = await client.query<{ id: string }>(
          `SELECT id FROM public.customers WHERE LOWER(email) = $1 LIMIT 1`,
          [d.email]
        );
        if (existingCust.rows[0]) {
          customerId = existingCust.rows[0].id;
        } else {
          const refCode = `${d.fullName.replace(/[^A-Za-z]/g, '').slice(0, 6).toUpperCase() || 'CLI'}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
          const newCust = await client.query<{ id: string }>(
            `INSERT INTO public.customers (organization_id, full_name, cpf_cnpj, email, phone, referral_code, referred_by_code, is_demo)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
            [orgId, d.fullName, d.cpfCnpj || null, d.email, d.phone, refCode, d.referralCodeUsed || null, d.isDemo]
          );
          customerId = newCust.rows[0].id;
        }
      }

      // 4. Distribuição configurável de vendedor/corretor (SUSEP obrigatório para seguros!)
      const sellerRes = await client.query<{ id: string; profile_id: string }>(
        `SELECT s.id, s.profile_id
         FROM public.sellers s
         LEFT JOIN public.leads l ON l.assigned_seller_id = s.id AND l.created_at > NOW() - INTERVAL '30 days'
         WHERE s.active = TRUE
           AND ($1 = FALSE OR (s.susep_verified = TRUE AND (s.susep_valid_until IS NULL OR s.susep_valid_until >= CURRENT_DATE)))
         GROUP BY s.id, s.profile_id, s.lead_distribution_weight
         ORDER BY (COUNT(l.id)::float / GREATEST(s.lead_distribution_weight, 1)) ASC
         LIMIT 1`,
        [category.requires_susep_broker]
      );
      const assignedSeller = sellerRes.rows[0] ?? null;

      // 5. Deduplicação de leads (evita duplicidade por email/telefone + categoria nos últimos 30 dias)
      const dedupKey = `${d.email}|${category.slug}`;
      const existingLead = await client.query<{ id: string; stage: string }>(
        `SELECT id, stage FROM public.leads
         WHERE dedup_key = $1
           AND stage NOT IN ('venda_efetivada', 'perdido', 'pos_venda')
           AND created_at > NOW() - INTERVAL '30 days'
         ORDER BY created_at DESC LIMIT 1`,
        [dedupKey]
      );

      let leadId: string;
      let deduplicated = false;
      if (existingLead.rows[0]) {
        leadId = existingLead.rows[0].id;
        deduplicated = true;
        await client.query(
          `UPDATE public.leads
           SET stage = CASE WHEN stage IN ('novo_lead','primeiro_contato','qualificacao') THEN 'cotacao_solicitada' ELSE stage END,
               product_id = COALESCE($2, product_id),
               partner_id = COALESCE($3, partner_id),
               estimated_value_cents = GREATEST(estimated_value_cents, $4),
               updated_at = NOW()
           WHERE id = $1`,
          [leadId, product?.id ?? null, product?.partner_id ?? null, Math.round(d.estimatedValueReais * 100)]
        );
      } else {
        // Vincular campanha por UTM se existir
        let campaignId: string | null = null;
        if (d.utmCampaign) {
          const camp = await client.query<{ id: string }>(
            `SELECT id FROM public.campaigns WHERE utm_campaign = $1 AND active = TRUE LIMIT 1`,
            [d.utmCampaign]
          );
          campaignId = camp.rows[0]?.id ?? null;
        }

        const newLead = await client.query<{ id: string }>(
          `INSERT INTO public.leads
           (organization_id, customer_id, product_category_id, product_id, partner_id, assigned_seller_id, campaign_id, dedup_key, full_name, email, phone, cpf_cnpj, stage, priority, estimated_value_cents, source_channel, utm_source, utm_medium, utm_campaign, referral_code_used, is_demo)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'cotacao_solicitada','alta',$13,$14,$15,$16,$17,$18,$19)
           RETURNING id`,
          [
            orgId,
            customerId,
            category.id,
            product?.id ?? null,
            product?.partner_id ?? null,
            assignedSeller?.id ?? null,
            campaignId,
            dedupKey,
            d.fullName,
            d.email,
            d.phone,
            d.cpfCnpj || null,
            Math.round(d.estimatedValueReais * 100),
            d.sourceChannel,
            d.utmSource ?? null,
            d.utmMedium ?? null,
            d.utmCampaign ?? null,
            d.referralCodeUsed ?? null,
            d.isDemo,
          ]
        );
        leadId = newLead.rows[0].id;

        if (assignedSeller) {
          await client.query(
            `INSERT INTO public.lead_assignments (lead_id, seller_id, distribution_rule, notes, active)
             VALUES ($1, $2, 'weighted_round_robin', $3, TRUE)`,
            [
              leadId,
              assignedSeller.id,
              category.requires_susep_broker
                ? 'Distribuído automaticamente para corretor habilitado SUSEP'
                : 'Distribuído automaticamente por carga ponderada',
            ]
          );
        }
      }

      // 6. Criar solicitação de cotação com protocolo único
      const protocolNumber = `PROT-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
      const modality = product?.quoting_modality ?? 'manual_assisted';
      const quoteRes = await client.query<{ id: string }>(
        `INSERT INTO public.quote_requests
         (organization_id, protocol_number, lead_id, customer_id, product_category_id, product_id, partner_id, assigned_broker_profile_id, quoting_modality, form_data, status, is_demo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'awaiting_partner',$11)
         RETURNING id`,
        [
          orgId,
          protocolNumber,
          leadId,
          customerId,
          category.id,
          product?.id ?? null,
          product?.partner_id ?? null,
          category.requires_susep_broker ? assignedSeller?.profile_id ?? null : null,
          modality,
          JSON.stringify(d.formData),
          d.isDemo,
        ]
      );
      const quoteRequestId = quoteRes.rows[0].id;

      // 7. Consentimento LGPD de compartilhamento com parceiros
      await recordConsent(client, {
        profileId: session?.userId ?? null,
        customerId,
        consentType: 'data_sharing_partners',
        granted: true,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      // 8. Motor Central Multi-Provedor (consultas simultâneas para APIs ativas + redirecionamento + manual assistido)
      const multiDispatch = await executeMultiProviderQuote(client, {
        organizationId: orgId,
        quoteRequestId,
        protocolNumber,
        categoryId: category.id,
        categorySlug: category.slug,
        segment: category.segment as 'seguros' | 'consorcios' | 'solucoes_financeiras',
        requiresSusepBroker: category.requires_susep_broker,
        assignedBrokerProfileId: category.requires_susep_broker ? assignedSeller?.profile_id ?? null : null,
        selectedProductId: d.productId ?? null,
        payload: { category: category.slug, ...d.formData },
        isDemo: d.isDemo,
      });

      const dispatch = {
        executed: multiDispatch.executedCount > 0,
        mode: multiDispatch.primaryMode,
        redirectUrl: multiDispatch.redirectUrl,
        message: multiDispatch.message,
        executedCount: multiDispatch.executedCount,
        automatedProposalsCount: multiDispatch.automatedProposalsCount,
        providers: multiDispatch.providers,
      };

      // Notificar cliente se autenticado e notificar consultor atribuído
      if (session?.userId) {
        await sendConsentAwareNotification(client, {
          recipientProfileId: session.userId,
          organizationId: orgId,
          eventType: 'quote_received',
          title: `Cotação ${protocolNumber} recebida`,
          body: `Sua solicitação de ${category.name} foi registrada (${dispatch.mode}). Acompanhe o andamento no Meu Painel de Proteção.`,
          linkUrl: '/cliente',
          requestedChannels: ['in_app', 'email', 'whatsapp'],
          dedupKeyBase: `quote:${quoteRequestId}:customer`,
          isDemo: d.isDemo,
        });
      }
      if (assignedSeller?.profile_id) {
        await sendConsentAwareNotification(client, {
          recipientProfileId: assignedSeller.profile_id,
          organizationId: orgId,
          eventType: 'new_lead_assigned',
          title: `Nova cotação ${protocolNumber} — ${category.name}`,
          body: `Cliente ${d.fullName} solicitou cotação. Lead ${deduplicated ? 'atualizado (deduplicado)' : 'criado'} no CRM.`,
          linkUrl: '/vendedor',
          requestedChannels: ['in_app'],
          dedupKeyBase: `quote:${quoteRequestId}:seller`,
          isDemo: d.isDemo,
        });
      }

      await recordAuditLog(client, {
        actorProfileId: session?.userId ?? null,
        actorRole: session?.role ?? 'anonymous',
        organizationId: orgId,
        partnerId: product?.partner_id ?? null,
        action: 'quote.created',
        entityType: 'quote_request',
        entityId: quoteRequestId,
        newState: {
          protocolNumber,
          category: category.slug,
          modality: dispatch.mode,
          providersConsulted: dispatch.executedCount,
          automatedProposalsCount: dispatch.automatedProposalsCount,
          deduplicated,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return {
        quoteRequestId,
        protocolNumber,
        leadId,
        deduplicated,
        categoryName: category.name,
        requiresSusepBroker: category.requires_susep_broker,
        dispatch,
      };
    });

    if ('error' in result) {
      metric('quotes.created', 1, { outcome: 'rejected' });
      return NextResponse.json({ error: result.error }, { status: result.errorStatus });
    }

    metric('quotes.created', 1, { outcome: 'success', modality: result.dispatch.mode });
    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (err) {
    metric('quotes.created', 1, { outcome: 'error' });
    console.error('[api/quotes POST]', err);
    return NextResponse.json({ error: 'Erro interno ao registrar cotação.' }, { status: 500 });
  } finally {
    metric('quotes.duration_ms', performance.now() - startedAt);
  }
}
