import { prisma } from '@/lib/prisma';
import { ensureMarrowNodeSchema } from '@/lib/db/init';
import type { Prisma } from '@prisma/client';
import {
  FREE_REPO_LIMIT,
  LIFETIME_5_REPO_LIMIT,
  LIFETIME_GRACE_PERIOD_MS,
  MAX_REPO_SWAPS_PER_30_DAYS,
  PRICING_PLANS,
  PRO_MONTHLY_REPO_LIMIT,
  STARTER_MONTHLY_REPO_LIMIT,
  SWAP_WINDOW_MS,
  isMonthlyAccessStillValid,
  isMonthlyPlanTier,
  normalizePlanTier,
  normalizeSubscriptionStatus,
  type EntitlementAuditEventType,
  type PlanTier,
  type RepoAccessSource,
  type RepoAccessType,
  type RepoStatus,
  type SubscriptionStatus,
} from './plans';
import {
  LIFETIME_PLAN_ID,
  LIFETIME_PRICE_PAISE,
  PREMIUM_CURRENCY,
  fetchOrderPaymentsFromGateway,
  fetchSubscriptionFromGateway,
  fetchVerifiedPaymentFromGateway,
  verifyRazorpayPaymentSignature,
  verifyRazorpaySubscriptionSignature,
  verifyRazorpayWebhookSignature,
  type GatewayPaymentEntity,
} from './razorpay';

export const FREE_REPOSITORY_LIMIT = FREE_REPO_LIMIT;
export const PREMIUM_REPOSITORY_LIMIT = LIFETIME_5_REPO_LIMIT;

export interface EntitlementSummary {
  planTier: PlanTier;
  planName: string;
  planType: 'FREE' | 'STARTER_MONTHLY' | 'PRO_MONTHLY' | 'LIFETIME_5' | 'PREMIUM';
  billingType: 'NONE' | 'MONTHLY' | 'ONE_TIME';
  durationType: 'UNLIMITED' | 'CURRENT_BILLING_PERIOD' | 'LIFETIME';
  isPremium: boolean;
  isLifetime: boolean;
  founderLifetime: boolean;
  subscriptionStatus: SubscriptionStatus;
  subscriptionStartedAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
  daysRemaining: number | null;
  expiredSubscriptionEndedAt: string | null;
  freeRepoLockedByActivation: boolean;
  subscriptionId: string | null;
  lifetimeSlotsTotal: number;
  lifetimeSlotsUsed: number;
  allowedRepoLimit: number;
  repositoryLimit: number;
  activeReposCount: number;
  frozenReposCount: number;
  connectedCount: number;
  unlockedCount: number;
  remainingSlots: number;
  swapsUsedIn30Days: number;
  swapsLimit30Days: number;
  swapsRemaining30Days: number;
  nextSwapAvailableAt: string | null;
  upgradePriceInr: number;
  upgradePricePaise: number;
  premiumPurchasedAt: string | null;
  hasPendingPremiumOrder: boolean;
}

export interface RepositorySlotInfo {
  slotNumber: number;
  isLocked: boolean;
  status: RepoStatus;
  accessSource: RepoAccessSource;
  accessType: RepoAccessType;
  isLifetimeLocked: boolean;
  withinGracePeriod: boolean;
  isPermanentlyLocked: boolean;
  lockedAt: string | null;
  gracePeriodEndsAt: string | null;
  project: {
    id: string;
    name: string;
    githubOwner: string | null;
    githubRepositoryName: string | null;
    isActive: boolean;
    analysisStatus: string;
  } | null;
}

export class RepositoryLimitError extends Error {
  statusCode: number;
  code:
    | 'REPO_LIMIT_REACHED'
    | 'UPGRADE_REQUIRED'
    | 'REPOSITORY_LIMIT_REACHED'
    | 'REPOSITORY_FROZEN'
    | 'LIFETIME_SLOT_LOCKED'
    | 'SWAP_COOLDOWN_ACTIVE';
  upgradeRequired: boolean;
  entitlement: EntitlementSummary;

  constructor(
    message: string,
    code:
      | 'REPO_LIMIT_REACHED'
      | 'UPGRADE_REQUIRED'
      | 'REPOSITORY_LIMIT_REACHED'
      | 'REPOSITORY_FROZEN'
      | 'LIFETIME_SLOT_LOCKED'
      | 'SWAP_COOLDOWN_ACTIVE',
    entitlement: EntitlementSummary,
    statusCode = 403
  ) {
    super(message);
    this.name = 'RepositoryLimitError';
    this.statusCode = statusCode;
    this.code = code;
    this.upgradeRequired =
      code === 'REPO_LIMIT_REACHED' ||
      code === 'UPGRADE_REQUIRED' ||
      code === 'REPOSITORY_LIMIT_REACHED' ||
      code === 'REPOSITORY_FROZEN';
    this.entitlement = entitlement;
  }
}

export class PaymentVerificationError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 400, code = 'PAYMENT_VERIFICATION_FAILED') {
    super(message);
    this.name = 'PaymentVerificationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export async function logEntitlementAuditEvent(params: {
  userId: string;
  eventType: EntitlementAuditEventType;
  planTier?: string | null;
  projectId?: string | null;
  repoFullName?: string | null;
  metadata?: Record<string, unknown>;
  tx?: Prisma.TransactionClient;
}) {
  try {
    const client = params.tx || prisma;
    await client.entitlementAuditLog.create({
      data: {
        userId: params.userId,
        eventType: params.eventType,
        planTier: params.planTier || null,
        projectId: params.projectId || null,
        repoFullName: params.repoFullName || null,
        metadataJson: (params.metadata || {}) as Prisma.InputJsonValue,
      },
    });
  } catch {
    // Non-blocking audit trail; never interrupt core billing flows
  }
}

function getEffectiveSwapsLimitForTier(tier: PlanTier, monthlyActive: boolean): number {
  if (tier === 'pro_monthly' && monthlyActive) return 10;
  return MAX_REPO_SWAPS_PER_30_DAYS;
}

function computeEffectivePlanState(params: {
  rawPlanTier?: string | null;
  rawSubStatus?: string | null;
  currentPeriodEnd?: Date | string | null;
  lifetimeSlotsTotal?: number | null;
  legacyIsPremium?: boolean | null;
  now?: Date;
}) {
  const now = params.now || new Date();
  let planTier = normalizePlanTier(params.rawPlanTier);
  const subStatus = normalizeSubscriptionStatus(params.rawSubStatus);
  let lifetimeSlotsTotal = Math.max(0, Number(params.lifetimeSlotsTotal || 0));

  // Backward compatibility if legacy boolean isPremium was set before planTier existed
  if (params.legacyIsPremium && planTier === 'free' && lifetimeSlotsTotal === 0) {
    planTier = 'lifetime_5';
    lifetimeSlotsTotal = LIFETIME_5_REPO_LIMIT;
  }

  const monthlyActive = isMonthlyAccessStillValid({
    planTier,
    subscriptionStatus: subStatus,
    currentPeriodEnd: params.currentPeriodEnd,
    now,
  });

  // Compute authoritative active repository limit across tiers & lifetime combo
  let allowedRepoLimit = FREE_REPO_LIMIT;
  let effectiveTier: PlanTier = planTier;

  if (planTier === 'pro_monthly' && monthlyActive) {
    allowedRepoLimit = Math.max(PRO_MONTHLY_REPO_LIMIT, lifetimeSlotsTotal);
  } else if (planTier === 'starter_monthly' && monthlyActive) {
    allowedRepoLimit = Math.max(STARTER_MONTHLY_REPO_LIMIT, lifetimeSlotsTotal);
  } else if (lifetimeSlotsTotal > 0) {
    effectiveTier = 'lifetime_5';
    allowedRepoLimit = Math.max(FREE_REPO_LIMIT, lifetimeSlotsTotal);
  } else {
    // Monthly expired / canceled past period end / free
    effectiveTier = isMonthlyPlanTier(planTier) ? 'free' : planTier;
    allowedRepoLimit = FREE_REPO_LIMIT;
  }

  return {
    storedTier: planTier,
    effectiveTier,
    subscriptionStatus: subStatus,
    monthlyActive,
    lifetimeSlotsTotal,
    allowedRepoLimit,
    isLifetime: lifetimeSlotsTotal > 0,
    isPremium: allowedRepoLimit > FREE_REPO_LIMIT || lifetimeSlotsTotal > 0,
  };
}

/**
 * Reconciles Repository status (`active` vs `frozen`) & `accessSource` (`free_slot`,
 * `subscription_slot`, `lifetime_slot`) whenever plan entitlements change or a
 * subscription expires. NEVER deletes repository records or indexed intelligence data.
 */
