import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser, getOrCreateCurrentProfile } from '@/lib/auth';
import { ensureMarrowNodeSchema } from '@/lib/db/init';
import { prisma } from '@/lib/prisma';
import {
  PREMIUM_CURRENCY,
  PREMIUM_PLAN_ID,
  PREMIUM_PLAN_NAME,
  PREMIUM_PRICE_PAISE,
  buildOrderReceipt,
  classifyRazorpayError,
  CreateOrderRequestSchema,
  createRazorpayClient,
} from '@/lib/payments/razorpay';

export const dynamic = 'force-dynamic';

/**
 * POST /api/create-order
 * Creates a Razorpay order via POST https://api.razorpay.com/v1/orders.
 * - For `planId === 'premium'`: requires authentication, prevents duplicate purchase
 *   if already Premium, enforces exact ₹90 (9000 paise) INR one-time amount, and binds userId.
 * - For custom/test payments (`planId !== 'premium'`): keeps >= 100 paise (e.g. ₹10) flow working.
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
    const isPremiumUpgrade = planId === PREMIUM_PLAN_ID;

    const supabaseUser = await getCurrentUser();
    const profile = supabaseUser
      ? await getOrCreateCurrentProfile(supabaseUser).catch(() => null)
      : null;

    if (isPremiumUpgrade) {
      if (!profile) {
        return NextResponse.json(
          { error: 'Please sign in before upgrading to Premium.' },
          { status: 401 }
        );
      }

      if (profile.isPremium) {
        return NextResponse.json(
          {
            error: 'Your account already has active lifetime Premium access (5 repositories unlocked).',
            alreadyPremium: true,
          },
          { status: 409 }
        );
      }

      if (amount !== PREMIUM_PRICE_PAISE || currency !== PREMIUM_CURRENCY) {
        return NextResponse.json(
          { error: 'Premium plan is a fixed one-time payment of INR 90 (9000 paise).' },
          { status: 400 }
        );
      }
    }

    const effectiveAmount = isPremiumUpgrade ? PREMIUM_PRICE_PAISE : amount;
    const effectiveCurrency = isPremiumUpgrade ? PREMIUM_CURRENCY : currency;
    const effectivePlanId = isPremiumUpgrade ? PREMIUM_PLAN_ID : planId || 'custom';
    const effectivePlanName = isPremiumUpgrade
      ? PREMIUM_PLAN_NAME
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
