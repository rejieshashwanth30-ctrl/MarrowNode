import { NextResponse } from 'next/server';
import { getOrCreateCurrentProfile, requireAuth } from '@/lib/auth';
import { ensureMarrowNodeSchema } from '@/lib/db/init';
import { getSafeErrorResponse } from '@/lib/errors';
import { prisma } from '@/lib/prisma';
import { getUserRepositoryAccessSnapshot } from '@/lib/payments/entitlements';

export const dynamic = 'force-dynamic';

/**
 * GET /api/payments
 * Returns the authenticated user's authoritative entitlement, 5 repository slots,
 * and sanitized Razorpay checkout transaction history.
 */
export async function GET() {
  try {
    await ensureMarrowNodeSchema();
    const supabaseUser = await requireAuth();
    const profile = await getOrCreateCurrentProfile(supabaseUser);

    const [accessSnapshot, payments] = await Promise.all([
      getUserRepositoryAccessSnapshot(profile.id),
      prisma.paymentOrder.findMany({
        where: { userId: profile.id },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          id: true,
          orderId: true,
          receipt: true,
          amount: true,
          currency: true,
          planId: true,
          planName: true,
          paymentType: true,
          status: true,
          verificationStatus: true,
          entitlementGranted: true,
          razorpayPaymentId: true,
          failureReason: true,
          paidAt: true,
          verifiedAt: true,
          createdAt: true,
        },
      }),
    ]);

    return NextResponse.json({
      success: true,
      entitlement: accessSnapshot.entitlement,
      slots: accessSnapshot.slots,
      payments,
    });
  } catch (error) {
    const safe = getSafeErrorResponse(error, 'Failed to load payment history.', 'payments.GET');
    return NextResponse.json({ error: safe.message }, { status: safe.statusCode });
  }
}
