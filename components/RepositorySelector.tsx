'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Card, CardHeader, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { createClient } from '@/utils/supabase/client';
import { getAppOrigin } from '@/lib/origin';
import type { EntitlementSummary } from '@/lib/payments/entitlements';
import {
  Github,
  Search,
  Lock,
  Globe,
  GitFork,
  Star,
  Clock,
  ArrowRight,
  AlertCircle,
  RefreshCw,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Code2,
  Sparkles,
  Crown,
  X,
  ArrowLeftRight,
  Unlock,
  Infinity as InfinityIcon,
} from 'lucide-react';

export interface RepositoryItem {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  ownerAvatarUrl: string;
  description: string | null;
  htmlUrl: string;
  defaultBranch: string;
  isPrivate: boolean;
  isFork: boolean;
  language: string | null;
  stargazersCount: number;
  forksCount: number;
  updatedAt: string;
  pushedAt: string;
  alreadyConnected?: boolean;
  slotNumber?: number | null;
  isLockedForConnect?: boolean;
  repoStatus?: 'active' | 'frozen' | null;
  accessSource?: string | null;
  accessType?: string | null;
  isLifetimeLocked?: boolean;
}

interface RepositorySelectorProps {
  onRepositoryConnected?: (project: any, repository: any) => void;
  onUpgradeClick?: () => void;
  onCancel?: () => void;
  className?: string;
}

type FilterType = 'all' | 'owned' | 'private' | 'forks';

interface ClientRepoCache {
  repositories: RepositoryItem[];
  hasMore: boolean;
  githubUsername?: string;
  entitlement?: EntitlementSummary | null;
  timestamp: number;
}
const repoCache = new Map<string, ClientRepoCache>();
const CLIENT_REPO_TTL_MS = 60 * 1000;

