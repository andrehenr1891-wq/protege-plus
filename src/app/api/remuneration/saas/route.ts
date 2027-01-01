import { NextResponse } from 'next/server';
import { z } from 'zod';
import { databaseUnavailablePayload, isDatabaseConfigured, withRlsContext } from '@/lib/db';
import { extractRequestMeta, getCurrentSession, hasPermission, toRlsContext } from '@/lib/auth';
import { recordFinancialAuditLog } from '@/lib/revenue/audit';

const createPlanSchema = z.object({
  action: z.literal('create_plan'),
  name: z.string().min(2).max(120),
  slug: z.string().min(2).max(80).regex(/^[a-z0-9-]+$/),
  internalDescription: z.string().max(1000).default(''),
  monthlyPriceReais: z.coerce.number().min(0),
  annualPriceReais: z.coerce.number().min(0),
  trialDays: z.coerce.number().int().min(0).max(365).default(14),
  maxUsers: z.coerce.number().int().min(1).default(5),
  maxQuotesMonthly: z.coerce.number().int().min(0).default(500),
  maxPartners: z.coerce.number().int().min(0).default(20),
  maxStorageMb: z.coerce.number().int().min(10).default(2048),
  additionalResources: z.array(z.string()).default([]),
  features: z.array(z.object({ key: z.string(), label: z.string(), included: z.boolean(), limitValue: z.string().optional() })).default([]),
  status: z.enum(['draft', 'active', 'archived']).default('draft'),
  launchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  isCustom: z.boolean().default(false),
});

const duplicatePlanSchema = z.object({
  action: z.literal('duplicate_plan'),
  sourcePlanId: z.string().uuid(),
  newName: z.string().min(2).max(120),
  newSlug: z.string().min(2).max(80).regex(/^[a-z0-9-]+$/),
});

const createCouponSchema = z.object({
  action: z.literal('create_coupon'),
  code: z.string().min(3).max(40).regex(/^[A-Z0-9_-]+$/),
  description: z.string().max(300).optional().nullable(),
  discountType: z.enum(['percentage', 'fixed_cents']),
  discountValue: z.coerce.number().positive(),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  maxRedemptions: z.coerce.number().int().positive().optional().nullable(),
});

const createSubscriptionSchema = z.object({
  action: z.literal('create_subscription'),
  subscriberOrganizationName: z.string().min(2).max(180),
  subscriberCnpj: z.string().max(24).optional().nullable(),
  subscriberEmail: z.string().email(),
  planId: z.string().uuid(),
  couponCode: z.string().max(40).optional().nullable(),
  billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
  gatewayProvider: z.enum(['none', 'stripe', 'mercado_pago']).default('none'),
  startTrial: z.boolean().default(true),
});

const postSchema = z.discriminatedUnion('action', [
  createPlanSchema,
  duplicatePlanSchema,
  createCouponSchema,
  createSubscriptionSchema,
]);

const patchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_plan'),
    planId: z.string().uuid(),
    name: z.string().min(2).max(120).optional(),
    internalDescription: z.string().max(1000).optional(),
    monthlyPriceReais: z.coerce.number().min(0).optional(),
    annualPriceReais: z.coerce.number().min(0).optional(),
    trialDays: z.coerce.number().int().min(0).max(365).optional(),
    maxUsers: z.coerce.number().int().min(1).optional(),
    maxQuotesMonthly: z.coerce.number().int().min(0).optional(),
    maxPartners: z.coerce.number().int().min(0).optional(),
    maxStorageMb: z.coerce.number().int().min(10).optional(),
    status: z.enum(['draft', 'active', 'archived']).optional(),
    launchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  }),
  z.object({
    action: z.literal('update_subscription'),
    subscriptionId: z.string().uuid(),
    status: z.enum(['trialing', 'active', 'past_due', 'suspended', 'cancelled']).optional(),
    autoRenew: z.boolean().optional(),
    usageUsers: z.coerce.number().int().min(0).optional(),
    usageQuotesMonth: z.coerce.number().int().min(0).optional(),
    usagePartners: z.coerce.number().int().min(0).optional(),
    usageStorageMb: z.coerce.number().int().min(0).optional(),
    reason: z.string().min(3).max(400),
  }),
  z.object({
    action: z.literal('set_publication_mode'),
    publicationMode: z.enum(['in_preparation', 'admin_only', 'invited_clients', 'published']),
    reason: z.string().min(3).max(400),
  }),
]);