export async function reconcileRepositoryFreezeState(userId: string) {
  await ensureMarrowNodeSchema();

  const [user, projects] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        planTier: true,
        subscriptionStatus: true,
        currentPeriodEnd: true,
        lifetimeSlotsTotal: true,
        isPremium: true,
        repositoryLimit: true,
      },
    }),
    prisma.project.findMany({
      where: { ownerId: userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: { repository: true },
    }),
  ]);

  if (!user) return;

  const state = computeEffectivePlanState({
    rawPlanTier: user.planTier,
    rawSubStatus: user.subscriptionStatus,
    currentPeriodEnd: user.currentPeriodEnd,
    lifetimeSlotsTotal: user.lifetimeSlotsTotal,
    legacyIsPremium: user.isPremium,
  });

  // Sync expired monthly user fields cleanly if period elapsed while still marked active/canceled
  const monthlyJustExpired =
    isMonthlyPlanTier(state.storedTier) &&
    !state.monthlyActive &&
    (user.subscriptionStatus === 'active' || user.subscriptionStatus === 'canceled');

  const needsUserSync =
    user.repositoryLimit !== state.allowedRepoLimit ||
    user.isPremium !== state.isPremium ||
    monthlyJustExpired;

  if (needsUserSync) {
    await prisma.user.update({
      where: { id: userId },
      data: {
        repositoryLimit: state.allowedRepoLimit,
        isPremium: state.isPremium,
        planType: state.effectiveTier.toUpperCase(),
        ...(monthlyJustExpired
          ? { subscriptionStatus: 'expired', cancelAtPeriodEnd: false }
          : {}),
      },
    });
    if (monthlyJustExpired) {
      await logEntitlementAuditEvent({
        userId,
        eventType: 'SUBSCRIPTION_EXPIRED',
        planTier: state.storedTier,
        metadata: {
          endedAt: user.currentPeriodEnd?.toISOString() || null,
          downgradedTo: state.effectiveTier,
        },
      });
      if (state.effectiveTier === 'free') {
        await logEntitlementAuditEvent({
          userId,
          eventType: 'PLAN_DOWNGRADED',
          planTier: 'free',
          metadata: { fromPlanTier: state.storedTier },
        });
      }
    }
  }

  if (projects.length === 0) return;

  const now = new Date();
  let remainingLifetimeBudget = state.lifetimeSlotsTotal;
  let remainingTotalBudget = state.allowedRepoLimit;
  let freeSlotAssigned = false;

  // Priority pass 1: Keep already-active lifetime_slot repositories active up to lifetimeSlotsTotal
  const targetByProjectId = new Map<
    string,
    {
      status: RepoStatus;
      accessSource: RepoAccessSource;
      accessType: RepoAccessType;
      isLifetimeLocked: boolean;
      lockedAt: Date | null;
    }
  >();

  for (const proj of projects) {
    const repo = proj.repository;
    if (!repo || repo.status === 'frozen') continue;
    if (
      repo.accessSource === 'lifetime_slot' &&
      remainingLifetimeBudget > 0 &&
      remainingTotalBudget > 0
    ) {
      remainingLifetimeBudget--;
      remainingTotalBudget--;
      targetByProjectId.set(proj.id, {
        status: 'active',
        accessSource: 'lifetime_slot',
        accessType: 'lifetime',
        isLifetimeLocked: true,
        lockedAt: repo.lockedAt || repo.createdAt || now,
      });
    }
  }

  // Priority pass 2: Preserve 1 already-active free_slot repository (or deterministic first active fallback on downgrade)
  const activePool = projects.filter((p) => p.repository && p.repository.status !== 'frozen');
  const freeCandidate =
    activePool.find(
      (p) => !targetByProjectId.has(p.id) && p.repository?.accessSource === 'free_slot'
    ) ||
    activePool.find((p) => !targetByProjectId.has(p.id) && p.isActive) ||
    activePool.find((p) => !targetByProjectId.has(p.id));

  if (freeCandidate && freeCandidate.repository && remainingTotalBudget > 0 && !freeSlotAssigned) {
    const assignLifetimeOnPureLtd =
      state.effectiveTier === 'lifetime_5' && remainingLifetimeBudget > 0;
    if (assignLifetimeOnPureLtd) {
      remainingLifetimeBudget--;
      remainingTotalBudget--;
      targetByProjectId.set(freeCandidate.id, {
        status: 'active',
        accessSource: 'lifetime_slot',
        accessType: 'lifetime',
        isLifetimeLocked: true,
        lockedAt: freeCandidate.repository.lockedAt || now,
      });
    } else {
      remainingTotalBudget--;
      freeSlotAssigned = true;
      targetByProjectId.set(freeCandidate.id, {
        status: 'active',
        accessSource: 'free_slot',
        accessType: 'standard',
        isLifetimeLocked: false,
        lockedAt: null,
      });
    }
  }

  // Pass 3: Keep ALREADY-ACTIVE repositories within remaining budget; NEVER auto-unfreeze frozen repos on upgrade!
  for (const proj of projects) {
    const repo = proj.repository;
    if (!repo || targetByProjectId.has(proj.id)) continue;

    const wasFrozen = repo.status === 'frozen';

    if (!wasFrozen && remainingLifetimeBudget > 0 && remainingTotalBudget > 0) {
      remainingLifetimeBudget--;
      remainingTotalBudget--;
      targetByProjectId.set(proj.id, {
        status: 'active',
        accessSource: 'lifetime_slot',
        accessType: 'lifetime',
        isLifetimeLocked: true,
        lockedAt: repo.lockedAt || now,
      });
    } else if (!wasFrozen && remainingTotalBudget > 0) {
      remainingTotalBudget--;
      targetByProjectId.set(proj.id, {
        status: 'active',
        accessSource: 'subscription_slot',
        accessType: 'standard',
        isLifetimeLocked: false,
        lockedAt: null,
      });
    } else {
      // Keep previously frozen repos frozen until explicitly selected by the user, OR freeze newly excess repos
      targetByProjectId.set(proj.id, {
        status: 'frozen',
        accessSource:
          repo.accessSource === 'free_slot' ? 'subscription_slot' : (repo.accessSource as RepoAccessSource),
        accessType: repo.accessType === 'lifetime' ? 'lifetime' : 'standard',
        isLifetimeLocked: Boolean(repo.isLifetimeLocked),
        lockedAt: repo.lockedAt || null,
      });
    }
  }

  // Persist only changed Repository rows and record audit logs on freeze transitions
  const updates: Promise<any>[] = [];
  const newlyFrozen: Array<{ projectId: string; fullName: string }> = [];
  for (const proj of projects) {
    const repo = proj.repository;
    const next = targetByProjectId.get(proj.id);
    if (!repo || !next) continue;

    const changed =
      repo.status !== next.status ||
      repo.accessSource !== next.accessSource ||
      repo.accessType !== next.accessType ||
      Boolean(repo.isLifetimeLocked) !== next.isLifetimeLocked;

    if (changed) {
      if (repo.status !== 'frozen' && next.status === 'frozen') {
        newlyFrozen.push({ projectId: proj.id, fullName: repo.fullName || proj.name });
      }
      updates.push(
        prisma.repository.update({
          where: { id: repo.id },
          data: {
            status: next.status,
            accessSource: next.accessSource,
            accessType: next.accessType,
            isLifetimeLocked: next.isLifetimeLocked,
            lockedAt: next.lockedAt,
          },
        })
      );
    }
  }

  if (updates.length > 0) {
    await Promise.all(updates);
  }
  for (const f of newlyFrozen) {
    await logEntitlementAuditEvent({
      userId,
      eventType: 'REPOSITORY_LOCKED',
      planTier: state.effectiveTier,
      projectId: f.projectId,
      repoFullName: f.fullName,
      metadata: { reason: 'entitlement_limit' },
    });
  }

  // Ensure active Project is never pointing to a frozen repository
  const activeProj = projects.find((p) => p.isActive);
  if (activeProj && targetByProjectId.get(activeProj.id)?.status === 'frozen') {
    const firstActive = projects.find((p) => targetByProjectId.get(p.id)?.status === 'active');
    await prisma.project
      .updateMany({
        where: { ownerId: userId, isActive: true },
        data: { isActive: false },
      })
      .catch(() => {});
    if (firstActive) {
      await prisma.project
        .update({
          where: { id: firstActive.id },
          data: { isActive: true },
        })
        .catch(() => {});
    }
  }
}

/**
 * Centralized entitlement helper (`getUserRepoEntitlements`).
 * Evaluates plan tier, subscription expiration, lifetime deal slots, frozen repositories,
 * 24-hour lifetime grace period, and 30-day rolling swap cooldown.
 */
