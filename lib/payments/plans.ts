export type PlanTier = 'free' | 'starter_monthly' | 'pro_monthly' | 'lifetime_5';
export type SubscriptionStatus = 'active' | 'past_due' | 'canceled' | 'expired' | 'none';
export type RepoStatus = 'active' | 'frozen';
export type RepoAccessSource = 'free_slot' | 'subscription_slot' | 'lifetime_slot';
export type RepoAccessType = 'standard' | 'lifetime';
export type EntitlementAuditEventType =
  | 'PLAN_SELECTED'
  | 'CHECKOUT_STARTED'
  | 'PAYMENT_VERIFIED'
  | 'SUBSCRIPTION_ACTIVATED'
  | 'SUBSCRIPTION_RENEWED'
  | 'SUBSCRIPTION_CANCELLED'
  | 'SUBSCRIPTION_EXPIRED'
  | 'PLAN_DOWNGRADED'
  | 'REPOSITORY_SLOT_ACTIVATED'
  | 'REPOSITORY_SLOT_RELEASED'
  | 'REPOSITORY_LOCKED'
  | 'REPOSITORY_UNLOCKED';

export const FREE_REPO_LIMIT = 1;
export const STARTER_MONTHLY_REPO_LIMIT = 3;
export const PRO_MONTHLY_REPO_LIMIT = 15;
export const LIFETIME_5_REPO_LIMIT = 5;

export const LIFETIME_GRACE_PERIOD_HOURS = 24;
export const LIFETIME_GRACE_PERIOD_MS = LIFETIME_GRACE_PERIOD_HOURS * 60 * 60 * 1000;
export const SWAP_WINDOW_DAYS = 30;
export const SWAP_WINDOW_MS = SWAP_WINDOW_DAYS * 24 * 60 * 60 * 1000;
export const MAX_REPO_SWAPS_PER_30_DAYS = 2;

export interface PricingPlanConfig {
  id: PlanTier;
  name: string;
  shortName: string;
  priceInr: number;
  pricePaise: number;
  currency: 'INR';
  billingType: 'free' | 'recurring_monthly' | 'one_time_lifetime';
  billingInterval: 'NONE' | 'MONTHLY' | 'ONE_TIME';
  durationType: 'UNLIMITED' | 'CURRENT_BILLING_PERIOD' | 'LIFETIME';
  maxActiveRepositories: number;
  repoLimit: number;
  isLifetime: boolean;
  badge?: string;
  tagline: string;
  features: string[];
}

export const PRICING_PLANS: Record<PlanTier, PricingPlanConfig> = {
  free: {
    id: 'free',
    name: 'Free',
    shortName: 'Free',
    priceInr: 0,
    pricePaise: 0,
    currency: 'INR',
    billingType: 'free',
    billingInterval: 'NONE',
    durationType: 'UNLIMITED',
    maxActiveRepositories: FREE_REPO_LIMIT,
    repoLimit: FREE_REPO_LIMIT,
    isLifetime: false,
    tagline: 'Ongoing free access for 1 repository.',
    features: [
      '1 active repository',
      'Basic MCP context & codebase graph',
      'Manual repository sync',
    ],
  },
  starter_monthly: {
    id: 'starter_monthly',
    name: 'Starter Monthly',
    shortName: 'Starter',
    priceInr: 90,
    pricePaise: 9000,
    currency: 'INR',
    billingType: 'recurring_monthly',
    billingInterval: 'MONTHLY',
    durationType: 'CURRENT_BILLING_PERIOD',
    maxActiveRepositories: STARTER_MONTHLY_REPO_LIMIT,
    repoLimit: STARTER_MONTHLY_REPO_LIMIT,
    isLifetime: false,
    tagline: 'Up to 3 active repositories · Choose the repos you want.',
    features: [
      'Up to 3 active repositories',
      'Auto-sync on push',
      'Full MCP access across active repos',
      'Cancel anytime · Monthly billing',
    ],
  },
  pro_monthly: {
    id: 'pro_monthly',
    name: 'Pro Monthly',
    shortName: 'Pro',
    priceInr: 279,
    pricePaise: 27900,
    currency: 'INR',
    billingType: 'recurring_monthly',
    billingInterval: 'MONTHLY',
    durationType: 'CURRENT_BILLING_PERIOD',
    maxActiveRepositories: PRO_MONTHLY_REPO_LIMIT,
    repoLimit: PRO_MONTHLY_REPO_LIMIT,
    isLifetime: false,
    badge: 'Most Popular',
    tagline: 'For active developers and multi-service teams.',
    features: [
      'Up to 15 active repositories',
      'Priority indexing queue',
      'Full MCP access & PR impact checks',
      'Cancel anytime · Monthly billing',
    ],
  },
  lifetime_5: {
    id: 'lifetime_5',
    name: 'Founder Lifetime Deal',
    shortName: 'Lifetime',
    priceInr: 999,
    pricePaise: 99900,
    currency: 'INR',
    billingType: 'one_time_lifetime',
    billingInterval: 'ONE_TIME',
    durationType: 'LIFETIME',
    maxActiveRepositories: LIFETIME_5_REPO_LIMIT,
    repoLimit: LIFETIME_5_REPO_LIMIT,
    isLifetime: true,
    badge: 'Limited Founder Deal',
    tagline: 'Up to 5 selected repositories forever.',
    features: [
      'Up to 5 selected repositories forever',
      'One-time ₹999 payment · No recurring fees',
      '24-hour grace period before slot lock',
      'Full MCP access forever on locked repos',
    ],
  },
};

export const ORDERED_PRICING_PLANS: PricingPlanConfig[] = [
  PRICING_PLANS.free,
  PRICING_PLANS.starter_monthly,
  PRICING_PLANS.pro_monthly,
  PRICING_PLANS.lifetime_5,
];

export function normalizePlanTier(raw?: string | null): PlanTier {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'starter_monthly' || val === 'starter') return 'starter_monthly';
  if (val === 'pro_monthly' || val === 'pro') return 'pro_monthly';
  if (val === 'lifetime_5' || val === 'lifetime' || val === 'premium') return 'lifetime_5';
  return 'free';
}

export function normalizeSubscriptionStatus(raw?: string | null): SubscriptionStatus {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'active' || val === 'authenticated') return 'active';
  if (val === 'past_due' || val === 'pending' || val === 'halted') return 'past_due';
  if (val === 'expired') return 'expired';
  if (val === 'canceled' || val === 'cancelled' || val === 'completed') {
    return 'canceled';
  }
  return 'none';
}

export function isMonthlyPlanTier(tier: PlanTier): tier is 'starter_monthly' | 'pro_monthly' {
  return tier === 'starter_monthly' || tier === 'pro_monthly';
}

export function isMonthlyAccessStillValid(params: {
  planTier: PlanTier;
  subscriptionStatus: SubscriptionStatus;
  currentPeriodEnd?: Date | string | null;
  now?: Date;
}): boolean {
  if (!isMonthlyPlanTier(params.planTier)) return false;
  const now = params.now || new Date();
  if (!params.currentPeriodEnd) return false;
  const end = new Date(params.currentPeriodEnd);
  if (Number.isNaN(end.getTime()) || end <= now) return false;

  // Both 'active' and 'canceled' (cancelled at period end) remain valid until currentPeriodEnd
  return params.subscriptionStatus === 'active' || params.subscriptionStatus === 'canceled';
}
