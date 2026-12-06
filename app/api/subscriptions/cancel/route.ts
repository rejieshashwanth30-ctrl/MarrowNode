import { NextResponse } from 'next/server';
import { AuthError, getOrCreateCurrentProfile, requireAuth } from '@/lib/auth';
import { ensureMarrowNodeSchema } from '@/lib/db/init';
import { prisma } from '@/lib/prisma';
import { getUserRepoEntitlements, logEntitlementAuditEvent } from '@/lib/payments/entitlements';
import { cancelSubscriptionOnGateway, classifyRazorpayError } from '@/lib/payments/razorpay';

export const dynamic = 'force-dynamic';

/**
 * POST /api/subscriptions/cancel
 * Cancels the authenticated user's active monthly subscription at the end of the current paid period.
 * Access stays active until `currentPeriodEnd`, after which excess repos freeze automatically (never deleted).
 */
export async function POST() {
  try {
    await ensureMarrowNodeSchema();
    const supabaseUser = await requireAuth();
    const profile = await getOrCreateCurrentProfile(supabaseUser);

    if (!profile.subscriptionId || profile.subscriptionStatus === 'none') {
      return NextResponse.json(
        { error: 'No active monthly subscription found on your account.' },
        { status: 400 }
      );
    }

    const cancelled = await cancelSubscriptionOnGateway(profile.subscriptionId, true);
    const periodEnd = cancelled.current_end
      ? new Date(cancelled.current_end * 1000)
      : profile.currentPeriodEnd;

    const now = new Date();
    await prisma.user.update({
      where: { id: profile.id },
      data: {
        subscriptionStatus: 'canceled',
        cancelAtPeriodEnd: Boolean(periodEnd && periodEnd > now),
        cancelledAt: profile.cancelledAt || now,
        ...(periodEnd ? { currentPeriodEnd: periodEnd } : {}),
      },
    });

    await logEntitlementAuditEvent({
      userId: profile.id,
      eventType: 'SUBSCRIPTION_CANCELLED',
      planTier: profile.planTier,
      metadata: {
        subscriptionId: profile.subscriptionId,
        currentPeriodEnd: periodEnd ? periodEnd.toISOString() : null,
      },
    });

    const snapshot = await getUserRepoEntitlements(profile.id);
    return NextResponse.json({
      success: true,
      message: periodEnd
        ? `Your subscription is cancelled and will remain active until ${periodEnd.toLocaleDateString()}.`
        : 'Your subscription is cancelled.',
      entitlement: snapshot.entitlement,
      slots: snapshot.slots,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const classified = classifyRazorpayError(error);
    return NextResponse.json({ error: classified.message }, { status: classified.statusCode });
  }
}