export async function getUserRepoEntitlements(userId: string) {
  await ensureMarrowNodeSchema();
  await reconcileRepositoryFreezeState(userId);

  const windowStart = new Date(Date.now() - SWAP_WINDOW_MS);

  const [user, projects, pendingOrders, recentSwaps] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        planTier: true,
        subscriptionStatus: true,
        subscriptionStartedAt: true,
        currentPeriodStart: true,
        currentPeriodEnd: true,
        cancelAtPeriodEnd: true,
        cancelledAt: true,
        lifetimeSlotsTotal: true,
        subscriptionId: true,
        planType: true,
        isPremium: true,
        repositoryLimit: true,
        premiumPurchasedAt: true,
      },
    }),
    prisma.project.findMany({
      where: { ownerId: userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: { repository: true },
    }),
    prisma.paymentOrder.count({
      where: {
        userId,
        planId: { in: ['starter_monthly', 'pro_monthly', 'lifetime_5', 'premium'] },
        status: { in: ['created', 'pending'] },
        createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
    }),
    prisma.repoSwapEvent.findMany({
      where: {
        userId,
        action: { in: ['disconnect', 'swap'] },
        createdAt: { gte: windowStart },
      },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  const now = new Date();
  const state = computeEffectivePlanState({
    rawPlanTier: user?.planTier,
    rawSubStatus: user?.subscriptionStatus,
    currentPeriodEnd: user?.currentPeriodEnd,
    lifetimeSlotsTotal: user?.lifetimeSlotsTotal,
    legacyIsPremium: user?.isPremium,
    now,
  });

  const planMeta = PRICING_PLANS[state.effectiveTier];
  const activeProjects = projects.filter((p) => (p.repository?.status || 'active') !== 'frozen');
  const frozenProjects = projects.filter((p) => p.repository?.status === 'frozen');
  const lifetimeUsed = projects.filter(
    (p) => p.repository?.accessSource === 'lifetime_slot' && p.repository?.status === 'active'
  ).length;

  const swapsLimit30Days = getEffectiveSwapsLimitForTier(state.effectiveTier, state.monthlyActive);
  const swapsUsedIn30Days = recentSwaps.length;
  const swapsRemaining30Days = Math.max(0, swapsLimit30Days - swapsUsedIn30Days);
  const oldestActiveSwap = recentSwaps[0] || null;
  const nextSwapAvailableAt =
    swapsRemaining30Days === 0 && oldestActiveSwap
      ? new Date(oldestActiveSwap.createdAt.getTime() + SWAP_WINDOW_MS).toISOString()
      : null;

  const periodEndDate = user?.currentPeriodEnd ? new Date(user.currentPeriodEnd) : null;
  const daysRemaining =
    isMonthlyPlanTier(state.effectiveTier) && periodEndDate && periodEndDate > now
      ? Math.max(0, Math.ceil((periodEndDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)))
      : null;

  const expiredSubscriptionEndedAt =
    state.effectiveTier === 'free' &&
    isMonthlyPlanTier(state.storedTier) &&
    !state.monthlyActive &&
    periodEndDate
      ? periodEndDate.toISOString()
      : null;

  const entitlement: EntitlementSummary = {
    planTier: state.effectiveTier,
    planName: planMeta.name,
    planType: state.effectiveTier.toUpperCase() as EntitlementSummary['planType'],
    billingType: planMeta.billingInterval,
    durationType: planMeta.durationType,
    isPremium: state.isPremium,
    isLifetime: state.isLifetime,
    founderLifetime: state.isLifetime,
    subscriptionStatus: state.subscriptionStatus,
    subscriptionStartedAt: user?.subscriptionStartedAt
      ? user.subscriptionStartedAt.toISOString()
      : null,
    currentPeriodStart: user?.currentPeriodStart ? user.currentPeriodStart.toISOString() : null,
    currentPeriodEnd: periodEndDate ? periodEndDate.toISOString() : null,
    cancelAtPeriodEnd: Boolean(user?.cancelAtPeriodEnd || state.subscriptionStatus === 'canceled'),
    cancelledAt: user?.cancelledAt ? user.cancelledAt.toISOString() : null,
    daysRemaining,
    expiredSubscriptionEndedAt,
    freeRepoLockedByActivation: state.effectiveTier === 'free' && activeProjects.length >= 1,
    subscriptionId: user?.subscriptionId || null,
    lifetimeSlotsTotal: state.lifetimeSlotsTotal,
    lifetimeSlotsUsed: lifetimeUsed,
    allowedRepoLimit: state.allowedRepoLimit,
    repositoryLimit: state.allowedRepoLimit,
    activeReposCount: activeProjects.length,
    frozenReposCount: frozenProjects.length,
    connectedCount: projects.length,
    unlockedCount: Math.min(activeProjects.length, state.allowedRepoLimit),
    remainingSlots: Math.max(0, state.allowedRepoLimit - activeProjects.length),
    swapsUsedIn30Days,
    swapsLimit30Days,
    swapsRemaining30Days,
    nextSwapAvailableAt,
    upgradePriceInr: PRICING_PLANS.starter_monthly.priceInr,
    upgradePricePaise: PRICING_PLANS.starter_monthly.pricePaise,
    premiumPurchasedAt: user?.premiumPurchasedAt ? user.premiumPurchasedAt.toISOString() : null,
    hasPendingPremiumOrder: pendingOrders > 0 && state.effectiveTier === 'free',
  };

  const projectSlotMap = new Map<string, RepositorySlotInfo>();
  const displaySlotsCount = Math.max(state.allowedRepoLimit, projects.length, LIFETIME_5_REPO_LIMIT);

  projects.forEach((p, idx) => {
    const repo = p.repository;
    const status: RepoStatus = repo?.status === 'frozen' ? 'frozen' : 'active';
    const isLocked = status === 'frozen';
    const accessSource = ((repo?.accessSource as RepoAccessSource) || 'free_slot');
    const accessType = ((repo?.accessType as RepoAccessType) || 'standard');
    const isLifetimeLocked = Boolean(repo?.isLifetimeLocked);
    const lockedAtDate = repo?.lockedAt ? new Date(repo.lockedAt) : null;
    const gracePeriodEndsAtDate = lockedAtDate
      ? new Date(lockedAtDate.getTime() + LIFETIME_GRACE_PERIOD_MS)
      : null;
    const withinGracePeriod = Boolean(
      isLifetimeLocked && gracePeriodEndsAtDate && gracePeriodEndsAtDate > now
    );
    const isPermanentlyLocked = Boolean(isLifetimeLocked && !withinGracePeriod);

    projectSlotMap.set(p.id, {
      slotNumber: idx + 1,
      isLocked,
      status,
      accessSource,
      accessType,
      isLifetimeLocked,
      withinGracePeriod,
      isPermanentlyLocked,
      lockedAt: lockedAtDate ? lockedAtDate.toISOString() : null,
      gracePeriodEndsAt: gracePeriodEndsAtDate ? gracePeriodEndsAtDate.toISOString() : null,
      project: {
        id: p.id,
        name: p.name,
        githubOwner: p.githubOwner,
        githubRepositoryName: p.githubRepositoryName,
        isActive: p.isActive,
        analysisStatus: p.analysisStatus,
      },
    });
  });

  const slots: RepositorySlotInfo[] = Array.from(
    { length: Math.min(15, displaySlotsCount) },
    (_, idx) => {
      const slotNumber = idx + 1;
      const proj = projects[idx] || null;
      if (proj) {
        return projectSlotMap.get(proj.id)!;
      }
      const isSlotUnlockedByPlan = slotNumber <= state.allowedRepoLimit;
      const defaultSource: RepoAccessSource =
        state.effectiveTier === 'lifetime_5'
          ? 'lifetime_slot'
          : slotNumber === 1
          ? 'free_slot'
          : 'subscription_slot';
      return {
        slotNumber,
        isLocked: !isSlotUnlockedByPlan,
        status: isSlotUnlockedByPlan ? 'active' : 'frozen',
        accessSource: defaultSource,
        accessType: defaultSource === 'lifetime_slot' ? 'lifetime' : 'standard',
        isLifetimeLocked: false,
        withinGracePeriod: false,
        isPermanentlyLocked: false,
        lockedAt: null,
        gracePeriodEndsAt: null,
        project: null,
      };
    }
  );

  return {
    entitlement,
    projects,
    projectSlotMap,
    slots,
  };
}

// Backward-compatible & spec-compliant aliases
export const getUserRepositoryAccessSnapshot = getUserRepoEntitlements;
export const getUserEntitlement = getUserRepoEntitlements;

/**
 * Enforces `active_repos_count < allowed_repo_limit` before adding/connecting a repository.
 * Rejects with structured 403 `REPO_LIMIT_REACHED` when limit is reached.
 */
export async function assertCanConnectRepository(
  userId: string,
  target?: {
    githubOwner?: string | null;
    githubRepositoryName?: string | null;
    githubRepositoryId?: string | null;
  }
) {
  const snapshot = await getUserRepoEntitlements(userId);
  const { entitlement, projects, projectSlotMap } = snapshot;

  const ownerLower = target?.githubOwner?.trim().toLowerCase();
  const nameLower = target?.githubRepositoryName?.trim().toLowerCase();
  const repoIdStr = target?.githubRepositoryId?.trim();

  const existingMatch = projects.find((p) => {
    if (
      ownerLower &&
      nameLower &&
      p.githubOwner?.toLowerCase() === ownerLower &&
      p.githubRepositoryName?.toLowerCase() === nameLower
    ) {
      return true;
    }
    if (repoIdStr && p.githubRepositoryId === repoIdStr) {
      return true;
    }
    return false;
  });

  if (existingMatch) {
    const slotInfo = projectSlotMap.get(existingMatch.id);
    if (slotInfo && (slotInfo.status === 'frozen' || slotInfo.isLocked)) {
      if (entitlement.planTier !== 'free' && entitlement.remainingSlots > 0) {
        return snapshot;
      }
      throw new RepositoryLimitError(
        `This repository is locked on your ${entitlement.planName} plan. Upgrade to activate or unfreeze it.`,
        'REPOSITORY_FROZEN',
        entitlement,
        403
      );
    }
    return snapshot;
  }

  if (entitlement.activeReposCount >= entitlement.allowedRepoLimit) {
    const nextRecommendation =
      entitlement.planTier === 'free'
        ? 'Your Free plan includes 1 active repository. Upgrade to Starter (₹90/mo · 3 repos), Pro (₹279/mo · 15 repos), or Founder Lifetime (₹999 one-time · 5 repos).'
        : entitlement.planTier === 'starter_monthly'
        ? 'Upgrade to Pro Monthly (₹279/mo for 15 repos) or Founder Lifetime Deal (₹999 one-time).'
        : entitlement.planTier === 'lifetime_5'
        ? 'Your 5 Lifetime slots are filled. Add Pro Monthly (₹279/mo) for up to 15 active repositories.'
        : `You have reached the ${entitlement.allowedRepoLimit}-repository limit on your plan.`;

    throw new RepositoryLimitError(
      `Repository limit reached (${entitlement.activeReposCount}/${entitlement.allowedRepoLimit} active on ${entitlement.planName}). ${nextRecommendation}`,
      'REPO_LIMIT_REACHED',
      entitlement,
      403
    );
  }

  return snapshot;
}

export interface BatchRepoSelectionInput {
  owner: string;
  name: string;
  githubRepoId: string;
  fullName: string;
  url: string;
  defaultBranch?: string;
  isPrivate?: boolean;
  language?: string | null;
  description?: string | null;
  stars?: number;
  isFork?: boolean;
}

/**
 * Concurrency-safe batch/single repository slot activation inside a row-locked
 * PostgreSQL transaction (`SELECT ... FOR UPDATE` on marrownode.users).
 * Guarantees simultaneous activation requests can NEVER exceed `allowedRepoLimit`.
 */
export async function activateSelectedRepositoriesForUser(
  userId: string,
  selections: BatchRepoSelectionInput[]
) {
  await ensureMarrowNodeSchema();
  if (!Array.isArray(selections) || selections.length === 0) {
    throw new PaymentVerificationError('Select at least one repository to activate.', 400, 'EMPTY_SELECTION');
  }

  // Deduplicate selections by lowercase fullName
  const dedupedMap = new Map<string, BatchRepoSelectionInput>();
  for (const item of selections) {
    const key = `${item.owner.trim().toLowerCase()}/${item.name.trim().toLowerCase()}`;
    if (!dedupedMap.has(key)) {
      dedupedMap.set(key, item);
    }
  }
  const uniqueSelections = Array.from(dedupedMap.values());

  // Reconcile expiry/downgrade state before locking
  await reconcileRepositoryFreezeState(userId);

  const result = await prisma.$transaction(async (tx) => {
    // Serialize concurrent slot activations for this user via row-level lock
    await tx.$executeRawUnsafe(
      'SELECT id FROM marrownode.users WHERE id = $1 FOR UPDATE',
      userId
    );

    const [user, existingProjects] = await Promise.all([
      tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          planTier: true,
          subscriptionStatus: true,
          currentPeriodEnd: true,
          lifetimeSlotsTotal: true,
          isPremium: true,
          repositoryLimit: true,
        },
      }),
      tx.project.findMany({
        where: { ownerId: userId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { repository: true },
      }),
    ]);

    if (!user) {
      throw new PaymentVerificationError('User not found.', 404, 'USER_NOT_FOUND');
    }

    const now = new Date();
    const state = computeEffectivePlanState({
      rawPlanTier: user.planTier,
      rawSubStatus: user.subscriptionStatus,
      currentPeriodEnd: user.currentPeriodEnd,
      lifetimeSlotsTotal: user.lifetimeSlotsTotal,
      legacyIsPremium: user.isPremium,
      now,
    });

    const currentlyActiveProjects = existingProjects.filter(
      (p) => (p.repository?.status || 'active') !== 'frozen'
    );

    const matchedExistingByFull = new Map<string, (typeof existingProjects)[number]>();
    for (const proj of existingProjects) {
      if (proj.githubOwner && proj.githubRepositoryName) {
        matchedExistingByFull.set(
          `${proj.githubOwner.toLowerCase()}/${proj.githubRepositoryName.toLowerCase()}`,
          proj
        );
      }
    }

    let newActivationsNeeded = 0;
    for (const sel of uniqueSelections) {
      const key = `${sel.owner.trim().toLowerCase()}/${sel.name.trim().toLowerCase()}`;
      const match = matchedExistingByFull.get(key);
      if (!match || match.repository?.status === 'frozen') {
        newActivationsNeeded++;
      }
    }

    if (currentlyActiveProjects.length + newActivationsNeeded > state.allowedRepoLimit) {
      const planMeta = PRICING_PLANS[state.effectiveTier];
      const errSummary: EntitlementSummary = {
        planTier: state.effectiveTier,
        planName: planMeta.name,
        planType: state.effectiveTier.toUpperCase() as EntitlementSummary['planType'],
        billingType: planMeta.billingInterval,
        durationType: planMeta.durationType,
        isPremium: state.isPremium,
        isLifetime: state.isLifetime,
        founderLifetime: state.isLifetime,
        subscriptionStatus: state.subscriptionStatus,
        subscriptionStartedAt: null,
        currentPeriodStart: null,
        currentPeriodEnd: user.currentPeriodEnd ? user.currentPeriodEnd.toISOString() : null,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        daysRemaining: null,
        expiredSubscriptionEndedAt: null,
        freeRepoLockedByActivation: state.effectiveTier === 'free' && currentlyActiveProjects.length >= 1,
        subscriptionId: null,
        lifetimeSlotsTotal: state.lifetimeSlotsTotal,
        lifetimeSlotsUsed: existingProjects.filter(
          (p) => p.repository?.accessSource === 'lifetime_slot' && p.repository?.status === 'active'
        ).length,
        allowedRepoLimit: state.allowedRepoLimit,
        repositoryLimit: state.allowedRepoLimit,
        activeReposCount: currentlyActiveProjects.length,
        frozenReposCount: existingProjects.filter((p) => p.repository?.status === 'frozen').length,
        connectedCount: existingProjects.length,
        unlockedCount: Math.min(currentlyActiveProjects.length, state.allowedRepoLimit),
        remainingSlots: Math.max(0, state.allowedRepoLimit - currentlyActiveProjects.length),
        swapsUsedIn30Days: 0,
        swapsLimit30Days: getEffectiveSwapsLimitForTier(state.effectiveTier, state.monthlyActive),
        swapsRemaining30Days: getEffectiveSwapsLimitForTier(state.effectiveTier, state.monthlyActive),
        nextSwapAvailableAt: null,
        upgradePriceInr: PRICING_PLANS.starter_monthly.priceInr,
        upgradePricePaise: PRICING_PLANS.starter_monthly.pricePaise,
        premiumPurchasedAt: null,
        hasPendingPremiumOrder: false,
      };
      throw new RepositoryLimitError(
        `Repository limit reached (${currentlyActiveProjects.length}/${state.allowedRepoLimit} active on ${planMeta.name}). Cannot activate ${newActivationsNeeded} additional repository slot(s).`,
        'REPO_LIMIT_REACHED',
        errSummary,
        403
      );
    }

    let lifetimeActiveCount = existingProjects.filter(
      (p) => p.repository?.accessSource === 'lifetime_slot' && p.repository?.status === 'active'
    ).length;
    let freeActiveCount = existingProjects.filter(
      (p) => p.repository?.accessSource === 'free_slot' && p.repository?.status === 'active'
    ).length;

    const activatedProjects: Array<{
      id: string;
      name: string;
      githubOwner: string | null;
      githubRepositoryName: string | null;
      defaultBranch: string;
      visibility: string;
      analysisStatus: string;
    }> = [];

    const auditRows: Array<{
      userId: string;
      eventType: EntitlementAuditEventType;
      planTier: string;
      projectId: string;
      repoFullName: string;
      metadataJson: Prisma.InputJsonValue;
    }> = [];

    // Mark the last activated repository as active workspace focus
    await tx.project.updateMany({
      where: { ownerId: userId, isActive: true },
      data: { isActive: false },
    });

    for (let i = 0; i < uniqueSelections.length; i++) {
      const sel = uniqueSelections[i];
      const key = `${sel.owner.trim().toLowerCase()}/${sel.name.trim().toLowerCase()}`;
      const isLastFocus = i === uniqueSelections.length - 1;
      let proj = matchedExistingByFull.get(key) || null;
      const wasFrozen = proj?.repository?.status === 'frozen';

      if (!proj) {
        const createdProj = await tx.project.create({
          data: {
            ownerId: userId,
            name: sel.name,
            description: sel.description ?? null,
            githubRepositoryId: sel.githubRepoId,
            githubRepositoryName: sel.name,
            githubOwner: sel.owner,
            defaultBranch: sel.defaultBranch || 'main',
            visibility: sel.isPrivate === false ? 'public' : 'private',
            primaryLanguage: sel.language ?? null,
            analysisStatus: 'PENDING',
            isActive: isLastFocus,
          },
          include: { repository: true },
        });
        proj = createdProj;
      } else {
        proj = await tx.project.update({
          where: { id: proj.id },
          data: {
            isActive: isLastFocus,
            defaultBranch: sel.defaultBranch || proj.defaultBranch || 'main',
            visibility: sel.isPrivate === false ? 'public' : 'private',
            primaryLanguage: sel.language || proj.primaryLanguage,
            updatedAt: now,
          },
          include: { repository: true },
        });
      }

      const alreadyActiveInSlot = Boolean(proj.repository && proj.repository.status !== 'frozen');
      let accessSource: RepoAccessSource =
        (proj.repository?.accessSource as RepoAccessSource) || 'subscription_slot';
      let accessType: RepoAccessType =
        (proj.repository?.accessType as RepoAccessType) || 'standard';
      let isLifetimeLocked = Boolean(proj.repository?.isLifetimeLocked);
      let lockedAt: Date | null = proj.repository?.lockedAt || null;

      if (!alreadyActiveInSlot) {
        if (
          state.lifetimeSlotsTotal > 0 &&
          lifetimeActiveCount < state.lifetimeSlotsTotal &&
          state.effectiveTier === 'lifetime_5'
        ) {
          accessSource = 'lifetime_slot';
          accessType = 'lifetime';
          isLifetimeLocked = true;
          lockedAt = lockedAt || now;
          lifetimeActiveCount++;
        } else if (freeActiveCount === 0) {
          accessSource = 'free_slot';
          accessType = 'standard';
          isLifetimeLocked = false;
          lockedAt = null;
          freeActiveCount++;
        } else {
          accessSource = 'subscription_slot';
          accessType = 'standard';
          isLifetimeLocked = false;
          lockedAt = null;
        }
      }

      if (!proj.repository) {
        await tx.repository.create({
          data: {
            projectId: proj.id,
            githubRepoId: sel.githubRepoId,
            owner: sel.owner,
            name: sel.name,
            fullName: sel.fullName,
            url: sel.url,
            defaultBranch: sel.defaultBranch || 'main',
            isPrivate: sel.isPrivate ?? true,
            language: sel.language ?? null,
            description: sel.description ?? null,
            stars: sel.stars ?? 0,
            isFork: sel.isFork ?? false,
            status: 'active',
            accessSource,
            accessType,
            isLifetimeLocked,
            lockedAt,
          },
        });
      } else {
        await tx.repository.update({
          where: { id: proj.repository.id },
          data: {
            status: 'active',
            accessSource,
            accessType,
            isLifetimeLocked,
            lockedAt,
          },
        });
      }

      if (!alreadyActiveInSlot) {
        auditRows.push({
          userId,
          eventType: 'REPOSITORY_SLOT_ACTIVATED',
          planTier: state.effectiveTier,
          projectId: proj.id,
          repoFullName: sel.fullName,
          metadataJson: { accessSource, unfrozen: wasFrozen } as Prisma.InputJsonValue,
        });
        if (wasFrozen) {
          auditRows.push({
            userId,
            eventType: 'REPOSITORY_UNLOCKED',
            planTier: state.effectiveTier,
            projectId: proj.id,
            repoFullName: sel.fullName,
            metadataJson: {} as Prisma.InputJsonValue,
          });
        }
      }

      activatedProjects.push({
        id: proj.id,
        name: proj.name,
        githubOwner: proj.githubOwner,
        githubRepositoryName: proj.githubRepositoryName,
        defaultBranch: proj.defaultBranch,
        visibility: proj.visibility,
        analysisStatus: proj.analysisStatus,
      });
    }

    if (auditRows.length > 0) {
      await tx.entitlementAuditLog.createMany({ data: auditRows }).catch(() => {});
    }

    return activatedProjects;
  }, { maxWait: 10000, timeout: 30000 });

  const snapshot = await getUserRepoEntitlements(userId);
  return {
    activatedProjects: result,
    primaryProject: result[result.length - 1] || null,
    entitlement: snapshot.entitlement,
    slots: snapshot.slots,
  };
}

/**
 * Enforces that a target repository/project is active and NOT frozen.
 * Protects API endpoints, GitHub sync/webhooks, and MCP query tools.
 */
export async function assertProjectUnlocked(
  userId: string,
  projectId: string,
  channel: 'api' | 'mcp' | 'webhook' = 'api'
) {
  const snapshot = await getUserRepoEntitlements(userId);
  const slotInfo = snapshot.projectSlotMap.get(projectId);

  if (!slotInfo) {
    throw new PaymentVerificationError('Project not found or unauthorized.', 404, 'NOT_FOUND');
  }

  if (slotInfo.status === 'frozen' || slotInfo.isLocked) {
    if (channel === 'mcp') {
      throw new RepositoryLimitError(
        'Repository frozen — upgrade plan to resume MCP access',
        'REPOSITORY_FROZEN',
        snapshot.entitlement,
        403
      );
    }
    if (channel === 'webhook') {
      throw new RepositoryLimitError(
        'Repository frozen — upgrade plan to resume automated push & PR sync.',
        'REPOSITORY_FROZEN',
        snapshot.entitlement,
        403
      );
    }
    throw new RepositoryLimitError(
      `Repository frozen — upgrade plan to unfreeze and resume access (${slotInfo.project?.name || 'repository'}).`,
      'REPOSITORY_FROZEN',
      snapshot.entitlement,
      403
    );
  }

  return snapshot;
}

/**
 * Determines which `accessSource`, `accessType`, and `lockedAt` to stamp onto a newly connected Repository
 * based on the user's current plan tier and remaining lifetime slots.
 */
export async function assignSlotMetadataForNewRepository(userId: string, repositoryId: string) {
  const snapshot = await getUserRepoEntitlements(userId);
  const { entitlement, projects } = snapshot;

  const existingRepo = await prisma.repository.findUnique({ where: { id: repositoryId } });
  if (!existingRepo) return;

  const activeLifetimeCount = projects.filter(
    (p) =>
      p.repository &&
      p.repository.id !== repositoryId &&
      p.repository.accessSource === 'lifetime_slot' &&
      p.repository.status === 'active'
  ).length;

  const hasAvailableLifetimeSlot =
    entitlement.lifetimeSlotsTotal > 0 && activeLifetimeCount < entitlement.lifetimeSlotsTotal;

  let accessSource: RepoAccessSource = 'subscription_slot';
  let accessType: RepoAccessType = 'standard';
  let isLifetimeLocked = false;
  let lockedAt: Date | null = null;

  if (hasAvailableLifetimeSlot && entitlement.planTier === 'lifetime_5') {
    accessSource = 'lifetime_slot';
    accessType = 'lifetime';
    isLifetimeLocked = true;
    lockedAt = existingRepo.lockedAt || new Date();
  } else if (
    projects.filter(
      (p) =>
        p.repository &&
        p.repository.id !== repositoryId &&
        p.repository.accessSource === 'free_slot' &&
        p.repository.status === 'active'
    ).length === 0
  ) {
    accessSource = 'free_slot';
  }

  await prisma.repository.update({
    where: { id: repositoryId },
    data: {
      status: 'active',
      accessSource,
      accessType,
      isLifetimeLocked,
      lockedAt,
    },
  });
}

/**
 * Enforces Free-tier activation lock, Lifetime 24-hour lock, & 30-day rolling anti-abuse swap guardrail before deleting/disconnecting a repo.
 * Records a RepoSwapEvent atomically upon approval.
 */
export async function assertAndRecordRepoDisconnect(userId: string, projectId: string) {
  const snapshot = await getUserRepoEntitlements(userId);
  const { entitlement, projectSlotMap } = snapshot;
  const slotInfo = projectSlotMap.get(projectId);

  if (!slotInfo) {
    throw new PaymentVerificationError('Project not found or unauthorized.', 404, 'NOT_FOUND');
  }

  // Enforce strict Free tier anti-switching after repository sync/activation
  if (entitlement.planTier === 'free' && slotInfo.status === 'active') {
    const [projRec, analysisCount] = await Promise.all([
      prisma.project.findUnique({
        where: { id: projectId },
        select: { analysisStatus: true, lastAnalyzedAt: true },
      }),
      prisma.analysis.count({ where: { projectId } }),
    ]);
    if (
      analysisCount > 0 ||
      Boolean(projRec?.lastAnalyzedAt) ||
      (projRec?.analysisStatus && projRec.analysisStatus !== 'PENDING')
    ) {
      throw new RepositoryLimitError(
        'Your Free plan includes 1 active repository. Once activated and synced, switching repositories requires an upgrade.',
        'UPGRADE_REQUIRED',
        entitlement,
        403
      );
    }
  }

  // If repo is Lifetime locked AND past the 24-hour grace period, reject permanent disconnect/cycling
  if (slotInfo.isPermanentlyLocked) {
    throw new RepositoryLimitError(
      'This repository is permanently locked into a Lifetime slot (24-hour grace period has ended). Upgrade to Pro Monthly to expand beyond 5 lifetime slots.',
      'LIFETIME_SLOT_LOCKED',
      entitlement,
      403
    );
  }

  // Only enforce rolling 30-day anti-abuse swap cooldown when disconnecting an ACTIVE slot
  if (slotInfo.status === 'active' && entitlement.swapsRemaining30Days <= 0) {
    throw new RepositoryLimitError(
      `Swap cooldown active: maximum ${entitlement.swapsLimit30Days} repository swaps allowed per rolling 30 days on your plan.`,
      'SWAP_COOLDOWN_ACTIVE',
      entitlement,
      429
    );
  }

  const repoFullName =
    slotInfo.project?.githubOwner && slotInfo.project?.githubRepositoryName
      ? `${slotInfo.project.githubOwner}/${slotInfo.project.githubRepositoryName}`
      : slotInfo.project?.name || projectId;

  await prisma.repoSwapEvent.create({
    data: {
      userId,
      projectId,
      repoFullName,
      action: slotInfo.status === 'active' ? 'disconnect' : 'cleanup_frozen',
    },
  });

  if (slotInfo.status === 'active') {
    await logEntitlementAuditEvent({
      userId,
      eventType: 'REPOSITORY_SLOT_RELEASED',
      planTier: entitlement.planTier,
      projectId,
      repoFullName,
    });
  }
}

/**
 * Controlled server-side slot replacement (`frozen` <-> `active`).
 * Strict Rule: Free users CANNOT switch active repositories once activated (requires Upgrade);
 * Paid users (Starter / Pro / Founder within grace & swap quota) can activate open slots or swap cleanly.
 */
export async function swapActiveFreeRepository(userId: string, targetProjectId: string) {
  const snapshot = await getUserRepoEntitlements(userId);
  const { entitlement, projectSlotMap } = snapshot;
  const targetSlot = projectSlotMap.get(targetProjectId);

  if (!targetSlot) {
    throw new PaymentVerificationError('Project not found or unauthorized.', 404, 'NOT_FOUND');
  }

  if (targetSlot.status === 'active') {
    await prisma.$transaction([
      prisma.project.updateMany({
        where: { ownerId: userId, isActive: true },
        data: { isActive: false },
      }),
      prisma.project.update({
        where: { id: targetProjectId },
        data: { isActive: true },
      }),
    ]);
    return getUserRepoEntitlements(userId);
  }

  // Enforce strict Free plan lock: no silent repository switching on Free tier
  if (entitlement.planTier === 'free') {
    throw new RepositoryLimitError(
      'Your Free plan includes 1 active repository. Upgrade to activate another repository.',
      'UPGRADE_REQUIRED',
      entitlement,
      403
    );
  }

  // If paid user has an open slot (`remainingSlots > 0`), unfreeze directly without needing swap
  if (entitlement.remainingSlots > 0) {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SELECT id FROM marrownode.users WHERE id = $1 FOR UPDATE', userId);
      const isLtd =
        entitlement.planTier === 'lifetime_5' &&
        entitlement.lifetimeSlotsUsed < entitlement.lifetimeSlotsTotal;
      await tx.repository.updateMany({
        where: { projectId: targetProjectId },
        data: {
          status: 'active',
          accessSource: isLtd ? 'lifetime_slot' : 'subscription_slot',
          accessType: isLtd ? 'lifetime' : 'standard',
          isLifetimeLocked: isLtd,
          lockedAt: isLtd ? new Date() : null,
        },
      });
      await tx.project.updateMany({
        where: { ownerId: userId, isActive: true },
        data: { isActive: false },
      });
      await tx.project.update({
        where: { id: targetProjectId },
        data: { isActive: true },
      });
      await logEntitlementAuditEvent({
        userId,
        eventType: 'REPOSITORY_SLOT_ACTIVATED',
        planTier: entitlement.planTier,
        projectId: targetProjectId,
        repoFullName: targetSlot.project?.name || targetProjectId,
        metadata: { unfrozenIntoOpenSlot: true },
        tx,
      });
    }, { maxWait: 10000, timeout: 30000 });
    return getUserRepoEntitlements(userId);
  }

  // Otherwise paid user is at slot limit -> enforce rolling 30d swap limit + replace an unlocked active slot
  if (entitlement.swapsRemaining30Days <= 0) {
    throw new RepositoryLimitError(
      `Swap cooldown active: maximum ${entitlement.swapsLimit30Days} repository swaps allowed per rolling 30 days on your plan.`,
      'SWAP_COOLDOWN_ACTIVE',
      entitlement,
      429
    );
  }

  const replaceableProj = snapshot.projects.find((p) => {
    const slot = projectSlotMap.get(p.id);
    return (
      p.id !== targetProjectId &&
      p.repository?.status === 'active' &&
      !slot?.isPermanentlyLocked
    );
  });

  if (!replaceableProj?.repository) {
    throw new RepositoryLimitError(
      'All currently active slots are permanently locked Lifetime repositories. Upgrade to Pro Monthly to add more active slots.',
      'LIFETIME_SLOT_LOCKED',
      entitlement,
      403
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SELECT id FROM marrownode.users WHERE id = $1 FOR UPDATE', userId);
    await tx.repository.update({
      where: { id: replaceableProj.repository!.id },
      data: {
        status: 'frozen',
        accessSource: 'subscription_slot',
        isLifetimeLocked: false,
        lockedAt: null,
      },
    });

    await tx.repository.updateMany({
      where: { projectId: targetProjectId },
      data: {
        status: 'active',
        accessSource: 'subscription_slot',
        accessType: 'standard',
      },
    });

    await tx.project.updateMany({
      where: { ownerId: userId, isActive: true },
      data: { isActive: false },
    });

    await tx.project.update({
      where: { id: targetProjectId },
      data: { isActive: true },
    });

    await tx.repoSwapEvent.create({
      data: {
        userId,
        projectId: targetProjectId,
        repoFullName: targetSlot.project?.name || targetProjectId,
        action: 'swap',
      },
    });

    await logEntitlementAuditEvent({
      userId,
      eventType: 'REPOSITORY_LOCKED',
      planTier: entitlement.planTier,
      projectId: replaceableProj.id,
      repoFullName: replaceableProj.name,
      tx,
    });
    await logEntitlementAuditEvent({
      userId,
      eventType: 'REPOSITORY_SLOT_ACTIVATED',
      planTier: entitlement.planTier,
      projectId: targetProjectId,
      repoFullName: targetSlot.project?.name || targetProjectId,
      metadata: { swappedFromProjectId: replaceableProj.id },
      tx,
    });
  }, { maxWait: 10000, timeout: 30000 });

  return getUserRepoEntitlements(userId);
}

