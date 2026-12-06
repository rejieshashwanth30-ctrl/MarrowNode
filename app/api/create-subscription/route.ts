import { NextResponse, type NextRequest } from 'next/server';
import { AuthError, getOrCreateCurrentProfile, requireAuth } from '@/lib/auth';
import { ensureMarrowNodeSchema } from '@/lib/db/init';
import { prisma } from '@/lib/prisma';
import { PRICING_PLANS } from '@/lib/payments/plans';
import { logEntitlementAuditEvent } from '@/lib/payments/entitlements';
import {
  CreateSubscriptionRequestSchema,
  buildOrderReceipt,
  classifyRazorpayError,
  createRazorpayClient,
  ensureRazorpayMonthlyPlanId,
} from '@/lib/payments/razorpay';

export const dynamic = 'force-dynamic';

/**
 * POST /api/create-subscription
 * Creates a recurring monthly Razorpay Subscription for `starter_monthly` (₹90/mo)
 * or `pro_monthly` (₹279/mo) belonging to the authenticated user.
 */
export async function POST(request: NextRequest) {
  try {
    await ensureMarrowNodeSchema();
    const supabaseUser = await requireAuth();
    const profile = await getOrCreateCurrentProfile(supabaseUser);

    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const parsed = CreateSubscriptionRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid monthly plan selected.' },
        { status: 400 }
      );
    }

    const { planId } = parsed.data;
    const planSpec = PRICING_PLANS[planId];

    if (
      profile.planTier === planId &&
      profile.subscriptionStatus === 'active' &&
      (!profile.currentPeriodEnd || new Date(profile.currentPeriodEnd) > new Date())
    ) {
      return NextResponse.json(
        {
          error: `You are already subscribed to ${planSpec.name}.`,
          alreadySubscribed: true,
        },
        { status: 409 }
      );
    }

    const razorpayPlanId = await ensureRazorpayMonthlyPlanId(planId);
    const razorpay = createRazorpayClient();

    const subscription: any = await razorpay.subscriptions.create({
      plan_id: razorpayPlanId,
      total_count: 120,
      customer_notify: 1,
      notes: {
        source: 'marrownode_web_checkout',
        userId: profile.id,
        planTier: planId,
        planName: planSpec.name,
        repoLimit: String(planSpec.repoLimit),
      },
    });

    const receipt = buildOrderReceipt(`sub_${planId}`);

    await prisma.paymentOrder.create({
      data: {
        userId: profile.id,
        orderId: `sub_${subscription.id}`,
        subscriptionId: String(subscription.id),
        receipt,
        amount: planSpec.pricePaise,
        currency: 'INR',
        planId,
        planName: planSpec.name,
        paymentType: 'RECURRING_MONTHLY',
        status: 'created',
        verificationStatus: 'pending',
        entitlementGranted: false,
      },
    });

    await logEntitlementAuditEvent({
      userId: profile.id,
      eventType: 'PLAN_SELECTED',
      planTier: planId,
      metadata: { amount: planSpec.pricePaise, currency: 'INR' },
    });
    await logEntitlementAuditEvent({
      userId: profile.id,
      eventType: 'CHECKOUT_STARTED',
      planTier: planId,
      metadata: { subscriptionId: String(subscription.id) },
    });

    return NextResponse.json({
      subscription_id: String(subscription.id),
      planId,
      planName: planSpec.name,
      amount: planSpec.pricePaise,
      currency: 'INR',
      paymentType: 'RECURRING_MONTHLY',
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const classified = classifyRazorpayError(error);
    console.error('[MarrowNode Payment] create-subscription error:', (error as any)?.message || error);
    return NextResponse.json(
      { error: classified.message },
      { status: classified.statusCode }
    );
  }
}
