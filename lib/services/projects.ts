import { prisma } from '@/lib/prisma';
import { requireAuth, getOrCreateCurrentProfile, AuthError } from '@/lib/auth';
import type { AnalysisStatus } from '@prisma/client';
import { telemetry } from '@/lib/observability/timing';
import { invalidateProjectContextCache } from '@/lib/services/project-context';
import {
  assertAndRecordRepoDisconnect,
  assertCanConnectRepository,
  assertProjectUnlocked,
  getUserRepoEntitlements,
} from '@/lib/payments/entitlements';

export interface CreateProjectInput {
  name: string;
  description?: string;
  githubRepositoryId?: string;
  githubRepositoryName?: string;
  githubOwner?: string;
  defaultBranch?: string;
  visibility?: string;
  primaryLanguage?: string;
  framework?: string;
  database?: string;
}

/**
 * List all projects owned by the currently authenticated user.
 * STRICT ISOLATION: Never returns another user's projects.
 */
export async function listUserProjects() {
  const profile = await getOrCreateCurrentProfile();

  const [projects, snapshot] = await Promise.all([
    prisma.project.findMany({
      where: { ownerId: profile.id },
      include: {
        repository: true,
        analyses: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
        _count: {
          select: {
            evidences: true,
            analyses: true,
          },
        },
      },
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
    }),
    getUserRepoEntitlements(profile.id),
  ]);

  return projects.map((proj) => {
    const slot = snapshot.projectSlotMap.get(proj.id);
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
}

/**
 * Resolves the currently active project for the authenticated user.
 * Authoritative database source of truth.
 */
export async function getActiveUserProject() {
  const profile = await getOrCreateCurrentProfile();

  const snapshot = await getUserRepoEntitlements(profile.id);
  const unlockedIds = new Set(
    Array.from(snapshot.projectSlotMap.entries())
      .filter(([, slot]) => !slot.isLocked)
      .map(([id]) => id)
  );

  // 1. Look for explicit isActive: true unlocked project
  let project = await prisma.project.findFirst({
    where: {
      ownerId: profile.id,
      isActive: true,
      ...(unlockedIds.size > 0 ? { id: { in: Array.from(unlockedIds) } } : {}),
    },
    include: {
      repository: true,
      analyses: {
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
      _count: {
        select: {
          evidences: true,
          analyses: true,
        },
      },
    },
    orderBy: { updatedAt: 'desc' },
  });

  // 2. If no unlocked project is marked active, fall back to first unlocked project (Repository 1)
  if (!project && unlockedIds.size > 0) {
    project = await prisma.project.findFirst({
      where: {
        ownerId: profile.id,
        id: { in: Array.from(unlockedIds) },
      },
      include: {
        repository: true,
        analyses: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
        _count: {
          select: {
            evidences: true,
            analyses: true,
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { updatedAt: 'desc' }],
    });

    if (project) {
      await prisma.$transaction([
        prisma.project.updateMany({
          where: { ownerId: profile.id, isActive: true },
          data: { isActive: false },
        }),
        prisma.project.update({
          where: { id: project.id },
          data: { isActive: true },
        }),
      ]).catch(() => {});
    }
  }

  return project;
}

/**
 * Explicitly sets a project as active for the authenticated user.
 * Strictly verifies ownership.
 */
export async function setActiveUserProject(projectId: string) {
  const profile = await getOrCreateCurrentProfile();

  const existing = await prisma.project.findFirst({
    where: { id: projectId, ownerId: profile.id },
  });

  if (!existing) {
    throw new AuthError('Project not found or unauthorized', 404);
  }

  // Enforce plan slot lock before switching to a repository slot
  await assertProjectUnlocked(profile.id, projectId);

  // Transaction: Deactivate others, activate target
  await prisma.$transaction([
    prisma.project.updateMany({
      where: { ownerId: profile.id, isActive: true },
      data: { isActive: false },
    }),
    prisma.project.update({
      where: { id: projectId },
      data: { isActive: true },
    }),
  ]);

  invalidateProjectContextCache(projectId);

  return getUserProject(projectId);
}

/**
 * Get a specific project by ID with STRICT ownership validation.
 * Throws 404/403 if project does not belong to the user.
 */
export async function getUserProject(
  projectId: string,
  options?: { skipPlanLockCheck?: boolean }
) {
  const profile = await getOrCreateCurrentProfile();

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      ownerId: profile.id, // Enforce ownership check
    },
    include: {
      repository: true,
      analyses: {
        orderBy: { createdAt: 'desc' },
        take: 5,
      },
      evidences: {
        take: 50,
        orderBy: { createdAt: 'desc' },
      },
    },
  });

  if (!project) {
    throw new AuthError('Project not found or access denied', 404);
  }

  if (!options?.skipPlanLockCheck) {
    await assertProjectUnlocked(profile.id, projectId);
  }

  return project;
}

/**
 * Create a new project strictly bound to the authenticated user's profile.
 * Enforces repository limit (1 on Free, 5 on Premium) and marks this project as active.
 */
export async function createProject(input: CreateProjectInput) {
  const profile = await getOrCreateCurrentProfile();

  await assertCanConnectRepository(profile.id, {
    githubOwner: input.githubOwner,
    githubRepositoryName: input.githubRepositoryName,
    githubRepositoryId: input.githubRepositoryId,
  });

  // Deactivate existing projects
  await prisma.project
    .updateMany({
      where: { ownerId: profile.id, isActive: true },
      data: { isActive: false },
    })
    .catch(() => {});

  return prisma.project.create({
    data: {
      ownerId: profile.id,
      name: input.name,
      description: input.description,
      githubRepositoryId: input.githubRepositoryId,
      githubRepositoryName: input.githubRepositoryName,
      githubOwner: input.githubOwner,
      defaultBranch: input.defaultBranch || 'main',
      visibility: input.visibility || 'private',
      primaryLanguage: input.primaryLanguage,
      framework: input.framework,
      database: input.database,
      analysisStatus: 'PENDING',
      isActive: true,
    },
  });
}

/**
 * Update an existing project with ownership check.
 */
export async function updateProject(
  projectId: string,
  data: Partial<CreateProjectInput> & {
    analysisStatus?: AnalysisStatus;
    lastAnalyzedAt?: Date;
    isActive?: boolean;
  }
) {
  const profile = await getOrCreateCurrentProfile();

  // Verify ownership before updating
  const existing = await prisma.project.findFirst({
    where: { id: projectId, ownerId: profile.id },
  });

  if (!existing) {
    throw new AuthError('Project not found or unauthorized', 404);
  }

  return prisma.project.update({
    where: { id: projectId },
    data,
  });
}

/**
 * Delete a project with ownership check, lifetime permanent-lock guard, and 30-day anti-abuse swap check.
 */
export async function deleteProject(projectId: string) {
  const profile = await getOrCreateCurrentProfile();

  const existing = await prisma.project.findFirst({
    where: { id: projectId, ownerId: profile.id },
  });

  if (!existing) {
    throw new AuthError('Project not found or unauthorized', 404);
  }

  await assertAndRecordRepoDisconnect(profile.id, projectId);

  return prisma.project.delete({
    where: { id: projectId },
  });
}