export const replacePaidRepositorySlot = swapActiveFreeRepository;

/**
 * Atomic and idempotent PostgreSQL transaction for finalizing BOTH:
 * - One-time ₹999 Lifetime Deal (`lifetime_5` -> 5 lifetime slots)
 * - Monthly Subscriptions (`starter_monthly` ₹90/mo -> 3 repos, `pro_monthly` ₹279/mo -> 15 repos)
 * - Preserved ₹10 test payments (`custom` -> no repo limit change)
 */
export async function finalizeVerifiedPaymentInTx(
  tx: Prisma.TransactionClient,
  params: {
    orderId: string;
    paymentId: string;
    signature?: string | null;
    webhookEventId?: string | null;
    amountPaise: number;
    currency: string;
    subscriptionId?: string | null;
    customerId?: string | null;
    subscriptionStartedAt?: Date | null;
    currentPeriodStart?: Date | null;
    currentPeriodEnd?: Date | null;
  }
) {
  const existingOrder = await tx.paymentOrder.findUnique({
    where: { orderId: params.orderId },
  });

  if (!existingOrder) {
    throw new PaymentVerificationError('Payment order record not found.', 404, 'ORDER_NOT_FOUND');
  }

  const duplicatePaymentOrder = await tx.paymentOrder.findFirst({
    where: {
      razorpayPaymentId: params.paymentId,
      orderId: { not: params.orderId },
    },
  });
  if (duplicatePaymentOrder) {
    throw new PaymentVerificationError(
      'Payment ID is already associated with another order.',
      409,
      'DUPLICATE_PAYMENT_ID'
    );
  }

  if (
    Number(params.amountPaise) !== Number(existingOrder.amount) ||
    String(params.currency).toUpperCase() !== String(existingOrder.currency).toUpperCase()
  ) {
    throw new PaymentVerificationError(
      'Payment amount or currency does not match order details.',
      400,
      'AMOUNT_MISMATCH'
    );
  }

  const now = new Date();
  const planTier = normalizePlanTier(existingOrder.planId);
  const isPaidPlan =
    Boolean(existingOrder.userId) &&
    ((existingOrder.planId === 'lifetime_5' &&
      existingOrder.amount === LIFETIME_PRICE_PAISE &&
      existingOrder.currency.toUpperCase() === PREMIUM_CURRENCY) ||
      (existingOrder.planId === 'starter_monthly' &&
        existingOrder.amount === PRICING_PLANS.starter_monthly.pricePaise) ||
      (existingOrder.planId === 'pro_monthly' &&
        existingOrder.amount === PRICING_PLANS.pro_monthly.pricePaise) ||
      (existingOrder.planId === 'premium' && existingOrder.amount === 9000));

  const updatedOrder = await tx.paymentOrder.update({
    where: { orderId: params.orderId },
    data: {
      status: 'paid',
      verificationStatus: 'verified',
      entitlementGranted: existingOrder.entitlementGranted || isPaidPlan,
      razorpayPaymentId: params.paymentId,
      ...(params.subscriptionId ? { subscriptionId: params.subscriptionId } : {}),
      ...(params.signature ? { razorpaySignature: params.signature } : {}),
      ...(params.webhookEventId ? { webhookEventId: params.webhookEventId } : {}),
      failureReason: null,
      paidAt: existingOrder.paidAt || now,
      verifiedAt: existingOrder.verifiedAt || now,
    },
  });

  let updatedUser: {
    id: string;
    planTier: string;
    isPremium: boolean;
    repositoryLimit: number;
  } | null = null;

  if (isPaidPlan && existingOrder.userId) {
    const existingUser = await tx.user.findUnique({
      where: { id: existingOrder.userId },
      select: {
        id: true,
        planTier: true,
        subscriptionStatus: true,
        subscriptionStartedAt: true,
        currentPeriodStart: true,
        currentPeriodEnd: true,
        lifetimeSlotsTotal: true,
        subscriptionId: true,
        paymentProviderCustomerId: true,
        isPremium: true,
        repositoryLimit: true,
        premiumPurchasedAt: true,
        premiumOrderId: true,
        premiumPaymentId: true,
      },
    });

    if (existingUser) {
      if (existingOrder.planId === 'lifetime_5' || existingOrder.planId === 'premium') {
        const nextLifetimeTotal = Math.max(
          LIFETIME_5_REPO_LIMIT,
          existingUser.lifetimeSlotsTotal || 0
        );
        const monthlyStillActive = isMonthlyAccessStillValid({
          planTier: normalizePlanTier(existingUser.planTier),
          subscriptionStatus: normalizeSubscriptionStatus(existingUser.subscriptionStatus),
          currentPeriodEnd: existingUser.currentPeriodEnd,
          now,
        });
        const nextPlanTier = monthlyStillActive ? existingUser.planTier : 'lifetime_5';
        const nextRepoLimit = Math.max(
          nextLifetimeTotal,
          monthlyStillActive ? existingUser.repositoryLimit : nextLifetimeTotal
        );

        updatedUser = await tx.user.update({
          where: { id: existingUser.id },
          data: {
            planTier: nextPlanTier,
            planType: nextPlanTier.toUpperCase(),
            lifetimeSlotsTotal: nextLifetimeTotal,
            isPremium: true,
            repositoryLimit: nextRepoLimit,
            premiumPurchasedAt: existingUser.premiumPurchasedAt || now,
            premiumOrderId: existingUser.premiumOrderId || existingOrder.orderId,
            premiumPaymentId: existingUser.premiumPaymentId || params.paymentId,
          },
          select: { id: true, planTier: true, isPremium: true, repositoryLimit: true },
        });
        await logEntitlementAuditEvent({
          userId: existingUser.id,
          eventType: 'PAYMENT_VERIFIED',
          planTier: 'lifetime_5',
          metadata: { orderId: existingOrder.orderId, paymentId: params.paymentId, lifetimeSlots: nextLifetimeTotal },
          tx,
        });
      } else if (isMonthlyPlanTier(planTier)) {
        const defaultPeriodEnd = new Date(now.getTime() + 31 * 24 * 60 * 60 * 1000);
        const nextPeriodStart = params.currentPeriodStart || existingUser.currentPeriodStart || now;
        const nextPeriodEnd = params.currentPeriodEnd || defaultPeriodEnd;
        const planLimit = PRICING_PLANS[planTier].repoLimit;
        const nextLimit = Math.max(planLimit, existingUser.lifetimeSlotsTotal || 0);

        updatedUser = await tx.user.update({
          where: { id: existingUser.id },
          data: {
            planTier,
            planType: planTier.toUpperCase(),
            subscriptionStatus: 'active',
            subscriptionStartedAt: params.subscriptionStartedAt || existingUser.subscriptionStartedAt || nextPeriodStart,
            currentPeriodStart: nextPeriodStart,
            currentPeriodEnd: nextPeriodEnd,
            cancelAtPeriodEnd: false,
            cancelledAt: null,
            subscriptionId:
              params.subscriptionId || existingOrder.subscriptionId || existingUser.subscriptionId,
            ...(params.customerId
              ? { paymentProviderCustomerId: params.customerId }
              : {}),
            isPremium: true,
            repositoryLimit: nextLimit,
            premiumPurchasedAt: existingUser.premiumPurchasedAt || now,
            premiumOrderId: existingOrder.orderId,
            premiumPaymentId: params.paymentId,
          },
          select: { id: true, planTier: true, isPremium: true, repositoryLimit: true },
        });
        await logEntitlementAuditEvent({
          userId: existingUser.id,
          eventType: 'PAYMENT_VERIFIED',
          planTier,
          metadata: {
            orderId: existingOrder.orderId,
            paymentId: params.paymentId,
            subscriptionId: params.subscriptionId || existingOrder.subscriptionId || null,
            currentPeriodStart: nextPeriodStart.toISOString(),
            currentPeriodEnd: nextPeriodEnd.toISOString(),
          },
          tx,
        });
        await logEntitlementAuditEvent({
          userId: existingUser.id,
          eventType: 'SUBSCRIPTION_ACTIVATED',
          planTier,
          metadata: {
            subscriptionId: params.subscriptionId || existingOrder.subscriptionId || null,
            currentPeriodEnd: nextPeriodEnd.toISOString(),
          },
          tx,
        });
      }
    }
  }

  return {
    order: updatedOrder,
    user: updatedUser,
    premiumUnlocked: Boolean(updatedUser?.isPremium),
    alreadyProcessed:
      existingOrder.status === 'paid' && existingOrder.verificationStatus === 'verified',
  };
}

