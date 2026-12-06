import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser, getOrCreateCurrentProfile } from '@/lib/auth';
import { ensureMarrowNodeSchema } from '@/lib/db/init';
import { prisma } from '@/lib/prisma';
import {
  LIFETIME_PLAN_ID,
  LIFETIME_PRICE_PAISE,
  PREMIUM_CURRENCY,
  buildOrderReceipt,
  classifyRazorpayError,
  CreateOrderRequestSchema,
  createRazorpayClient,
} from '@/lib/payments/razorpay';
import { PRICING_PLANS } from '@/lib/payments/plans';
import { logEntitlementAuditEvent } from '@/lib/payments/entitlements';

export const dynamic = 'force-dynamic';

/**
 * POST /api/create-order
 * Creates a Razorpay One-Time Order via POST https://api.razorpay.com/v1/orders.
 * - `planId === 'lifetime_5'`: ₹999 (99900 paise) one-time Founder Lifetime Deal (up to 5 lifetime repos).
 * - `planId === 'custom'` (or unspecified): preserves existing >= 100 paise (e.g. ₹10) test payment flow.
 */
export async function POST(request: NextRequest) {
  try {
    await ensureMarrowNodeSchema();

    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object') {
      return NextResponse.json(
        { error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    const parsed = CreateOrderRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message || 'Invalid order request.';
      return NextResponse.json({ error: firstIssue }, { status: 400 });
    }

    const { amount, currency, planId, planName } = parsed.data;
    const isLifetimePurchase = planId === LIFETIME_PLAN_ID;

    if (planId === 'starter_monthly' || planId === 'pro_monthly') {
      return NextResponse.json(
        { error: 'Monthly subscriptions must use POST /api/create-subscription.' },
        { status: 400 }
      );
    }

    const supabaseUser = await getCurrentUser();
    const profile = supabaseUser
      ? await getOrCreateCurrentProfile(supabaseUser).catch(() => null)
      : null;

    if (isLifetimePurchase) {
      if (!profile) {
        return NextResponse.json(
          { error: 'Please sign in before purchasing the Founder Lifetime Deal.' },
          { status: 401 }
        );
      }

      if (profile.lifetimeSlotsTotal >= 5) {
        return NextResponse.json(
          {
            error: 'Your account already owns the 5-Repository Founder Lifetime Deal.',
            alreadyLifetime: true,
          },
          { status: 409 }
        );
      }

      if (amount !== LIFETIME_PRICE_PAISE || currency !== PREMIUM_CURRENCY) {
        return NextResponse.json(
          {
            error: `Founder Lifetime Deal is a fixed one-time payment of INR ${PRICING_PLANS.lifetime_5.priceInr} (${LIFETIME_PRICE_PAISE} paise).`,
          },
          { status: 400 }
        );
      }
    }

    const effectiveAmount = isLifetimePurchase ? LIFETIME_PRICE_PAISE : amount;
    const effectiveCurrency = isLifetimePurchase ? PREMIUM_CURRENCY : currency;
    const effectivePlanId = isLifetimePurchase ? LIFETIME_PLAN_ID : planId || 'custom';
    const effectivePlanName = isLifetimePurchase
      ? PRICING_PLANS.lifetime_5.name
      : planName || 'MarrowNode Test Payment';
    const receipt = buildOrderReceipt(parsed.data.receipt);

    const razorpay = createRazorpayClient();

    const order = await razorpay.orders.create({
      amount: effectiveAmount,
      currency: effectiveCurrency,
      receipt,
      notes: {
        source: 'marrownode_web_checkout',
        planId: effectivePlanId,
        planName: effectivePlanName,
        paymentType: 'ONE_TIME',
        ...(profile?.id ? { userId: profile.id } : {}),
      },
    });

    await prisma.paymentOrder.create({
      data: {
        userId: profile?.id || null,
        orderId: order.id,
        receipt: order.receipt || receipt,
        amount: Number(order.amount),
        currency: String(order.currency || effectiveCurrency).toUpperCase(),
        planId: effectivePlanId,
        planName: effectivePlanName,
        paymentType: 'ONE_TIME',
        status: 'created',
        verificationStatus: 'pending',
        entitlementGranted: false,
      },
    });

    if (profile?.id) {
      await logEntitlementAuditEvent({
        userId: profile.id,
        eventType: 'PLAN_SELECTED',
        planTier: effectivePlanId,
        metadata: { amount: Number(order.amount), currency: effectiveCurrency },
      });
      await logEntitlementAuditEvent({
        userId: profile.id,
        eventType: 'CHECKOUT_STARTED',
        planTier: effectivePlanId,
        metadata: { orderId: order.id },
      });
    }

    return NextResponse.json({
      order_id: order.id,
      amount: Number(order.amount),
      currency: String(order.currency || effectiveCurrency).toUpperCase(),
      receipt: order.receipt || receipt,
      planId: effectivePlanId,
      planName: effectivePlanName,
      paymentType: 'ONE_TIME',
    });
  } catch (error) {
    const classified = classifyRazorpayError(error);
    console.error('[MarrowNode Payment] create-order error:', (error as any)?.message || error);
    return NextResponse.json(
      { error: classified.message },
      { status: classified.statusCode }
    );
  }
}
