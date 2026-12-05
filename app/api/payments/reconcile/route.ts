import { NextResponse, type NextRequest } from 'next/server';
import { getOrCreateCurrentProfile, requireAuth } from '@/lib/auth';
import { getSafeErrorResponse } from '@/lib/errors';
import {
  PaymentVerificationError,
  reconcilePendingPaymentsForUser,
} from '@/lib/payments/entitlements';

export const dynamic = 'force-dynamic';

/**
 * POST /api/payments/reconcile
 * Recovers paid Premium entitlements if Razorpay payment succeeded while the frontend callback failed
 * or before webhook delivery completed. Queries Razorpay Orders API directly on the server.
 */
export async function POST(request: NextRequest) {
  try {
    const supabaseUser = await requireAuth();
    const profile = await getOrCreateCurrentProfile(supabaseUser);

    const body = await request.json().catch(() => ({}));
    const orderId =
      typeof body?.orderId === 'string' && body.orderId.trim()
        ? body.orderId.trim()
        : null;

    const result = await reconcilePendingPaymentsForUser({
      userId: profile.id,
      orderId,
    });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error) {
    if (error instanceof PaymentVerificationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    const safe = getSafeErrorResponse(
      error,
      'Failed to verify payment status.',
      'payments.reconcile.POST'
    );
    return NextResponse.json({ error: safe.message }, { status: safe.statusCode });
  }
}