export type GatewayPaymentFetcher = (
  paymentId: string,
  expectedAmountPaise?: number,
  expectedCurrency?: string
) => Promise<GatewayPaymentEntity>;

/**
 * Verifies BOTH one-time checkout callbacks (`orderId + "|" + paymentId`) and
 * recurring subscription checkout callbacks (`paymentId + "|" + subscriptionId`).
 */
export async function verifyAndFinalizeCheckoutPayment(params: {
  orderId?: string | null;
  subscriptionId?: string | null;
  paymentId: string;
  signature: string;
  authenticatedUserId?: string | null;
  keySecret?: string;
  fetchPayment?: GatewayPaymentFetcher;
  fetchSubscription?: typeof fetchSubscriptionFromGateway;
}) {
  await ensureMarrowNodeSchema();

  const orderIdTrimmed = (params.orderId || '').trim();
  const subIdTrimmed = (params.subscriptionId || '').trim();
  const paymentIdTrimmed = params.paymentId.trim();
  const signatureTrimmed = params.signature.trim();

  if (!paymentIdTrimmed || !signatureTrimmed || (!orderIdTrimmed && !subIdTrimmed)) {
    throw new PaymentVerificationError('Missing required payment verification fields.', 400);
  }

  const isSubscriptionFlow = Boolean(subIdTrimmed);
  const isValidSignature = isSubscriptionFlow
    ? verifyRazorpaySubscriptionSignature({
        paymentId: paymentIdTrimmed,
        subscriptionId: subIdTrimmed,
        signature: signatureTrimmed,
        keySecret: params.keySecret,
      })
    : verifyRazorpayPaymentSignature({
        orderId: orderIdTrimmed,
        paymentId: paymentIdTrimmed,
        signature: signatureTrimmed,
        keySecret: params.keySecret,
      });

  if (!isValidSignature) {
    await prisma.paymentOrder
      .updateMany({
        where: {
          ...(isSubscriptionFlow ? { subscriptionId: subIdTrimmed } : { orderId: orderIdTrimmed }),
          status: { not: 'paid' },
        },
        data: {
          status: 'failed',
          verificationStatus: 'failed',
          failureReason: 'Signature verification failed',
        },
      })
      .catch(() => {});

    throw new PaymentVerificationError(
      'Payment signature verification failed. Entitlement was not unlocked.',
      400,
      'INVALID_SIGNATURE'
    );
  }

  const existingOrder = isSubscriptionFlow
    ? await prisma.paymentOrder.findFirst({
        where: { subscriptionId: subIdTrimmed },
        orderBy: { createdAt: 'desc' },
      })
    : await prisma.paymentOrder.findUnique({
        where: { orderId: orderIdTrimmed },
      });

  if (!existingOrder) {
    throw new PaymentVerificationError(
      'Payment order/subscription record was not found on server.',
      404,
      'ORDER_NOT_FOUND'
    );
  }

  if (existingOrder.userId) {
    if (!params.authenticatedUserId) {
      throw new PaymentVerificationError(
        'Authentication required to verify this payment.',
        401,
        'UNAUTHORIZED'
      );
    }
    if (existingOrder.userId !== params.authenticatedUserId) {
      throw new PaymentVerificationError(
        'Forbidden: You do not own this payment order.',
        403,
        'FORBIDDEN_ORDER_OWNER'
      );
    }
  }

  const fetcher = params.fetchPayment || fetchVerifiedPaymentFromGateway;
  let gatewayPayment: GatewayPaymentEntity;
  try {
    gatewayPayment = await fetcher(
      paymentIdTrimmed,
      existingOrder.amount,
      existingOrder.currency
    );
  } catch (err: any) {
    throw new PaymentVerificationError(
      err?.error?.description ||
        err?.message ||
        'Unable to confirm payment status with Razorpay gateway.',
      502,
      'GATEWAY_VERIFICATION_FAILED'
    );
  }

  if (
    !isSubscriptionFlow &&
    gatewayPayment.order_id &&
    gatewayPayment.order_id !== existingOrder.orderId
  ) {
    throw new PaymentVerificationError(
      'Payment does not match the specified Razorpay order.',
      400,
      'ORDER_PAYMENT_MISMATCH'
    );
  }

  if (
    Number(gatewayPayment.amount) !== Number(existingOrder.amount) ||
    String(gatewayPayment.currency).toUpperCase() !== existingOrder.currency.toUpperCase()
  ) {
    throw new PaymentVerificationError(
      'Paid amount or currency does not match expected plan amount.',
      400,
      'AMOUNT_MISMATCH'
    );
  }

  if (gatewayPayment.status !== 'captured') {
    if (gatewayPayment.status === 'failed') {
      await prisma.paymentOrder
        .updateMany({
          where: { id: existingOrder.id, status: { not: 'paid' } },
          data: {
            status: 'failed',
            verificationStatus: 'failed',
            razorpayPaymentId: paymentIdTrimmed,
            failureReason: gatewayPayment.error_description || 'Payment failed at gateway.',
          },
        })
        .catch(() => {});
      throw new PaymentVerificationError(
        gatewayPayment.error_description || 'Payment failed and was not captured.',
        400,
        'PAYMENT_FAILED'
      );
    }

    await prisma.paymentOrder
      .updateMany({
        where: { id: existingOrder.id, status: { not: 'paid' } },
        data: {
          status: 'pending',
          verificationStatus: 'pending',
          razorpayPaymentId: paymentIdTrimmed,
        },
      })
      .catch(() => {});

    throw new PaymentVerificationError(
      `Payment is currently ${gatewayPayment.status} and has not been captured yet.`,
      409,
      'PAYMENT_PENDING'
    );
  }

  let customerId: string | null = null;
  let subscriptionStartedAt: Date | null = null;
  let currentPeriodStart: Date | null = null;
  let currentPeriodEnd: Date | null = null;
  if (isSubscriptionFlow && subIdTrimmed) {
    const subFetcher = params.fetchSubscription || fetchSubscriptionFromGateway;
    const subEntity = await subFetcher(subIdTrimmed).catch(() => null);
    customerId = subEntity?.customer_id || null;
    subscriptionStartedAt = subEntity?.start_at
      ? new Date(subEntity.start_at * 1000)
      : subEntity?.current_start
      ? new Date(subEntity.current_start * 1000)
      : new Date();
    currentPeriodStart = subEntity?.current_start
      ? new Date(subEntity.current_start * 1000)
      : new Date();
    currentPeriodEnd = subEntity?.current_end
      ? new Date(subEntity.current_end * 1000)
      : new Date(Date.now() + 31 * 24 * 60 * 60 * 1000);
  }

  const finalized = await prisma.$transaction((tx) =>
    finalizeVerifiedPaymentInTx(tx, {
      orderId: existingOrder.orderId,
      paymentId: paymentIdTrimmed,
      signature: signatureTrimmed,
      amountPaise: Number(gatewayPayment.amount),
      currency: String(gatewayPayment.currency).toUpperCase(),
      subscriptionId: subIdTrimmed || existingOrder.subscriptionId || null,
      customerId,
      subscriptionStartedAt,
      currentPeriodStart,
      currentPeriodEnd,
    }),
    { maxWait: 10000, timeout: 30000 }
  );

  // Immediately unfreeze / reconcile repository slots on upgrade
  if (existingOrder.userId) {
    await reconcileRepositoryFreezeState(existingOrder.userId);
  }

  return finalized;
}

