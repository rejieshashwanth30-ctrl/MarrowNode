import { NextResponse, type NextRequest } from 'next/server';
import { AuthError, getOrCreateCurrentProfile, requireAuth } from '@/lib/auth';
import { getSafeErrorResponse } from '@/lib/errors';
import {
  PaymentVerificationError,
  RepositoryLimitError,
  swapActiveFreeRepository,
} from '@/lib/payments/entitlements';

export const dynamic = 'force-dynamic';

/**
 * POST /api/projects/swap-active
 * Allows a Free / downgraded user to choose which already-connected repository occupies
 * their active free slot (`frozen` <-> `active`) without losing any indexed data.
 */
export async function POST(request: NextRequest) {
  try {
    const supabaseUser = await requireAuth();
    const profile = await getOrCreateCurrentProfile(supabaseUser);

    const body = await request.json().catch(() => null);
    const projectId = typeof body?.projectId === 'string' ? body.projectId.trim() : '';

    if (!projectId) {
      return NextResponse.json({ error: 'Valid projectId is required.' }, { status: 400 });
    }

    const snapshot = await swapActiveFreeRepository(profile.id, projectId);
    return NextResponse.json({
      success: true,
      entitlement: snapshot.entitlement,
      slots: snapshot.slots,
    });
  } catch (error) {
    if (error instanceof RepositoryLimitError) {
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
          upgradeRequired: error.upgradeRequired,
          entitlement: error.entitlement,
        },
        { status: error.statusCode }
      );
    }
    if (error instanceof PaymentVerificationError || error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    const safe = getSafeErrorResponse(
      error,
      'Failed to swap active repository slot.',
      'projects.swap-active.POST'
    );
    return NextResponse.json({ error: safe.message }, { status: safe.statusCode });
  }
}
