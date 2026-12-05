import { NextResponse, type NextRequest } from 'next/server';
import { AuthError, requireAuth, getOrCreateCurrentProfile } from '@/lib/auth';
import { getDeveloperOnboarding } from '@/lib/services/onboarding';
import { RepositoryLimitError, assertProjectUnlocked } from '@/lib/payments/entitlements';

export const dynamic = 'force-dynamic';

/**
 * GET /api/projects/[id]/onboarding
 * Generates or returns cached Developer Onboarding intelligence strictly for the owned project.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const supabaseUser = await requireAuth();
    const profile = await getOrCreateCurrentProfile(supabaseUser);
    await assertProjectUnlocked(profile.id, params.id);
    const forceFresh = request.nextUrl.searchParams.get('fresh') === 'true';
    const onboarding = await getDeveloperOnboarding(params.id, { forceFresh });

    return NextResponse.json({ onboarding });
  } catch (error: any) {
    if (error instanceof RepositoryLimitError || error?.name === 'RepositoryLimitError') {
      return NextResponse.json(
        { error: error.message, code: error.code, upgradeRequired: error.upgradeRequired },
        { status: error.statusCode || 403 }
      );
    }
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('[MarrowNode Onboarding Route Error]:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to load Developer Onboarding intelligence.' },
      { status: 500 }
    );
  }
}