export async function GET() {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  // ESTRITAMENTE PRIVADO — nunca acessível a público, cliente, parceiro ou vendedor!
  if (!hasPermission(session, 'saas_plans.manage') && session.role !== 'finance') {
    return NextResponse.json(
      { error: 'Módulo privado PLANOS E ASSINATURAS restrito à administração autorizada.' },
      { status: 403 }
    );
  }

  try {
    const data = await withRlsContext(toRlsContext(session), async (client) => {
      const settings = await client.query(
        `SELECT saas_publication_mode, payment_gateway_provider FROM public.monetization_settings WHERE organization_id = $1 LIMIT 1`,
        [session.organizationId]
      );
      const plans = await client.query(
        `SELECT * FROM public.subscription_plans WHERE organization_id = $1 ORDER BY sort_order ASC, created_at ASC`,
        [session.organizationId]
      );
      const features = await client.query(
        `SELECT * FROM public.subscription_features WHERE organization_id = $1 ORDER BY plan_id, feature_key`,
        [session.organizationId]
      );
      const coupons = await client.query(
        `SELECT * FROM public.subscription_coupons WHERE organization_id = $1 ORDER BY created_at DESC`,
        [session.organizationId]
      );
      const subscriptions = await client.query(
        `SELECT s.*, sp.name AS plan_name, sp.slug AS plan_slug,
                sp.max_users, sp.max_quotes_monthly, sp.max_partners, sp.max_storage_mb
         FROM public.subscriptions s
         JOIN public.subscription_plans sp ON sp.id = s.plan_id
         WHERE s.organization_id = $1
         ORDER BY s.created_at DESC`,
        [session.organizationId]
      );
      const payments = await client.query(
        `SELECT sp.*, s.subscriber_organization_name, s.subscriber_email
         FROM public.subscription_payments sp
         JOIN public.subscriptions s ON s.id = sp.subscription_id
         WHERE sp.organization_id = $1
         ORDER BY sp.created_at DESC LIMIT 80`,
        [session.organizationId]
      );
      const billingEvents = await client.query(
        `SELECT id, gateway_provider, external_event_id, event_type, signature_valid, processed, processing_notes, received_at
         FROM public.billing_events
         WHERE organization_id = $1 OR organization_id IS NULL
         ORDER BY received_at DESC LIMIT 40`,
        [session.organizationId]
      );

      // Métricas reais de receita recorrente (MRR / ARR / inadimplência)
      let mrrCents = 0;
      let activeSubs = 0;
      let trialingSubs = 0;
      let pastDueSubs = 0;
      for (const s of subscriptions.rows) {
        if (s.status === 'active') {
          activeSubs++;
          const amt = Number(s.effective_amount_cents || 0);
          mrrCents += s.billing_cycle === 'annual' ? Math.round(amt / 12) : amt;
        } else if (s.status === 'trialing') {
          trialingSubs++;
        } else if (s.status === 'past_due') {
          pastDueSubs++;
        }
      }

      const stripeConfigured = Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET);
      const mpConfigured = Boolean(process.env.MERCADO_PAGO_ACCESS_TOKEN && process.env.MERCADO_PAGO_WEBHOOK_SECRET);

      return {
        publicationMode: settings.rows[0]?.saas_publication_mode || 'in_preparation',
        gateways: {
          stripeConfigured,
          mercadoPagoConfigured: mpConfigured,
          liveBillingBlockedUntilConfigured: !stripeConfigured && !mpConfigured,
        },
        metrics: {
          mrrCents,
          arrCents: mrrCents * 12,
          activeSubs,
          trialingSubs,
          pastDueSubs,
          totalPlans: plans.rows.length,
        },
        plans: plans.rows,
        features: features.rows,
        coupons: coupons.rows,
        subscriptions: subscriptions.rows,
        payments: payments.rows,
        billingEvents: billingEvents.rows,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    console.error('[api/remuneration/saas GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar módulo de Planos SaaS.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'saas_plans.manage')) {
    return NextResponse.json({ error: 'Apenas Superadministrador/Administrador pode gerenciar Planos SaaS.' }, { status: 403 });
  }

  try {
    const parsed = postSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    const outcome = await withRlsContext(toRlsContext(session), async (client) => {
      if (d.action === 'create_plan') {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO public.subscription_plans
           (organization_id, name, slug, internal_description, monthly_price_cents, annual_price_cents,
            trial_days, max_users, max_quotes_monthly, max_partners, max_storage_mb, additional_resources,
            status, launch_date, is_custom, created_by_profile_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14::date,$15,$16)
           RETURNING id`,
          [
            session.organizationId,
            d.name,
            d.slug,
            d.internalDescription,
            Math.round(d.monthlyPriceReais * 100),
            Math.round(d.annualPriceReais * 100),
            d.trialDays,
            d.maxUsers,
            d.maxQuotesMonthly,
            d.maxPartners,
            d.maxStorageMb,
            JSON.stringify(d.additionalResources),
            d.status,
            d.launchDate ?? null,
            d.isCustom,
            session.userId,
          ]
        );
        const planId = ins.rows[0].id;
        for (const f of d.features) {
          await client.query(
            `INSERT INTO public.subscription_features (plan_id, organization_id, feature_key, feature_label, is_included, limit_value)
             VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (plan_id, feature_key) DO NOTHING`,
            [planId, session.organizationId, f.key, f.label, f.included, f.limitValue ?? null]
          );
        }
        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'saas_plan.created',
          entityType: 'subscription_plan',
          entityId: planId,
          newState: { name: d.name, slug: d.slug, status: d.status },
          reason: 'Criação de plano SaaS privado',
          ipAddress: meta.ipAddress,
        });
        return { id: planId, httpStatus: 201 };
      }

      if (d.action === 'duplicate_plan') {
        const src = (
          await client.query(`SELECT * FROM public.subscription_plans WHERE id = $1 AND organization_id = $2 LIMIT 1`, [
            d.sourcePlanId,
            session.organizationId,
          ])
        ).rows[0];
        if (!src) return { error: 'Plano de origem não encontrado.', httpStatus: 404 };

        const ins = await client.query<{ id: string }>(
          `INSERT INTO public.subscription_plans
           (organization_id, name, slug, internal_description, monthly_price_cents, annual_price_cents,
            trial_days, max_users, max_quotes_monthly, max_partners, max_storage_mb, additional_resources,
            status, is_custom, created_by_profile_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,'draft',$13,$14)
           RETURNING id`,
          [
            session.organizationId,
            d.newName,
            d.newSlug,
            src.internal_description,
            src.monthly_price_cents,
            src.annual_price_cents,
            src.trial_days,
            src.max_users,
            src.max_quotes_monthly,
            src.max_partners,
            src.max_storage_mb,
            JSON.stringify(src.additional_resources || []),
            src.is_custom,
            session.userId,
          ]
        );
        const newPlanId = ins.rows[0].id;
        await client.query(
          `INSERT INTO public.subscription_features (plan_id, organization_id, feature_key, feature_label, is_included, limit_value)
           SELECT $1, organization_id, feature_key, feature_label, is_included, limit_value
           FROM public.subscription_features WHERE plan_id = $2`,
          [newPlanId, src.id]
        );
        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'saas_plan.duplicated',
          entityType: 'subscription_plan',
          entityId: newPlanId,
          newState: { sourcePlanId: src.id, newName: d.newName, newSlug: d.newSlug },
          reason: 'Duplicação de plano SaaS',
          ipAddress: meta.ipAddress,
        });
        return { id: newPlanId, httpStatus: 201 };
      }

      if (d.action === 'create_coupon') {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO public.subscription_coupons
           (organization_id, code, description, discount_type, discount_value, valid_until, max_redemptions)
           VALUES ($1,$2,$3,$4,$5,$6::date,$7)
           RETURNING id`,
          [
            session.organizationId,
            d.code.toUpperCase(),
            d.description ?? null,
            d.discountType,
            d.discountValue,
            d.validUntil ?? null,
            d.maxRedemptions ?? null,
          ]
        );
        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'saas_coupon.created',
          entityType: 'subscription_coupon',
          entityId: ins.rows[0].id,
          newState: { code: d.code.toUpperCase(), discountType: d.discountType, discountValue: d.discountValue },
          reason: 'Criação de cupom de assinatura SaaS',
          ipAddress: meta.ipAddress,
        });
        return { id: ins.rows[0].id, httpStatus: 201 };
      }

      // create_subscription
      const plan = (
        await client.query(`SELECT * FROM public.subscription_plans WHERE id = $1 AND organization_id = $2 LIMIT 1`, [
          d.planId,
          session.organizationId,
        ])
      ).rows[0];
      if (!plan) return { error: 'Plano SaaS não encontrado.', httpStatus: 404 };

      const basePrice = Number(d.billingCycle === 'annual' ? plan.annual_price_cents : plan.monthly_price_cents);
      let discountCents = 0;
      let couponId: string | null = null;
      if (d.couponCode) {
        const cpn = (
          await client.query(
            `SELECT * FROM public.subscription_coupons
             WHERE organization_id = $1 AND code = $2 AND active = TRUE
               AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)
               AND (max_redemptions IS NULL OR redemptions_count < max_redemptions)
             LIMIT 1`,
            [session.organizationId, d.couponCode.toUpperCase()]
          )
        ).rows[0];
        if (!cpn) return { error: 'Cupom inválido, expirado ou esgotado.', httpStatus: 400 };
        couponId = cpn.id;
        discountCents =
          cpn.discount_type === 'percentage'
            ? Math.round((basePrice * Number(cpn.discount_value)) / 100)
            : Math.min(basePrice, Math.round(Number(cpn.discount_value)));
        await client.query(`UPDATE public.subscription_coupons SET redemptions_count = redemptions_count + 1 WHERE id = $1`, [
          cpn.id,
        ]);
      }

      const effectiveAmount = Math.max(0, basePrice - discountCents);
      const trialDays = d.startTrial ? Number(plan.trial_days || 0) : 0;
      const initialStatus = trialDays > 0 ? 'trialing' : 'active';
      const periodDays = d.billingCycle === 'annual' ? 365 : 30;

      const subIns = await client.query<{ id: string }>(
        `INSERT INTO public.subscriptions
         (organization_id, subscriber_organization_name, subscriber_cnpj, subscriber_email,
          plan_id, coupon_id, billing_cycle, discount_cents, effective_amount_cents, status,
          gateway_provider, trial_ends_at, current_period_start, current_period_end)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
                 CASE WHEN $12 > 0 THEN NOW() + ($12 || ' days')::interval ELSE NULL END,
                 NOW(), NOW() + ($13 || ' days')::interval)
         RETURNING id`,
        [
          session.organizationId,
          d.subscriberOrganizationName,
          d.subscriberCnpj ?? null,
          d.subscriberEmail.toLowerCase(),
          plan.id,
          couponId,
          d.billingCycle,
          discountCents,
          effectiveAmount,
          initialStatus,
          d.gatewayProvider,
          trialDays,
          periodDays,
        ]
      );
      const subId = subIns.rows[0].id;

      // Não ativa cobrança real sem credenciais do gateway (status honesto 'awaiting_gateway')
      const gatewayReady =
        (d.gatewayProvider === 'stripe' && Boolean(process.env.STRIPE_SECRET_KEY)) ||
        (d.gatewayProvider === 'mercado_pago' && Boolean(process.env.MERCADO_PAGO_ACCESS_TOKEN));

      await client.query(
        `INSERT INTO public.subscription_payments
         (organization_id, subscription_id, amount_cents, billing_cycle, status, gateway_provider, due_date)
         VALUES ($1,$2,$3,$4,$5,$6,CURRENT_DATE + $7::int)`,
        [
          session.organizationId,
          subId,
          effectiveAmount,
          d.billingCycle,
          gatewayReady ? 'pending' : 'awaiting_gateway',
          d.gatewayProvider,
          trialDays,
        ]
      );

      await recordFinancialAuditLog(client, {
        organizationId: session.organizationId,
        actorProfileId: session.userId,
        actorRole: session.role,
        action: 'saas_subscription.created',
        entityType: 'subscription',
        entityId: subId,
        newState: {
          subscriber: d.subscriberOrganizationName,
          planSlug: plan.slug,
          effectiveAmountCents: effectiveAmount,
          status: initialStatus,
          gatewayReady,
        },
        reason: 'Cadastro de assinante SaaS no ambiente privado',
        ipAddress: meta.ipAddress,
      });

      return { id: subId, status: initialStatus, effectiveAmountCents: effectiveAmount, gatewayReady, httpStatus: 201 };
    });

    if ('error' in outcome && outcome.error) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.httpStatus });
    }
    return NextResponse.json({ ok: true, ...outcome }, { status: outcome.httpStatus });
  } catch (err) {
    console.error('[api/remuneration/saas POST]', err);
    return NextResponse.json({ error: 'Erro ao salvar plano, cupom ou assinatura SaaS.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(databaseUnavailablePayload(), { status: 503 });
  }
  const session = await getCurrentSession();
  if (!session) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  if (!hasPermission(session, 'saas_plans.manage')) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  try {
    const parsed = patchSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, { status: 400 });
    }
    const d = parsed.data;
    const meta = extractRequestMeta(request);

    await withRlsContext(toRlsContext(session), async (client) => {
      if (d.action === 'update_plan') {
        await client.query(
          `UPDATE public.subscription_plans
           SET name = COALESCE($2, name),
               internal_description = COALESCE($3, internal_description),
               monthly_price_cents = COALESCE($4, monthly_price_cents),
               annual_price_cents = COALESCE($5, annual_price_cents),
               trial_days = COALESCE($6, trial_days),
               max_users = COALESCE($7, max_users),
               max_quotes_monthly = COALESCE($8, max_quotes_monthly),
               max_partners = COALESCE($9, max_partners),
               max_storage_mb = COALESCE($10, max_storage_mb),
               status = COALESCE($11, status),
               launch_date = COALESCE($12::date, launch_date)
           WHERE id = $1 AND organization_id = $13`,
          [
            d.planId,
            d.name ?? null,
            d.internalDescription ?? null,
            d.monthlyPriceReais !== undefined ? Math.round(d.monthlyPriceReais * 100) : null,
            d.annualPriceReais !== undefined ? Math.round(d.annualPriceReais * 100) : null,
            d.trialDays ?? null,
            d.maxUsers ?? null,
            d.maxQuotesMonthly ?? null,
            d.maxPartners ?? null,
            d.maxStorageMb ?? null,
            d.status ?? null,
            d.launchDate ?? null,
            session.organizationId,
          ]
        );
        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'saas_plan.updated',
          entityType: 'subscription_plan',
          entityId: d.planId,
          newState: d,
          reason: 'Atualização de plano SaaS privado',
          ipAddress: meta.ipAddress,
        });
      } else if (d.action === 'update_subscription') {
        const prev = (await client.query(`SELECT status FROM public.subscriptions WHERE id = $1`, [d.subscriptionId])).rows[0];
        await client.query(
          `UPDATE public.subscriptions
           SET status = COALESCE($2, status),
               auto_renew = COALESCE($3, auto_renew),
               usage_users = COALESCE($4, usage_users),
               usage_quotes_month = COALESCE($5, usage_quotes_month),
               usage_partners = COALESCE($6, usage_partners),
               usage_storage_mb = COALESCE($7, usage_storage_mb),
               cancelled_at = CASE WHEN $2 = 'cancelled' THEN NOW() ELSE cancelled_at END,
               cancellation_reason = CASE WHEN $2 = 'cancelled' THEN $8 ELSE cancellation_reason END
           WHERE id = $1 AND organization_id = $9`,
          [
            d.subscriptionId,
            d.status ?? null,
            d.autoRenew ?? null,
            d.usageUsers ?? null,
            d.usageQuotesMonth ?? null,
            d.usagePartners ?? null,
            d.usageStorageMb ?? null,
            d.reason,
            session.organizationId,
          ]
        );
        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'saas_subscription.updated',
          entityType: 'subscription',
          entityId: d.subscriptionId,
          previousState: prev ?? null,
          newState: d,
          reason: d.reason,
          ipAddress: meta.ipAddress,
        });
      } else {
        await client.query(
          `UPDATE public.monetization_settings SET saas_publication_mode = $2, updated_by_profile_id = $3 WHERE organization_id = $1`,
          [session.organizationId, d.publicationMode, session.userId]
        );
        await recordFinancialAuditLog(client, {
          organizationId: session.organizationId,
          actorProfileId: session.userId,
          actorRole: session.role,
          action: 'saas_publication_mode.updated',
          entityType: 'monetization_settings',
          entityId: session.organizationId,
          newState: { publicationMode: d.publicationMode },
          reason: d.reason,
          ipAddress: meta.ipAddress,
        });
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[api/remuneration/saas PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar configuração SaaS.' }, { status: 500 });
  }
}
