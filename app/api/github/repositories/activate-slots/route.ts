import { NextResponse, type NextRequest } from 'next/server';
import { AuthError, getOrCreateCurrentProfile, requireAuth } from '@/lib/auth';
import { ensureMarrowNodeSchema } from '@/lib/db/init';
import { prisma } from '@/lib/prisma';
import {
  fetchRepositoryDetails,
  getGitHubTokenForCurrentUser,
  GitHubApiError,
} from '@/lib/github/client';
import {
  PaymentVerificationError,
  RepositoryLimitError,
  activateSelectedRepositoriesForUser,
  type BatchRepoSelectionInput,
} from '@/lib/payments/entitlements';

export const dynamic = 'force-dynamic';

/**
 * POST /api/github/repositories/activate-slots
 * Explicitly activates 1..N customer-selected repositories into their available plan slots.
 * Never auto-unlocks repositories; every repository is verified against the user's GitHub OAuth
 * token and committed atomically inside a row-locked PostgreSQL transaction.
 */
export async function POST(request: NextRequest) {
  let profile: any = null;
  try {
    await ensureMarrowNodeSchema();
    await requireAuth();
    profile = await getOrCreateCurrentProfile();

    const { token, connectionStatus } = await getGitHubTokenForCurrentUser();
    if (!token || connectionStatus === 'token_expired') {
      return NextResponse.json(
        {
          error: 'GitHub authentication expired or token revoked. Please reconnect GitHub.',
          connectionStatus: 'token_expired',
          requiresReconnect: true,
        },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => null);
    const rawItems = Array.isArray(body?.repositories) ? body.repositories : [];

    if (rawItems.length === 0 || rawItems.length > 15) {
      return NextResponse.json(
        { error: 'Provide between 1 and 15 repositories to activate.' },
        { status: 400 }
      );
    }

    const verifiedInputs: BatchRepoSelectionInput[] = [];
    for (const item of rawItems) {
      const owner = typeof item?.owner === 'string' ? item.owner.trim() : '';
      const name = typeof item?.name === 'string' ? item.name.trim() : '';
      if (!owner || !name) {
        return NextResponse.json(
          { error: 'Each selected repository must include valid owner and name.' },
          { status: 400 }
        );
      }

      const repoDetails = await fetchRepositoryDetails(token, owner, name, profile.id);
      verifiedInputs.push({
        owner: repoDetails.owner.login,
        name: repoDetails.name,
        githubRepoId: String(repoDetails.id),
        fullName: repoDetails.full_name,
        url: repoDetails.html_url,
        defaultBranch: repoDetails.default_branch || 'main',
        isPrivate: repoDetails.private,
        language: repoDetails.language || null,
        description: repoDetails.description || null,
        stars: repoDetails.stargazers_count,
        isFork: repoDetails.fork,
      });
    }

    const result = await activateSelectedRepositoriesForUser(profile.id, verifiedInputs);
    const primaryRepository = result.primaryProject
      ? await prisma.repository.findUnique({ where: { projectId: result.primaryProject.id } })
      : null;

    return NextResponse.json({
      success: true,
      project: result.primaryProject,
      repository: primaryRepository,
      activatedProjects: result.activatedProjects,
      entitlement: result.entitlement,
      slots: result.slots,
    });
  } catch (error: any) {
    if (error instanceof RepositoryLimitError || error?.name === 'RepositoryLimitError') {
      return NextResponse.json(
        {
          error: error.message,
          code: error.code || 'REPO_LIMIT_REACHED',
          upgradeRequired: Boolean(error.upgradeRequired),
          entitlement: error.entitlement,
        },
        { status: error.statusCode || 403 }
      );
    }
    if (error instanceof PaymentVerificationError || error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode || 400 });
    }
    if (error instanceof GitHubApiError) {
      return NextResponse.json(
        {
          error: error.message,
          connectionStatus: error.isAuthError ? 'token_expired' : 'connected',
          requiresReconnect: error.isAuthError,
        },
        { status: error.statusCode }
      );
    }
    console.error('[MarrowNode Activate Slots Error]:', error);
    return NextResponse.json(
      { error: 'Unable to activate selected repositories right now.' },
      { status: 500 }
    );
  }
}