/**
 * Processes Razorpay webhooks with strict HMAC-SHA256 verification and event deduplication:
 * - One-time payments: `payment.captured`, `order.paid`, `payment.failed`
 * - Monthly subscriptions: `subscription.authenticated`, `subscription.activated`,
 *   `subscription.charged`, `subscription.pending`, `subscription.halted`,
 *   `subscription.cancelled`, `subscription.completed`
 */
export async function processRazorpayWebhook(params: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  eventIdHeader?: string | null;
  webhookSecret?: string;
}) {
  await ensureMarrowNodeSchema();

  const secret =
    params.webhookSecret !== undefined
      ? params.webhookSecret.trim()
      : (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  if (!secret) {
    throw new PaymentVerificationError(
      'RAZORPAY_WEBHOOK_SECRET is not configured on the server.',
      503,
      'WEBHOOK_SECRET_MISSING'
    );
  }

  const validSig = verifyRazorpayWebhookSignature({
    rawBody: params.rawBody,
    signatureHeader: params.signatureHeader,
    webhookSecret: secret,
  });

  if (!validSig) {
    throw new PaymentVerificationError(
      'Invalid Razorpay webhook signature.',
      401,
      'INVALID_WEBHOOK_SIGNATURE'
    );
  }

  let payload: any;
  try {
    payload = JSON.parse(params.rawBody);
  } catch {
    throw new PaymentVerificationError('Invalid JSON webhook payload.', 400, 'INVALID_JSON');
  }

  const eventType = String(payload?.event || '');
  const paymentEntity = payload?.payload?.payment?.entity || null;
  const orderEntity = payload?.payload?.order?.entity || null;
  const subEntity = payload?.payload?.subscription?.entity || null;

  const orderId = String(paymentEntity?.order_id || orderEntity?.id || '').trim();
  const paymentId = String(paymentEntity?.id || '').trim();
  const subscriptionId = String(subEntity?.id || paymentEntity?.subscription_id || '').trim();
  const amountPaise = Number(paymentEntity?.amount ?? orderEntity?.amount ?? 0);
  const currency = String(paymentEntity?.currency || orderEntity?.currency || 'INR').toUpperCase();

  const eventKey =
    (params.eventIdHeader || '').trim() ||
    `${eventType}:${subscriptionId || orderId || 'none'}:${paymentId || subEntity?.status || 'none'}`;

  let affectedUserId: string | null = null;

  const result = await prisma.$transaction(async (tx) => {
    const existingDelivery = await tx.paymentWebhookEvent.findUnique({
      where: { eventKey },
    });
    if (existingDelivery) {
      return {
        ok: true,
        duplicate: true,
        eventType,
        orderId: orderId || null,
        paymentId: paymentId || null,
        subscriptionId: subscriptionId || null,
        premiumUnlocked: false,
      };
    }

    await tx.paymentWebhookEvent.create({
      data: {
        eventKey,
        eventType,
        orderId: orderId || subscriptionId || null,
        paymentId: paymentId || null,
        status: 'processed',
        payloadJson: payload,
      },
    });

    // A. Subscription lifecycle events (Starter ₹90/mo & Pro ₹279/mo)
    if (eventType.startsWith('subscription.') && subscriptionId) {
      const targetUser =
        (await tx.user.findFirst({ where: { subscriptionId } })) ||
        (subEntity?.notes?.userId
          ? await tx.user.findUnique({ where: { id: String(subEntity.notes.userId) } })
          : null);

      const linkedOrder = await tx.paymentOrder.findFirst({
        where: { subscriptionId },
        orderBy: { createdAt: 'desc' },
      });

      const resolvedUserId = targetUser?.id || linkedOrder?.userId || null;
      affectedUserId = resolvedUserId;

      if (!resolvedUserId) {
        return {
          ok: true,
          duplicate: false,
          ignored: true,
          reason: 'No matching user found for subscription webhook.',
          eventType,
          subscriptionId,
        };
      }

      const periodStart = subEntity?.current_start
        ? new Date(Number(subEntity.current_start) * 1000)
        : null;
      const periodEnd = subEntity?.current_end
        ? new Date(Number(subEntity.current_end) * 1000)
        : null;
      const startedAt = subEntity?.start_at
        ? new Date(Number(subEntity.start_at) * 1000)
        : periodStart;

      if (
        eventType === 'subscription.activated' ||
        eventType === 'subscription.charged' ||
        eventType === 'subscription.authenticated'
      ) {
        const noteTier = normalizePlanTier(
          subEntity?.notes?.planTier || linkedOrder?.planId || targetUser?.planTier
        );
        const monthlyTier: PlanTier = isMonthlyPlanTier(noteTier)
          ? noteTier
          : 'starter_monthly';
        const planLimit = PRICING_PLANS[monthlyTier].repoLimit;
        const userRec = await tx.user.findUnique({ where: { id: resolvedUserId } });
        const nextLimit = Math.max(planLimit, userRec?.lifetimeSlotsTotal || 0);
        const nowTs = new Date();
        const resolvedPeriodStart = periodStart || nowTs;
        const resolvedPeriodEnd =
          periodEnd ||
          userRec?.currentPeriodEnd ||
          new Date(nowTs.getTime() + 31 * 24 * 60 * 60 * 1000);

        await tx.user.update({
          where: { id: resolvedUserId },
          data: {
            planTier: monthlyTier,
            planType: monthlyTier.toUpperCase(),
            subscriptionStatus: 'active',
            subscriptionStartedAt: userRec?.subscriptionStartedAt || startedAt || resolvedPeriodStart,
            currentPeriodStart: resolvedPeriodStart,
            currentPeriodEnd: resolvedPeriodEnd,
            cancelAtPeriodEnd: false,
            cancelledAt: null,
            subscriptionId,
            ...(subEntity?.customer_id
              ? { paymentProviderCustomerId: String(subEntity.customer_id) }
              : {}),
            isPremium: true,
            repositoryLimit: nextLimit,
            premiumPurchasedAt: userRec?.premiumPurchasedAt || nowTs,
            ...(paymentId ? { premiumPaymentId: paymentId } : {}),
          },
        });

        await logEntitlementAuditEvent({
          userId: resolvedUserId,
          eventType:
            eventType === 'subscription.charged' && userRec?.subscriptionId === subscriptionId
              ? 'SUBSCRIPTION_RENEWED'
              : 'SUBSCRIPTION_ACTIVATED',
          planTier: monthlyTier,
          metadata: {
            subscriptionId,
            paymentId: paymentId || null,
            currentPeriodStart: resolvedPeriodStart.toISOString(),
            currentPeriodEnd: resolvedPeriodEnd.toISOString(),
          },
          tx,
        });

        if (linkedOrder) {
          await tx.paymentOrder.update({
            where: { id: linkedOrder.id },
            data: {
              status: 'paid',
              verificationStatus: 'verified',
              entitlementGranted: true,
              ...(paymentId && !linkedOrder.razorpayPaymentId
                ? { razorpayPaymentId: paymentId }
                : {}),
              webhookEventId: eventKey,
              paidAt: linkedOrder.paidAt || nowTs,
              verifiedAt: linkedOrder.verifiedAt || nowTs,
            },
          });
        }

        return {
          ok: true,
          duplicate: false,
          eventType,
          subscriptionId,
          paymentId: paymentId || null,
          premiumUnlocked: true,
        };
      }

      if (
        eventType === 'subscription.pending' ||
        eventType === 'subscription.halted' ||
        eventType === 'subscription.paused'
      ) {
        await tx.user.update({
          where: { id: resolvedUserId },
          data: {
            subscriptionStatus: 'past_due',
          },
        });
        return {
          ok: true,
          duplicate: false,
          eventType,
          subscriptionId,
          premiumUnlocked: false,
        };
      }

      if (eventType === 'subscription.expired') {
        const endedAt = subEntity?.ended_at
          ? new Date(Number(subEntity.ended_at) * 1000)
          : periodEnd || new Date();
        await tx.user.update({
          where: { id: resolvedUserId },
          data: {
            subscriptionStatus: 'expired',
            currentPeriodEnd: endedAt,
            cancelAtPeriodEnd: false,
          },
        });
        await logEntitlementAuditEvent({
          userId: resolvedUserId,
          eventType: 'SUBSCRIPTION_EXPIRED',
          planTier: targetUser?.planTier || linkedOrder?.planId || null,
          metadata: { subscriptionId, endedAt: endedAt.toISOString() },
          tx,
        });
        return {
          ok: true,
          duplicate: false,
          eventType,
          subscriptionId,
          premiumUnlocked: false,
        };
      }

      if (eventType === 'subscription.cancelled' || eventType === 'subscription.completed') {
        const nowTs = new Date();
        const endedOrPeriodEnd = subEntity?.ended_at
          ? new Date(Number(subEntity.ended_at) * 1000)
          : periodEnd || targetUser?.currentPeriodEnd || nowTs;
        const alreadyEnded = endedOrPeriodEnd <= nowTs || eventType === 'subscription.completed';
        await tx.user.update({
          where: { id: resolvedUserId },
          data: {
            subscriptionStatus: alreadyEnded ? 'expired' : 'canceled',
            cancelAtPeriodEnd: !alreadyEnded,
            cancelledAt: targetUser?.cancelledAt || nowTs,
            currentPeriodEnd: endedOrPeriodEnd,
          },
        });
        await logEntitlementAuditEvent({
          userId: resolvedUserId,
          eventType: alreadyEnded ? 'SUBSCRIPTION_EXPIRED' : 'SUBSCRIPTION_CANCELLED',
          planTier: targetUser?.planTier || linkedOrder?.planId || null,
          metadata: { subscriptionId, effectiveEnd: endedOrPeriodEnd.toISOString() },
          tx,
        });
        return {
          ok: true,
          duplicate: false,
          eventType,
          subscriptionId,
          premiumUnlocked: false,
        };
      }
    }

    // B. One-time Payment Events (₹999 Lifetime Deal & ₹10 custom test)
    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      if (!orderId || !paymentId) {
        return {
          ok: true,
          duplicate: false,
          ignored: true,
          reason: 'Missing order_id or payment_id in captured payload.',
          eventType,
        };
      }

      const existingOrder = await tx.paymentOrder.findUnique({
        where: { orderId },
      });

      if (!existingOrder) {
        return {
          ok: true,
          duplicate: false,
          ignored: true,
          reason: 'Order not found in MarrowNode database.',
          eventType,
          orderId,
        };
      }

      affectedUserId = existingOrder.userId || null;

      if (
        Number(amountPaise) !== Number(existingOrder.amount) ||
        currency !== existingOrder.currency.toUpperCase()
      ) {
        await tx.paymentOrder.update({
          where: { orderId },
          data: { failureReason: 'Webhook amount/currency mismatch' },
        });
        throw new PaymentVerificationError(
          'Webhook amount or currency mismatch.',
          400,
          'AMOUNT_MISMATCH'
        );
      }

      const finalized = await finalizeVerifiedPaymentInTx(tx, {
        orderId,
        paymentId,
        webhookEventId: eventKey,
        amountPaise,
        currency,
      });

      return {
        ok: true,
        duplicate: false,
        eventType,
        orderId,
        paymentId,
        premiumUnlocked: finalized.premiumUnlocked,
      };
    }

    if (eventType === 'payment.failed' && orderId) {
      await tx.paymentOrder.updateMany({
        where: {
          orderId,
          status: { not: 'paid' },
          entitlementGranted: false,
        },
        data: {
          status: 'failed',
          verificationStatus: 'failed',
          ...(paymentId ? { razorpayPaymentId: paymentId } : {}),
          webhookEventId: eventKey,
          failureReason:
            paymentEntity?.error_description ||
            paymentEntity?.error_reason ||
            'Payment failed',
        },
      });

      return {
        ok: true,
        duplicate: false,
        eventType,
        orderId,
        paymentId: paymentId || null,
        premiumUnlocked: false,
      };
    }

    return {
      ok: true,
      duplicate: false,
      ignored: true,
      eventType,
      orderId: orderId || null,
      paymentId: paymentId || null,
      premiumUnlocked: false,
    };
  }, { maxWait: 10000, timeout: 30000 });

  if (affectedUserId && !result.duplicate) {
    await reconcileRepositoryFreezeState(affectedUserId);
  }

  return result;
}

