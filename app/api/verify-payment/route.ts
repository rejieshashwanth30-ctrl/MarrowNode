import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser, getOrCreateCurrentProfile } from '@/lib/auth';
import { VerifyPaymentRequestSchema } from '@/lib/payments/razorpay';
import {
  PaymentVerificationError,
  getUserRepositoryAccessSnapshot,
  verifyAndFinalizeCheckoutPayment,
} from '@/lib/payments/entitlements';

export const dynamic = 'force-dynamic';

/**
 * POST /api/verify-payment
 * Verifies Razorpay Checkout signature (HMAC-SHA256), validates user ownership & amount
 * against Razorpay Gateway + DB order, and atomically grants permanent Premium (5 repos).
 */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object') {
      return NextResponse.json(
        {
          verified: false,
          error: 'Invalid JSON request body.',
        },
        { status: 400 }
      );
    }

    const parsed = VerifyPaymentRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstIssue =
        parsed.error.issues[0]?.message ||
        'Missing required payment verification fields.';
      return NextResponse.json(
        {
          verified: false,
          error: firstIssue,
        },
        { status: 400 }
      );
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;
    const supabaseUser = await getCurrentUser();
    const profile = supabaseUser
      ? await getOrCreateCurrentProfile(supabaseUser).catch(() => null)
      : null;

    const result = await verifyAndFinalizeCheckoutPayment({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      authenticatedUserId: profile?.id || null,
    });

    const accessSnapshot =
      profile?.id ? await getUserRepositoryAccessSnapshot(profile.id) : null;

    return NextResponse.json({
      verified: true,
      success: true,
      order_id: result.order.orderId,
      payment_id: result.order.razorpayPaymentId || razorpay_payment_id,
      status: result.order.status,
      verificationStatus: result.order.verificationStatus,
      premiumUnlocked: result.premiumUnlocked,
      entitlement: accessSnapshot?.entitlement || null,
      slots: accessSnapshot?.slots || null,
    });
  } catch (error) {
    if (error instanceof PaymentVerificationError) {
      return NextResponse.json(
        {
          verified: false,
          code: error.code,
          error: error.message,
        },
        { status: error.statusCode }
      );
    }

    console.error('[MarrowNode Payment] verify-payment error:', (error as any)?.message || error);
    return NextResponse.json(
      {
        verified: false,
        error: 'Unable to verify payment signature right now. Please try again.',
      },
      { status: 500 }
    );
  }
}