export function RepositorySelector({
  onRepositoryConnected,
  onUpgradeClick,
  onCancel,
  className = '',
}: RepositorySelectorProps) {
  const [repositories, setRepositories] = useState<RepositoryItem[]>([]);
  const [entitlement, setEntitlement] = useState<EntitlementSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorType, setErrorType] = useState<string | null>(null);
  const [requiresReconnect, setRequiresReconnect] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [githubUsername, setGithubUsername] = useState<string | null>(null);

  // Filter & Search state
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterType>('all');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);

  // Selection & Connect state
  const [selectedRepo, setSelectedRepo] = useState<RepositoryItem | null>(null);
  const [batchSelectedMap, setBatchSelectedMap] = useState<Record<string, RepositoryItem>>({});
  const [confirmLifetimeLock, setConfirmLifetimeLock] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connectUpgradeRequired, setConnectUpgradeRequired] = useState(false);

  // Safe reconnect handler via Supabase OAuth with prompt=consent
  const handleReconnectGitHub = useCallback(async () => {
    setIsReconnecting(true);
    repoCache.clear();
    try {
      const supabase = createClient();
      const origin = getAppOrigin();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'github',
        options: {
          redirectTo: `${origin}/auth/callback?next=/dashboard?openRepoSelector=true`,
          scopes: 'read:user repo',
          queryParams: {
            prompt: 'consent',
          },
        },
      });

      if (error) {
        window.location.href = `/auth?reconnect=true&next=${encodeURIComponent('/dashboard?openRepoSelector=true')}`;
      }
    } catch {
      window.location.href = `/auth?reconnect=true&next=${encodeURIComponent('/dashboard?openRepoSelector=true')}`;
    }
  }, []);

  // Fetch repositories from API
  const fetchRepos = useCallback(
    async (targetPage = 1, append = false, bypassCache = false) => {
      const cacheKey = `${filter}:${search.trim()}:${targetPage}`;

      if (!append && !bypassCache) {
        const cached = repoCache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < CLIENT_REPO_TTL_MS) {
          setRepositories(cached.repositories);
          setHasMore(cached.hasMore);
          if (cached.githubUsername) setGithubUsername(cached.githubUsername);
          if (cached.entitlement) setEntitlement(cached.entitlement);
          setPage(targetPage);
          setLoading(false);
          return;
        }
      }

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setError(null);
      }

      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          per_page: '20',
          filter,
        });
        if (search.trim()) {
          params.set('search', search.trim());
        }

        const res = await fetch(`/api/github/repositories?${params.toString()}`, {
          cache: 'no-store',
        });
        const data = await res.json();

        if (!res.ok) {
          repoCache.clear();
          setError(data.error || 'Unable to load repositories. Try again.');
          setErrorType(data.connectionStatus || (data.isRateLimit ? 'rate_limit' : 'error'));
          setRequiresReconnect(
            Boolean(data.requiresReconnect) ||
              data.connectionStatus === 'token_expired' ||
              data.connectionStatus === 'token_missing' ||
              data.connectionStatus === 'not_connected' ||
              data.connectionStatus === 'account_mismatch' ||
              data.connectionStatus === 'permission_denied'
          );
          setRepositories([]);
          return;
        }

        if (data.githubUsername) {
          if (githubUsername && githubUsername !== data.githubUsername) {
            repoCache.clear();
          }
          setGithubUsername(data.githubUsername);
        }

        if (data.entitlement) {
          setEntitlement(data.entitlement);
        }

        if (append) {
          setRepositories((prev) => [...prev, ...(data.repositories || [])]);
        } else {
          setRepositories(data.repositories || []);
          repoCache.set(cacheKey, {
            repositories: data.repositories || [],
            hasMore: Boolean(data.hasMore),
            githubUsername: data.githubUsername,
            entitlement: data.entitlement || null,
            timestamp: Date.now(),
          });
        }

        setPage(targetPage);
        setHasMore(Boolean(data.hasMore));
        setRequiresReconnect(false);
      } catch (err: any) {
        setError(err?.message || 'Unable to load repositories. Try again.');
        setErrorType('error');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [filter, search, githubUsername]
  );

  // Initial fetch and on filter/search change (with debounce on search)
  useEffect(() => {
    const handler = setTimeout(() => {
      fetchRepos(1, false);
    }, 200);

    return () => clearTimeout(handler);
  }, [fetchRepos]);

  // Connect repository action
  const handleConnectRepository = async () => {
    if (!selectedRepo) return;

    setIsConnecting(true);
    setConnectError(null);
    setConnectUpgradeRequired(false);

    try {
      const res = await fetch('/api/github/repositories/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner: selectedRepo.owner,
          name: selectedRepo.name,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        if (data.entitlement) setEntitlement(data.entitlement);
        setConnectUpgradeRequired(Boolean(data.upgradeRequired));
        setConnectError(data.error || 'Failed to connect repository.');
        setIsConnecting(false);
        return;
      }

      repoCache.clear();
      if (data.entitlement) setEntitlement(data.entitlement);

      if (onRepositoryConnected) {
        onRepositoryConnected(data.project, data.repository);
      }
    } catch (err: any) {
      setConnectError(err?.message || 'Failed to connect repository.');
      setIsConnecting(false);
    }
  };

  const handleTriggerUpgrade = () => {
    repoCache.clear();
    if (onUpgradeClick) {
      onUpgradeClick();
    }
  };

  const tier = entitlement?.planTier || 'free';
  const activeReposCount = entitlement?.activeReposCount ?? entitlement?.connectedCount ?? 0;
  const repoLimit = entitlement?.allowedRepoLimit ?? entitlement?.repositoryLimit ?? 1;
  const remainingSlots = entitlement?.remainingSlots ?? Math.max(0, repoLimit - activeReposCount);
  const isAtFreeLimit = Boolean(entitlement && tier === 'free' && remainingSlots <= 0);
  const isAtPaidLimit = Boolean(entitlement && tier !== 'free' && remainingSlots <= 0);
  const batchSelectedList = Object.values(batchSelectedMap);
  const batchSelectedCount = batchSelectedList.length;
  const batchNeedsLifetimeConfirm = Boolean(
    tier === 'lifetime_5' && batchSelectedList.some((r) => !r.alreadyConnected || r.repoStatus === 'frozen')
  );

  const toggleBatchSelection = (repo: RepositoryItem) => {
    if (repo.isLockedForConnect) {
      setConnectError('This repository is locked on your current plan. Upgrade to activate another repository.');
      setConnectUpgradeRequired(true);
      setSelectedRepo(repo);
      return;
    }
    const key = repo.fullName.toLowerCase();
    setBatchSelectedMap((prev) => {
      if (prev[key]) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      if (Object.keys(prev).length >= remainingSlots) {
        return prev;
      }
      return { ...prev, [key]: repo };
    });
  };

  const handleActivateSelectedBatch = async () => {
    if (batchSelectedList.length === 0) return;
    setIsConnecting(true);
    setConnectError(null);
    setConnectUpgradeRequired(false);

    try {
      const res = await fetch('/api/github/repositories/activate-slots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repositories: batchSelectedList.map((r) => ({ owner: r.owner, name: r.name })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.entitlement) setEntitlement(data.entitlement);
        setConnectUpgradeRequired(Boolean(data.upgradeRequired));
        setConnectError(data.error || 'Failed to activate selected repositories.');
        setIsConnecting(false);
        return;
      }

      repoCache.clear();
      setBatchSelectedMap({});
      if (data.entitlement) setEntitlement(data.entitlement);
      if (onRepositoryConnected) {
        onRepositoryConnected(data.project, data.repository);
      }
    } catch (err: any) {
      setConnectError(err?.message || 'Failed to activate selected repositories.');
      setIsConnecting(false);
    }
  };
  const needsLifetimeConfirmation = Boolean(
    selectedRepo &&
      tier === 'lifetime_5' &&
      !selectedRepo.alreadyConnected &&
      !selectedRepo.isLockedForConnect
  );
  const showUpgradePromptForSelected = Boolean(
    selectedRepo && (connectUpgradeRequired || selectedRepo.isLockedForConnect)
  );

  return (
    <Card
      className={`overflow-hidden font-sans rounded-t-2xl sm:rounded-xl border-border dark:border-[#28352C] bg-surface dark:bg-[#121814] shadow-xl ${className}`}
    >
      {/* Top Modal Header */}
      <CardHeader className="bg-surface-subtle/90 dark:bg-[#161E19] p-4 sm:px-5 sm:py-4 border-b border-border dark:border-[#243028]">
        <div className="w-full flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-surface border border-border dark:bg-[#1C2720] dark:border-[#2F4035] flex items-center justify-center text-forest dark:text-[#86EFAC] shrink-0 shadow-2xs">
              <Github className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold tracking-tight text-text-primary dark:text-white leading-snug">
                Select GitHub Repository
              </h2>
              <p className="text-xs text-text-muted mt-0.5 leading-snug">
                Choose a repository from your GitHub account to connect to MarrowNode.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 flex-wrap">
            {githubUsername && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface border border-border dark:bg-[#1C251F] dark:border-[#2D3B32] text-[11px]">
                <span className="w-1.5 h-1.5 rounded-full bg-forest dark:bg-[#7CE0A3] shrink-0" />
                <span className="font-mono text-text-primary dark:text-[#E2E8E3] truncate max-w-[150px]">
                  @{githubUsername}
                </span>
                <button
                  type="button"
                  onClick={handleReconnectGitHub}
                  disabled={isReconnecting}
                  className="ml-1 inline-flex items-center gap-1 text-forest dark:text-[#86EFAC] hover:underline font-sans font-medium cursor-pointer"
                  title="Switch GitHub account"
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>{isReconnecting ? 'Switching…' : 'Switch'}</span>
                </button>
              </div>
            )}

            {onCancel && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onCancel}
                className="h-8 px-2.5 text-xs text-text-secondary hover:text-text-primary dark:text-[#C6CDC7] dark:hover:text-white gap-1"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </Button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-4 sm:p-6 space-y-4 font-sans">
        {/* Plan Status / Upgrade Banner */}
        {entitlement && (
          tier !== 'free' ? (
            <div className="rounded-xl border border-forest/35 bg-forest/8 dark:bg-[#15241B] dark:border-[#2D523B] px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
              <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-md bg-forest/15 border border-forest/30 flex items-center justify-center text-forest dark:bg-[#1E3A29] dark:border-[#3A6A4C] dark:text-[#86EFAC] shrink-0">
                  <Crown className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-text-primary dark:text-white">
                      {entitlement.planName}
                    </span>
                    <Badge variant="success" size="xs" className="font-mono">
                      {tier === 'lifetime_5'
                        ? `${entitlement.lifetimeSlotsUsed}/5 Lifetime Repos locked`
                        : `${activeReposCount}/${repoLimit} Active Repos used`}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-text-secondary dark:text-[#A8B7AE]">
                    {isAtPaidLimit
                      ? `All ${repoLimit} active slots are in use. Upgrade tier to add more concurrent repositories.`
                      : `Your ${entitlement.planName} plan includes up to ${repoLimit} active repositories. Choose the repositories you want (${remainingSlots} ${
                          remainingSlots === 1 ? 'slot' : 'slots'
                        } available).`}
                  </p>
                </div>
              </div>
              {isAtPaidLimit && tier !== 'pro_monthly' && onUpgradeClick ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleTriggerUpgrade}
                  className="text-xs h-8 shrink-0"
                >
                  Upgrade Plan
                </Button>
              ) : (
                <Badge variant="forest" size="xs" className="self-start sm:self-center shrink-0">
                  {tier === 'lifetime_5' ? 'Lifetime Access' : 'Subscription Active'}
                </Badge>
              )}
            </div>
          ) : isAtFreeLimit && onUpgradeClick ? (
            <div className="rounded-xl border border-forest/40 bg-gradient-to-br from-forest/8 via-surface to-surface dark:from-[#1A2920] dark:via-[#141C17] dark:to-[#121814] dark:border-[#385E46] p-4 shadow-sm space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="neutral" size="xs" className="font-mono">
                      <Lock className="w-2.5 h-2.5 text-copper" />
                      Free Plan · {activeReposCount}/1 Active Repo
                    </Badge>
                    <Badge variant="forest" size="xs">
                      From ₹90/mo or ₹999 Lifetime
                    </Badge>
                  </div>
                  <h3 className="text-sm font-bold text-text-primary dark:text-white">
                    Your Free Repository Is Active — Upgrade to Activate Another
                  </h3>
                  <p className="text-xs text-text-secondary dark:text-[#A9B5AD] leading-relaxed">
                    Your Free plan includes 1 active repository. Upgrade to Starter (₹90/mo · up to 3 active repos), Pro (₹279/mo · up to 15 active repos), or Founder Lifetime (₹999 one-time · up to 5 selected repos) to activate another repository.
                  </p>
                </div>

                {!selectedRepo && (
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={handleTriggerUpgrade}
                    className="w-full sm:w-auto h-10 px-4 text-xs font-semibold rounded-lg bg-charcoal text-white dark:bg-[#2E6F4E] dark:hover:bg-[#37825C] dark:border-[#4B9B72] shadow-xs gap-1.5 shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span>View Upgrade Plans</span>
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-border bg-surface-subtle/60 dark:bg-[#17201A] dark:border-[#253229] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-text-secondary dark:text-[#C6CDC7]">
                <Unlock className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC] shrink-0" />
                <span>
                  <strong className="text-text-primary dark:text-white">
                    Choose 1 repository to get started:
                  </strong>{' '}
                  Free plan includes 1 active repository, or upgrade anytime (Starter ₹90/mo · Pro ₹279/mo · Founder ₹999).
                </span>
              </div>
              {onUpgradeClick && (
                <button
                  type="button"
                  onClick={handleTriggerUpgrade}
                  className="text-xs font-semibold text-forest dark:text-[#86EFAC] hover:underline shrink-0"
                >
                  View Plans →
                </button>
              )}
            </div>
          )
        )}

        {/* Step 1: Selected Repository Detail & Action Card */}
        {selectedRepo && (
          <div className="rounded-xl border border-border dark:border-[#2A3930] bg-surface-subtle/50 dark:bg-[#161F19] p-4 sm:p-5 space-y-4 animate-in fade-in-0 duration-150">
            {/* Repo Identity Row */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm sm:text-base font-bold text-text-primary dark:text-white break-all">
                    {selectedRepo.fullName}
                  </span>
                  <Badge variant="neutral" size="xs" className="gap-1 shrink-0">
                    {selectedRepo.isPrivate ? (
                      <>
                        <Lock className="w-3 h-3 text-copper" /> Private
                      </>
                    ) : (
                      <>
                        <Globe className="w-3 h-3 text-forest dark:text-[#86EFAC]" /> Public
                      </>
                    )}
                  </Badge>
                  {selectedRepo.isFork && (
                    <Badge variant="neutral" size="xs" className="gap-1 shrink-0">
                      <GitFork className="w-3 h-3" /> Fork
                    </Badge>
                  )}
                  {selectedRepo.alreadyConnected && !selectedRepo.isLockedForConnect && (
                    <Badge variant="success" size="xs" className="gap-1 shrink-0">
                      <CheckCircle2 className="w-3 h-3" /> Repo {selectedRepo.slotNumber}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-text-secondary dark:text-[#A4B0A8] leading-relaxed">
                  {selectedRepo.description || 'No repository description provided.'}
                </p>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSelectedRepo(null);
                  setConfirmLifetimeLock(false);
                  setConnectError(null);
                  setConnectUpgradeRequired(false);
                }}
                className="text-xs h-8 px-2.5 shrink-0"
              >
                Change
              </Button>
            </div>

            {/* Repository Metadata Strip */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-text-muted pt-3 border-t border-border/60 dark:border-[#243229]">
              <span className="inline-flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC]" />
                <span>
                  Branch:{' '}
                  <strong className="text-text-primary dark:text-white font-medium">
                    {selectedRepo.defaultBranch}
                  </strong>
                </span>
              </span>

              {selectedRepo.language && (
                <span className="inline-flex items-center gap-1.5">
                  <Code2 className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC]" />
                  <span>
                    Language:{' '}
                    <strong className="text-text-primary dark:text-white font-medium">
                      {selectedRepo.language}
                    </strong>
                  </span>
                </span>
              )}

              <span className="inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                <span>Updated {new Date(selectedRepo.updatedAt).toLocaleDateString()}</span>
              </span>

              <a
                href={selectedRepo.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-forest dark:text-[#86EFAC] hover:underline sm:ml-auto"
              >
                <span>View on GitHub</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            {/* Action Area: Upgrade / Unfreeze vs Lifetime Slot Lock Notice vs Connect CTA */}
            {showUpgradePromptForSelected ? (
              <div className="rounded-xl border border-forest/45 bg-gradient-to-b from-forest/8 to-surface dark:from-[#1A2920] dark:to-[#121914] dark:border-[#396248] p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-forest/15 border border-forest/30 flex items-center justify-center text-forest dark:bg-[#1F3929] dark:border-[#3A6A4C] dark:text-[#86EFAC] shrink-0">
                      <Crown className="w-4 h-4" />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-text-primary dark:text-white">
                          {selectedRepo.repoStatus === 'frozen'
                            ? 'Repository Frozen on Current Plan'
                            : `Repository Limit Reached (${activeReposCount}/${repoLimit})`}
                        </span>
                        <Badge variant="copper" size="xs">
                          Upgrade Required
                        </Badge>
                      </div>
                      <p className="text-xs text-text-secondary dark:text-[#AEBBB3] leading-relaxed">
                        {connectError ||
                          'Choose Starter Monthly (₹90/mo · 3 repos), Pro Monthly (₹279/mo · 15 repos), or Founder Lifetime (₹999 one-time · 5 repos) to unlock more active repositories.'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <div className="p-2.5 rounded-lg bg-surface/80 border border-border dark:bg-[#141C17] dark:border-[#243128]">
                    <div className="font-semibold text-text-primary dark:text-white">Starter · ₹90/mo</div>
                    <div className="text-[11px] text-text-muted">Up to 3 active repos</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-forest/10 border border-forest/30 dark:bg-[#17281E] dark:border-[#345C42]">
                    <div className="font-semibold text-forest dark:text-[#86EFAC]">Pro · ₹279/mo</div>
                    <div className="text-[11px] text-text-muted">Up to 15 active repos</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-copper/10 border border-copper/30 dark:bg-[#1E1914] dark:border-[#5D3F30]">
                    <div className="font-semibold text-copper dark:text-[#E69E7B]">Lifetime · ₹999</div>
                    <div className="text-[11px] text-text-muted">5 repos forever</div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-text-muted inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC] shrink-0" />
                    Instant unlock right after Razorpay verification
                  </span>

                  {onUpgradeClick && (
                    <Button
                      type="button"
                      variant="primary"
                      size="lg"
                      onClick={handleTriggerUpgrade}
                      className="w-full sm:w-auto h-10 px-5 text-xs sm:text-sm font-semibold rounded-lg bg-charcoal text-white dark:bg-[#2E6F4E] dark:hover:bg-[#37825C] dark:border-[#4B9B72] gap-2 shrink-0"
                    >
                      <Sparkles className="w-4 h-4 shrink-0" />
                      <span>
                        {selectedRepo.repoStatus === 'frozen' ? 'Upgrade to Unfreeze' : 'Upgrade Plan'}
                      </span>
                      <ArrowRight className="w-4 h-4 shrink-0" />
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {needsLifetimeConfirmation && (
                  <div className="rounded-xl border border-copper/35 bg-copper/8 dark:bg-[#211A14] dark:border-[#5D3F30] p-3.5 space-y-2.5 text-xs">
                    <div className="flex items-start gap-2 text-text-primary dark:text-white font-semibold">
                      <Crown className="w-4 h-4 text-copper shrink-0 mt-0.5" />
                      <span>Lifetime Slot Lock Notice ({entitlement?.lifetimeSlotsUsed ?? 0}/5 used)</span>
                    </div>
                    <p className="text-[11px] text-text-secondary dark:text-[#DFCBB9] leading-relaxed">
                      Attaching <strong>{selectedRepo.fullName}</strong> uses 1 of your 5 Lifetime repository slots. You get a <strong>24-hour grace period</strong> to disconnect or swap if needed; after 24 hours this repository locks permanently to preserve lifetime validity.
                    </p>
                    <label className="flex items-start gap-2 cursor-pointer text-[11px] text-text-primary dark:text-white">
                      <input
                        type="checkbox"
                        checked={confirmLifetimeLock}
                        onChange={(e) => setConfirmLifetimeLock(e.target.checked)}
                        className="mt-0.5 accent-forest shrink-0"
                      />
                      <span>I understand this repository will lock into my Lifetime slot after 24 hours.</span>
                    </label>
                  </div>
                )}

                {connectError && (
                  <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{connectError}</span>
                  </div>
                )}

                <div className="pt-1 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    onClick={handleConnectRepository}
                    loading={isConnecting}
                    disabled={needsLifetimeConfirmation && !confirmLifetimeLock}
                    className="w-full sm:w-auto h-10 px-5 text-xs sm:text-sm font-semibold rounded-lg dark:bg-[#2E6F4E] dark:hover:bg-[#37825C] dark:border-[#4B9B72] gap-2"
                  >
                    <span>
                      {isConnecting
                        ? 'Connecting repository…'
                        : needsLifetimeConfirmation
                        ? 'Attach to Lifetime Slot'
                        : selectedRepo.alreadyConnected
                        ? 'Open Repository in MarrowNode'
                        : 'Add to MarrowNode'}
                    </span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Search, Filters & Repository List */}
        {!selectedRepo && (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              {/* Search input */}
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
                <input
                  type="text"
                  placeholder="Search repositories…"
                  aria-label="Search repositories"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full h-9 pl-8 pr-3 text-xs font-sans rounded-lg bg-surface border border-border text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-forest dark:bg-[#17201A] dark:border-[#2C3B31] dark:text-[#F2F4F0] dark:placeholder:text-[#8E9B92]"
                />
              </div>

              {/* Filter tabs */}
              <div className="flex items-center gap-1 p-1 rounded-lg bg-surface-subtle border border-border dark:bg-[#17201A] dark:border-[#29372E] self-start sm:self-auto max-w-full overflow-x-auto no-scrollbar text-xs">
                {(['all', 'owned', 'private', 'forks'] as FilterType[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setFilter(tab)}
                    className={`px-2.5 py-1 rounded-md capitalize font-medium whitespace-nowrap shrink-0 transition-colors ${
                      filter === tab
                        ? 'bg-surface text-text-primary shadow-2xs dark:bg-[#243229] dark:text-white'
                        : 'text-text-secondary hover:text-text-primary dark:text-[#B4BEB7] dark:hover:text-white'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            {/* State 1: Loading */}
            {loading ? (
              <div className="py-12 flex flex-col items-center justify-center space-y-3 text-center min-h-[240px]">
                <RefreshCw className="w-5 h-5 text-forest animate-spin" />
                <p className="text-xs text-text-muted font-sans">
                  Loading your repositories from GitHub…
                </p>
              </div>
            ) : error ? (
              /* State 2: Error */
              <div className="py-10 px-4 text-center space-y-3 bg-surface-subtle border border-border dark:bg-[#161E19] dark:border-[#25322A] rounded-xl min-h-[220px] flex flex-col items-center justify-center">
                <div className="w-10 h-10 rounded-full bg-red-500/10 flex items-center justify-center text-red-500">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div className="space-y-1 max-w-sm">
                  <h4 className="text-xs sm:text-sm font-semibold text-text-primary dark:text-white">
                    {errorType === 'rate_limit'
                      ? 'GitHub API rate limit reached'
                      : errorType === 'token_missing' || errorType === 'not_connected'
                      ? 'GitHub connection required'
                      : errorType === 'account_mismatch'
                      ? 'GitHub account mismatch'
                      : errorType === 'permission_denied'
                      ? 'GitHub permission required'
                      : errorType === 'token_expired'
                      ? 'GitHub authorization expired'
                      : 'Unable to load repositories'}
                  </h4>
                  <p className="text-xs text-text-muted leading-relaxed">{error}</p>
                </div>
                <div className="pt-1">
                  {requiresReconnect ||
                  errorType === 'token_expired' ||
                  errorType === 'not_connected' ||
                  errorType === 'token_missing' ||
                  errorType === 'account_mismatch' ||
                  errorType === 'permission_denied' ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={handleReconnectGitHub}
                      loading={isReconnecting}
                      className="text-xs font-sans shadow-sm"
                    >
                      <Github className="w-3.5 h-3.5 mr-1.5" />
                      <span>{isReconnecting ? 'Connecting to GitHub…' : 'Reconnect GitHub'}</span>
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => fetchRepos(1, false, true)}
                      className="text-xs font-sans"
                    >
                      <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                      <span>Try again</span>
                    </Button>
                  )}
                </div>
              </div>
            ) : repositories.length === 0 ? (
              /* State 3: Empty */
              <div className="py-12 text-center space-y-2 bg-surface-subtle border border-border dark:bg-[#161E19] dark:border-[#25322A] rounded-xl min-h-[220px] flex flex-col items-center justify-center">
                <Globe className="w-7 h-7 text-text-muted mx-auto" />
                <h4 className="text-xs sm:text-sm font-semibold text-text-primary dark:text-white">
                  No repositories found
                </h4>
                <p className="text-xs text-text-muted max-w-xs mx-auto">
                  {search
                    ? `No repositories matched "${search}". Try adjusting your search or filter.`
                    : 'No repositories were returned for this filter.'}
                </p>
              </div>
            ) : (
              /* State 4: Explicit Multi-Repository Slot Selection List */
              <div className="space-y-2.5">
                {remainingSlots > 0 && (
                  <div className="rounded-lg border border-border bg-surface-subtle/70 dark:bg-[#17201A] dark:border-[#26352B] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-text-primary dark:text-white">
                        {batchSelectedCount} / {remainingSlots} {remainingSlots === 1 ? 'repository' : 'repositories'} selected
                      </span>
                      <span className="text-[11px] text-text-muted">
                        ({remainingSlots} {remainingSlots === 1 ? 'slot' : 'slots'} available)
                      </span>
                    </div>
                    {batchSelectedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setBatchSelectedMap({});
                          setConfirmLifetimeLock(false);
                        }}
                        className="text-[11px] text-text-muted hover:text-text-primary dark:hover:text-white underline"
                      >
                        Clear selection
                      </button>
                    )}
                  </div>
                )}

                <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                  {repositories.map((repo) => {
                    const isChecked = Boolean(batchSelectedMap[repo.fullName.toLowerCase()]);
                    const canPickIntoSlot =
                      !repo.isLockedForConnect &&
                      (!repo.alreadyConnected || repo.repoStatus === 'frozen') &&
                      remainingSlots > 0;
                    const maxReachedForExtra = !isChecked && batchSelectedCount >= remainingSlots;

                    return (
                      <div
                        key={repo.id}
                        onClick={() => {
                          if (canPickIntoSlot) {
                            if (!maxReachedForExtra || isChecked) {
                              toggleBatchSelection(repo);
                            }
                            return;
                          }
                          setConnectError(null);
                          setConnectUpgradeRequired(false);
                          setConfirmLifetimeLock(false);
                          setSelectedRepo(repo);
                        }}
                        className={`p-3 sm:p-3.5 rounded-xl border cursor-pointer transition-all duration-150 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 group min-w-0 ${
                          isChecked
                            ? 'bg-forest/10 border-forest ring-1 ring-forest dark:bg-[#1A2D21] dark:border-[#62C58B]'
                            : repo.isLockedForConnect
                            ? 'bg-surface/60 border-border/80 hover:border-forest/40 dark:bg-[#141A16] dark:border-[#232E27] dark:hover:border-[#395843]'
                            : 'bg-surface border-border hover:border-forest hover:bg-forest/[0.03] dark:bg-[#161E19] dark:border-[#26342B] dark:hover:border-[#3D6B4C] dark:hover:bg-[#19231D]'
                        }`}
                      >
                        <div className="min-w-0 flex-1 flex items-start gap-2.5">
                          {canPickIntoSlot && (
                            <input
                              type="checkbox"
                              aria-label={`Select ${repo.fullName}`}
                              checked={isChecked}
                              disabled={maxReachedForExtra && !isChecked}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleBatchSelection(repo)}
                              className="mt-1 accent-forest h-4 w-4 shrink-0 cursor-pointer disabled:opacity-40"
                            />
                          )}

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap min-w-0">
                              <span className="text-xs sm:text-sm font-semibold text-text-primary group-hover:text-forest transition-colors dark:text-white dark:group-hover:text-[#92D6AA] break-all min-w-0">
                                {repo.fullName}
                              </span>

                              <Badge variant="neutral" size="xs" className="gap-1">
                                {repo.isPrivate ? (
                                  <>
                                    <Lock className="w-2.5 h-2.5 text-copper" /> Private
                                  </>
                                ) : (
                                  <>
                                    <Globe className="w-2.5 h-2.5 text-forest dark:text-[#86EFAC]" /> Public
                                  </>
                                )}
                              </Badge>

                              {repo.isFork && (
                                <Badge variant="neutral" size="xs" className="gap-0.5">
                                  <GitFork className="w-2.5 h-2.5" /> Fork
                                </Badge>
                              )}

                              {isChecked && (
                                <Badge variant="forest" size="xs" className="gap-0.5">
                                  <CheckCircle2 className="w-2.5 h-2.5" /> Selected
                                </Badge>
                              )}

                              {repo.alreadyConnected && repo.repoStatus !== 'frozen' && (
                                <Badge variant="success" size="xs" className="gap-0.5">
                                  <CheckCircle2 className="w-2.5 h-2.5" />{' '}
                                  {repo.accessSource === 'lifetime_slot' ? 'Lifetime · Active' : `Active (Slot ${repo.slotNumber})`}
                                </Badge>
                              )}

                              {repo.repoStatus === 'frozen' && !canPickIntoSlot && (
                                <Badge variant="copper" size="xs" className="gap-1">
                                  <Lock className="w-2.5 h-2.5" /> Locked
                                </Badge>
                              )}

                              {repo.repoStatus === 'frozen' && canPickIntoSlot && !isChecked && (
                                <Badge variant="neutral" size="xs" className="gap-1">
                                  Available to Re-activate
                                </Badge>
                              )}

                              {repo.isLockedForConnect && repo.repoStatus !== 'frozen' && (
                                <Badge variant="copper" size="xs" className="gap-1">
                                  <Lock className="w-2.5 h-2.5" /> Upgrade Required
                                </Badge>
                              )}
                            </div>

                            {repo.description && (
                              <p className="text-xs text-text-muted line-clamp-2 sm:truncate max-w-lg">
                                {repo.description}
                              </p>
                            )}

                            <div className="flex items-center flex-wrap gap-3 text-[11px] text-text-muted">
                              {repo.language && (
                                <span className="flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-forest dark:bg-[#7CE0A3]" />
                                  <span>{repo.language}</span>
                                </span>
                              )}

                              {repo.stargazersCount > 0 && (
                                <span className="flex items-center gap-1">
                                  <Star className="w-3 h-3 text-copper" />
                                  <span>{repo.stargazersCount}</span>
                                </span>
                              )}

                              <span className="flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                <span>{new Date(repo.updatedAt).toLocaleDateString()}</span>
                              </span>
                            </div>
                          </div>
                        </div>

                        <Button
                          type="button"
                          variant={isChecked ? 'primary' : repo.isLockedForConnect ? 'outline' : 'secondary'}
                          size="sm"
                          disabled={canPickIntoSlot && maxReachedForExtra && !isChecked}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (canPickIntoSlot) {
                              toggleBatchSelection(repo);
                              return;
                            }
                            setConnectError(null);
                            setConnectUpgradeRequired(false);
                            setConfirmLifetimeLock(false);
                            setSelectedRepo(repo);
                          }}
                          className={`w-full sm:w-auto h-9 sm:h-8 text-xs font-sans font-medium shrink-0 transition-all ${
                            repo.isLockedForConnect
                              ? 'text-text-secondary border-border group-hover:border-forest/50 group-hover:text-forest dark:group-hover:text-[#86EFAC]'
                              : isChecked
                              ? ''
                              : 'group-hover:bg-forest group-hover:text-white group-hover:border-forest'
                          }`}
                        >
                          {repo.repoStatus === 'frozen' && !canPickIntoSlot ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Lock className="w-3 h-3 text-copper" />
                              <span>Locked</span>
                            </span>
                          ) : repo.isLockedForConnect ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Lock className="w-3 h-3 text-copper" />
                              <span>Upgrade</span>
                            </span>
                          ) : canPickIntoSlot ? (
                            <span>{isChecked ? 'Selected ✓' : 'Select'}</span>
                          ) : (
                            <span>Open</span>
                          )}
                        </Button>
                      </div>
                    );
                  })}

                  {/* Load More Button */}
                  {hasMore && (
                    <div className="pt-2 text-center">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => fetchRepos(page + 1, true)}
                        loading={loadingMore}
                        className="w-full sm:w-auto text-xs font-sans"
                      >
                        <span>{loadingMore ? 'Loading more…' : 'Load more repositories'}</span>
                      </Button>
                    </div>
                  )}
                </div>

                {/* Sticky Batch Confirmation Footer */}
                {batchSelectedCount > 0 && (
                  <div className="rounded-xl border border-forest/40 bg-forest/8 dark:bg-[#15241B] dark:border-[#346146] p-3.5 space-y-3">
                    {batchNeedsLifetimeConfirm && (
                      <label className="flex items-start gap-2 cursor-pointer text-[11px] text-text-primary dark:text-white">
                        <input
                          type="checkbox"
                          checked={confirmLifetimeLock}
                          onChange={(e) => setConfirmLifetimeLock(e.target.checked)}
                          className="mt-0.5 accent-forest shrink-0"
                        />
                        <span>
                          I understand selected repositories will occupy Founder Lifetime slots and lock permanently after a 24-hour grace period.
                        </span>
                      </label>
                    )}

                    {connectError && (
                      <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{connectError}</span>
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <span className="text-xs text-text-secondary dark:text-[#C5D6CA]">
                        Ready to activate <strong>{batchSelectedCount}</strong> selected{' '}
                        {batchSelectedCount === 1 ? 'repository' : 'repositories'}
                      </span>
                      <Button
                        type="button"
                        variant="primary"
                        size="md"
                        loading={isConnecting}
                        disabled={batchNeedsLifetimeConfirm && !confirmLifetimeLock}
                        onClick={handleActivateSelectedBatch}
                        className="w-full sm:w-auto text-xs font-semibold gap-1.5"
                      >
                        <span>
                          {isConnecting
                            ? 'Activating slots…'
                            : `Activate selected ${
                                batchSelectedCount === 1 ? 'repository' : 'repositories'
                              } (${batchSelectedCount})`}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
