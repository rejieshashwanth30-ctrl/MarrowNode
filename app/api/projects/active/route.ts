import { NextResponse, type NextRequest } from 'next/server';
import { requireAuth, getOrCreateCurrentProfile, sanitizeProfileForClient } from '@/lib/auth';
import { getActiveUserProject, setActiveUserProject } from '@/lib/services/projects';
import { getProjectWorkstationContext } from '@/lib/services/project-context';
import { prisma } from '@/lib/prisma';
import {
  RepositoryLimitError,
  getUserRepositoryAccessSnapshot,
} from '@/lib/payments/entitlements';

export const dynamic = 'force-dynamic';

/**
 * GET /api/projects/active
 * Resolves the authenticated user's current active project from the database.
 * Returns the full workstation context along with profile and project list for instant dashboard hydration.
 */
export async function GET(request: NextRequest) {
  try {
    await requireAuth();
    const profile = await getOrCreateCurrentProfile();
    const activeProject = await getActiveUserProject();

    // Query user's projects and entitlement snapshot for unified dashboard hydration
    const [userProjectsRaw, accessSnapshot] = await Promise.all([
      prisma.project.findMany({
        where: { ownerId: profile.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: {
          repository: true,
          analyses: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      }),
      getUserRepositoryAccessSnapshot(profile.id),
    ]);

    const userProjects = userProjectsRaw.map((proj) => {
      const slot = accessSnapshot.projectSlotMap.get(proj.id);
      return {
        ...proj,
        slotNumber: slot?.slotNumber ?? 1,
        isLocked: slot?.isLocked ?? false,
        repoStatus: slot?.status ?? 'active',
        accessSource: slot?.accessSource ?? 'free_slot',
        accessType: slot?.accessType ?? 'standard',
        isLifetimeLocked: slot?.isLifetimeLocked ?? false,
        withinGracePeriod: slot?.withinGracePeriod ?? false,
        isPermanentlyLocked: slot?.isPermanentlyLocked ?? false,
        gracePeriodEndsAt: slot?.gracePeriodEndsAt ?? null,
      };
    });

    if (!activeProject) {
      return NextResponse.json({
        success: true,
        hasActiveProject: false,
        project: null,
        context: null,
        user: sanitizeProfileForClient(profile),
        projects: userProjects,
        entitlement: accessSnapshot.entitlement,
        slots: accessSnapshot.slots,
      });
    }

    const checkFreshnessLive = request.nextUrl.searchParams.get('live') === 'true';
    const context = await getProjectWorkstationContext(activeProject.id, {
      checkFreshnessLive,
      profile,
    });

    return NextResponse.json({
      success: true,
      hasActiveProject: true,
      project: activeProject,
      context,
      user: sanitizeProfileForClient(profile),
      projects: userProjects,
      entitlement: accessSnapshot.entitlement,
      slots: accessSnapshot.slots,
    });
  } catch (error: any) {
    console.error('[MarrowNode Active Project GET Error]:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to resolve active project' },
      { status: error?.statusCode || 500 }
    );
  }
}

/**
 * POST /api/projects/active
 * Sets a specific project as the active project for the authenticated user.
 * Body: { projectId: string }
 */
export async function POST(request: NextRequest) {
  try {
    await requireAuth();
    const body = await request.json();
    const { projectId } = body;

    if (!projectId || typeof projectId !== 'string') {
      return NextResponse.json(
        { error: 'Valid projectId is required' },
        { status: 400 }
      );
    }

    const updatedProject = await setActiveUserProject(projectId);
    const context = await getProjectWorkstationContext(projectId, { checkFreshnessLive: false });

    return NextResponse.json({
      success: true,
      project: updatedProject,
      context,
    });
  } catch (error: any) {
    if (error instanceof RepositoryLimitError || error?.name === 'RepositoryLimitError') {
      return NextResponse.json(
        {
          error: error.message,
          code: error.code || 'UPGRADE_REQUIRED',
          upgradeRequired: Boolean(error.upgradeRequired),
          entitlement: error.entitlement,
        },
        { status: error.statusCode || 403 }
      );
    }
    console.error('[MarrowNode Active Project POST Error]:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to set active project' },
      { status: error?.statusCode || 500 }
    );
  }
}

