import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser, getOrCreateCurrentProfile } from '@/lib/auth';
import { listUserProjects, createProject } from '@/lib/services/projects';
import {
  RepositoryLimitError,
  getUserRepositoryAccessSnapshot,
} from '@/lib/payments/entitlements';

export const dynamic = 'force-dynamic';

/**
 * GET /api/projects
 * Returns all projects owned by the authenticated user from Neon PostgreSQL
 */
export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const profile = await getOrCreateCurrentProfile(user);
    const [projects, snapshot] = await Promise.all([
      listUserProjects(),
      getUserRepositoryAccessSnapshot(profile.id),
    ]);
    return NextResponse.json({
      projects,
      entitlement: snapshot.entitlement,
      slots: snapshot.slots,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Failed to fetch projects' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/projects
 * Creates a new project in Neon for the authenticated user
 */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    if (!body.name || typeof body.name !== 'string') {
      return NextResponse.json(
        { error: 'Project name is required' },
        { status: 400 }
      );
    }

    const newProject = await createProject({
      name: body.name.trim(),
      description: body.description?.trim(),
      githubRepositoryId: body.githubRepositoryId,
      githubRepositoryName: body.githubRepositoryName,
      githubOwner: body.githubOwner,
      defaultBranch: body.defaultBranch || 'main',
      visibility: body.visibility || 'private',
      primaryLanguage: body.primaryLanguage,
      framework: body.framework,
      database: body.database,
    });

    return NextResponse.json({ project: newProject }, { status: 201 });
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
    return NextResponse.json(
      { error: error?.message || 'Failed to create project' },
      { status: error?.statusCode || 500 }
    );
  }
}