export type GatewayOrderPaymentsFetcher = (orderId: string) => Promise<GatewayPaymentEntity[]>;

/**
 * Payment reconciliation & recovery:
 * Checks pending/created orders AND active Razorpay subscriptions owned by `userId`
 * directly against Razorpay's API so callback failures never leave paid users locked.
 */
export async function reconcilePendingPaymentsForUser(params: {
  userId: string;
  orderId?: string | null;
  fetchOrderPayments?: GatewayOrderPaymentsFetcher;
  fetchSubscription?: typeof fetchSubscriptionFromGateway;
}) {
  await ensureMarrowNodeSchema();

  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: {
      id: true,
      planTier: true,
      subscriptionStatus: true,
      subscriptionId: true,
      isPremium: true,
      repositoryLimit: true,
    },
  });

  if (!user) {
    throw new PaymentVerificationError('User not found.', 404, 'USER_NOT_FOUND');
  }

  const candidateOrders = await prisma.paymentOrder.findMany({
    where: {
      userId: params.userId,
      ...(params.orderId ? { orderId: params.orderId } : {}),
      planId: { in: ['lifetime_5', 'starter_monthly', 'pro_monthly', 'premium'] },
      status: { in: ['created', 'pending'] },
      createdAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
    },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });

  const fetcher = params.fetchOrderPayments || fetchOrderPaymentsFromGateway;
  const subFetcher = params.fetchSubscription || fetchSubscriptionFromGateway;
  let recoveredOrderId: string | null = null;
  let recoveredPaymentId: string | null = null;
  let latestStatus: 'paid' | 'pending' | 'failed' | 'none' =
    user.isPremium ? 'paid' : candidateOrders.length === 0 ? 'none' : 'pending';
  let failureReason: string | null = null;

  for (const order of candidateOrders) {
    try {
      if (order.subscriptionId) {
        const sub = await subFetcher(order.subscriptionId);
        if (sub.status === 'active' || sub.status === 'authenticated') {
          const periodStart = sub.current_start ? new Date(sub.current_start * 1000) : new Date();
          const periodEnd = sub.current_end ? new Date(sub.current_end * 1000) : null;
          const result = await prisma.$transaction((tx) =>
            finalizeVerifiedPaymentInTx(tx, {
              orderId: order.orderId,
              paymentId: `sub_pay_${sub.id}_${Date.now()}`,
              subscriptionId: sub.id,
              customerId: sub.customer_id,
              subscriptionStartedAt: sub.start_at ? new Date(sub.start_at * 1000) : periodStart,
              currentPeriodStart: periodStart,
              currentPeriodEnd: periodEnd,
              amountPaise: order.amount,
              currency: order.currency,
            }),
            { maxWait: 10000, timeout: 30000 }
          );
          recoveredOrderId = result.order.orderId;
          recoveredPaymentId = result.order.razorpayPaymentId;
          latestStatus = 'paid';
          break;
        }
        continue;
      }

      const payments = await fetcher(order.orderId);
      const captured = payments.find(
        (p) =>
          p.status === 'captured' &&
          Number(p.amount) === order.amount &&
          String(p.currency).toUpperCase() === order.currency.toUpperCase()
      );

      if (captured) {
        const result = await prisma.$transaction((tx) =>
          finalizeVerifiedPaymentInTx(tx, {
            orderId: order.orderId,
            paymentId: captured.id,
            amountPaise: Number(captured.amount),
            currency: String(captured.currency).toUpperCase(),
          }),
          { maxWait: 10000, timeout: 30000 }
        );
        recoveredOrderId = result.order.orderId;
        recoveredPaymentId = captured.id;
        latestStatus = 'paid';
        break;
      }

      const failedAttempt = payments.find((p) => p.status === 'failed');
      if (failedAttempt && payments.every((p) => p.status === 'failed')) {
        failureReason =
          failedAttempt.error_description || failedAttempt.error_reason || 'Payment failed.';
        await prisma.paymentOrder.updateMany({
          where: { orderId: order.orderId, status: { not: 'paid' } },
          data: {
            status: 'failed',
            verificationStatus: 'failed',
            failureReason,
          },
        });
        if (latestStatus !== 'paid') latestStatus = 'failed';
      }
    } catch {
      // Keep status pending cleanly if gateway temporarily unreachable
    }
  }

  const snapshot = await getUserRepoEntitlements(params.userId);
  return {
    recovered: Boolean(recoveredOrderId),
    recoveredOrderId,
    recoveredPaymentId,
    latestStatus: snapshot.entitlement.isPremium ? 'paid' : latestStatus,
    failureReason,
    entitlement: snapshot.entitlement,
    slots: snapshot.slots,
  };
}
