import { NextResponse, type NextRequest } from 'next/server';
import { requireAuth, getOrCreateCurrentProfile } from '@/lib/auth';
import { getProjectWorkstationContext } from '@/lib/services/project-context';
import { getSafeErrorResponse } from '@/lib/errors';
import { assertProjectUnlocked } from '@/lib/payments/entitlements';

export const dynamic = 'force-dynamic';

/**
 * GET /api/projects/[id]/context
 * Returns the unified workstation context strictly scoped by authenticated owner.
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
    const context = await getProjectWorkstationContext(params.id, { forceFresh, profile });

    return NextResponse.json({
      success: true,
      context,
    });
  } catch (error: any) {
    const safe = getSafeErrorResponse(
      error,
      'Failed to load project workspace data.',
      `context.GET projectId=${params.id}`
    );
    return NextResponse.json({ error: safe.message }, { status: safe.statusCode });
  }
}
