'use client';

import React, { useState } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import type { EntitlementSummary, RepositorySlotInfo } from '@/lib/payments/entitlements';
import {
  Lock,
  Crown,
  Plus,
  FolderGit2,
  ArrowLeftRight,
  Clock,
  Info,
  ArrowUpRight,
} from 'lucide-react';

interface RepositoryAccessSectionProps {
  entitlement: EntitlementSummary | null;
  slots: RepositorySlotInfo[];
  selectedProjectId?: string | null;
  onSelectProject: (projectId: string) => void;
  onSwapFreeRepo?: (projectId: string) => Promise<void>;
  onConnectRepo: () => void;
  onUpgradeClick: () => void;
}

function formatGraceRemaining(endsAtIso: string | null): string | null {
  if (!endsAtIso) return null;
  const endsAtMs = new Date(endsAtIso).getTime();
  if (!Number.isFinite(endsAtMs)) return null;
  const remainingMs = endsAtMs - Date.now();
  if (remainingMs <= 0) return null;
  const totalMinutes = Math.floor(remainingMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m remaining`;
}

export function RepositoryAccessSection({
  entitlement,
  slots,
  selectedProjectId,
  onSelectProject,
  onSwapFreeRepo,
  onConnectRepo,
  onUpgradeClick,
}: RepositoryAccessSectionProps) {
  const [swappingId, setSwappingId] = useState<string | null>(null);

  const tier = entitlement?.planTier || 'free';
  const planName =
    tier === 'lifetime_5'
      ? 'Founder Lifetime'
      : entitlement?.planName || 'Free';
  const activeCount = entitlement?.activeReposCount ?? 0;
  const frozenCount = entitlement?.frozenReposCount ?? 0;
  const limit = entitlement?.allowedRepoLimit ?? 1;
  const remaining = entitlement?.remainingSlots ?? Math.max(0, limit - activeCount);
  const swapsUsed = entitlement?.swapsUsedIn30Days ?? 0;
  const swapsLimit = entitlement?.swapsLimit30Days ?? 2;

  const normalizedSlots: RepositorySlotInfo[] =
    slots && slots.length > 0
      ? slots
      : Array.from({ length: Math.max(3, limit) }, (_, idx) => ({
          slotNumber: idx + 1,
          isLocked: idx + 1 > limit,
          status: idx + 1 > limit ? 'frozen' : 'active',
          accessSource: idx === 0 ? 'free_slot' : 'subscription_slot',
          accessType: 'standard',
          isLifetimeLocked: false,
          withinGracePeriod: false,
          isPermanentlyLocked: false,
          lockedAt: null,
          gracePeriodEndsAt: null,
          project: null,
        }));

  // Show ALL occupied slots (active + frozen/locked excess repos like Repo 6) plus open slots
  const displayTargetCount = Math.max(limit, tier === 'free' ? 2 : limit);
  const visibleSlots = normalizedSlots.filter(
    (s, idx) => Boolean(s.project) || !s.isLocked || idx < displayTargetCount
  );

  const gracePeriodCount = visibleSlots.filter(
    (s) => Boolean(s.project && s.status !== 'frozen' && s.accessSource === 'lifetime_slot' && s.withinGracePeriod)
  ).length;

  const showPendingOrLockedBlock = frozenCount > 0 || gracePeriodCount > 0;

  const headerSlotSummary =
    remaining > 0
      ? activeCount === 0
        ? `${limit} / ${limit} slots available`
        : `${activeCount} / ${limit} active · ${remaining} available`
      : `${activeCount} / ${limit} active`;

  const topCtaLabel =
    frozenCount > 0
      ? tier === 'lifetime_5'
        ? 'Expand Slots'
        : 'Upgrade to Unfreeze'
      : tier === 'free'
      ? 'Upgrade Plan'
      : 'Manage Plan';

  const handleSwapClick = async (e: React.MouseEvent, projectId: string) => {
    e.stopPropagation();
    if (!onSwapFreeRepo) return;
    setSwappingId(projectId);
    try {
      await onSwapFreeRepo(projectId);
    } finally {
      setSwappingId(null);
    }
  };

  return (
    <Card className="overflow-hidden font-sans">
      {/* 1. Clear Header Hierarchy — Compact on mobile, spacious on desktop */}
      <CardHeader className="bg-surface-subtle/60 dark:bg-[#161C18] px-3.5 py-3 sm:px-5 sm:py-4">
        <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
          <div className="space-y-1.5 sm:space-y-1 min-w-0 w-full sm:w-auto">
            {/* Title + desktop status pill */}
            <div className="flex items-center justify-between sm:justify-start gap-2 flex-wrap min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                {tier !== 'free' ? (
                  <Crown className="w-4 h-4 text-forest dark:text-[#7FB093] shrink-0" />
                ) : (
                  <FolderGit2 className="w-4 h-4 text-forest dark:text-[#7FB093] shrink-0" />
                )}
                <CardTitle className="text-[18px] leading-tight sm:text-sm font-semibold text-text-primary dark:text-[#EFF2EE] truncate">
                  Repository Slots<span className="hidden sm:inline"> &amp; Access</span>
                </CardTitle>
              </div>
              {frozenCount > 0 && (
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[#FDF2F0] text-[#9B3B31] border border-[#F1D0CB] dark:bg-[#271615] dark:text-[#F09A90] dark:border-[#532B27] shrink-0">
                  <Lock className="w-2.5 h-2.5 shrink-0" />
                  <span>{frozenCount} Locked</span>
                </span>
              )}
            </div>

            {/* Mobile status pills row */}
            <div className="flex sm:hidden items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium bg-[#EDF7F1] text-[#24613E] border border-[#C6E4D1] dark:bg-[#15281D] dark:text-[#7FD19C] dark:border-[#294B37] tabular-nums">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400 shrink-0" />
                <span>{headerSlotSummary}</span>
              </span>
              {frozenCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-[#FDF2F0] text-[#9B3B31] border border-[#F1D0CB] dark:bg-[#271615] dark:text-[#F09A90] dark:border-[#532B27] tabular-nums">
                  <Lock className="w-3 h-3 shrink-0" />
                  <span>{frozenCount} Locked</span>
                </span>
              )}
            </div>

            {/* Mobile plan + inline CTA row / Desktop plan summary */}
            <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5 sm:pt-0">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <span className="text-[15px] sm:text-xs font-semibold text-text-primary dark:text-[#EFF2EE]">
                  {planName}
                </span>
                <span className="hidden sm:inline text-border-strong">·</span>
                <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-forest dark:text-[#7FB093] font-medium tabular-nums">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400 shrink-0" />
                  {headerSlotSummary}
                </span>
              </div>

              {/* Mobile inline actions (avoids extra stacked row) */}
              <div className="flex sm:hidden items-center gap-1.5 shrink-0">
                {remaining > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onConnectRepo}
                    className="text-xs gap-1 h-9 px-2.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </Button>
                )}

                {tier !== 'pro_monthly' && (
                  <Button
                    type="button"
                    variant={frozenCount > 0 ? 'primary' : 'outline'}
                    size="sm"
                    onClick={onUpgradeClick}
                    className="text-xs gap-1 h-9 px-3"
                  >
                    <span>{topCtaLabel}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Desktop Primary / Secondary Header Actions */}
          <div className="hidden sm:flex items-center gap-2 flex-wrap shrink-0">
            {remaining > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onConnectRepo}
                className="text-xs gap-1.5 h-8"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Repository</span>
              </Button>
            )}

            {tier !== 'pro_monthly' && (
              <Button
                type="button"
                variant={frozenCount > 0 ? 'primary' : 'outline'}
                size="sm"
                onClick={onUpgradeClick}
                className="text-xs gap-1.5 h-8"
              >
                <span>{topCtaLabel}</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-3 sm:p-5 space-y-3 sm:space-y-4">
        {/* 2. Compact Visual Status Summary (2-col Active+Locked + Swaps strip on mobile; 320px graceful fallback) */}
        <div
          className={`grid grid-cols-1 min-[340px]:grid-cols-2 gap-2 sm:gap-2.5 ${
            showPendingOrLockedBlock ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
          }`}
        >
          {/* Active Slots Block (Soft Green) */}
          <div className="p-2.5 sm:p-3 rounded-lg border border-[#D4E6DA] bg-[#F4FAF6] dark:bg-[#142019] dark:border-[#243B2D] flex items-center sm:items-start justify-between gap-2 min-w-0">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400 shrink-0" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#265D3F] dark:text-[#86BA9B] truncate">
                  Active Slots
                </span>
              </div>
              <div className="text-2xl leading-tight sm:text-lg font-semibold text-text-primary dark:text-[#EFF2EE] tabular-nums">
                {activeCount} / {limit}
              </div>
              <div className="text-xs leading-tight sm:text-[11px] text-text-secondary dark:text-[#A4B3A9] truncate">
                {tier === 'lifetime_5' ? (
                  <>
                    <span className="sm:hidden">Lifetime</span>
                    <span className="hidden sm:inline">Lifetime access · Never expires</span>
                  </>
                ) : tier === 'free' ? (
                  <>
                    <span className="sm:hidden">Free tier</span>
                    <span className="hidden sm:inline">Free tier · 1 active repository</span>
                  </>
                ) : (
                  `${remaining} ${remaining === 1 ? 'slot' : 'slots'} available`
                )}
              </div>
            </div>
          </div>

          {/* Pending / Locked Block (Shown only when applicable) */}
          {showPendingOrLockedBlock && (
            <div
              className={`p-2.5 sm:p-3 rounded-lg border flex items-center sm:items-start justify-between gap-2 min-w-0 ${
                frozenCount > 0
                  ? 'border-[#EED2CE] bg-[#FDF6F5] dark:bg-[#221514] dark:border-[#492A27]'
                  : 'border-[#EDE0C4] bg-[#FCF9F1] dark:bg-[#211C12] dark:border-[#483B22]'
              }`}
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      frozenCount > 0
                        ? 'bg-[#C44D41] dark:bg-[#EA857B]'
                        : 'bg-amber-500 dark:bg-amber-400'
                    }`}
                  />
                  <span
                    className={`text-[11px] font-semibold uppercase tracking-wider truncate ${
                      frozenCount > 0
                        ? 'text-[#8F372E] dark:text-[#EA9B92]'
                        : 'text-[#8C6115] dark:text-[#E8C178]'
                    }`}
                  >
                    {frozenCount > 0 ? 'Locked Repos' : 'Pending Lock'}
                  </span>
                </div>
                <div className="text-2xl leading-tight sm:text-lg font-semibold text-text-primary dark:text-[#EFF2EE] tabular-nums">
                  {frozenCount > 0 ? frozenCount : gracePeriodCount}
                  {frozenCount > 0 && gracePeriodCount > 0 && (
                    <span className="ml-1 text-[11px] font-normal text-text-muted">
                      ({gracePeriodCount} grace)
                    </span>
                  )}
                </div>
                <div className="text-xs leading-tight sm:text-[11px] text-text-secondary dark:text-[#B9C2BC] truncate">
                  {frozenCount > 0 ? (
                    <>
                      <span className="sm:hidden">Outside limit</span>
                      <span className="hidden sm:inline">Outside active {limit}-slot limit</span>
                    </>
                  ) : (
                    <>
                      <span className="sm:hidden">24h grace</span>
                      <span className="hidden sm:inline">Locks permanently after 24h grace</span>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Repository Swaps Block (Spans 2 cols cleanly beneath Active + Locked on mobile) */}
          <div
            className={`p-2.5 sm:p-3 rounded-lg border border-[#DAE3EC] bg-[#F5F8FB] dark:bg-[#141A21] dark:border-[#26323E] flex items-center sm:items-start justify-between gap-2 min-w-0 ${
              showPendingOrLockedBlock ? 'min-[340px]:col-span-2 sm:col-span-1' : ''
            }`}
          >
            <div className="space-y-0.5 min-w-0 w-full">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-500 dark:bg-slate-400 shrink-0" />
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#385069] dark:text-[#98B4CE] truncate">
                    Repository Swaps
                  </span>
                </div>
                <span
                  title={
                    tier === 'free'
                      ? 'Free accounts cannot switch active repositories. Upgrade to Starter, Pro, or Founder Lifetime to swap slots.'
                      : `You can replace up to ${swapsLimit} active repositories within any rolling 30-day period.`
                  }
                  className="text-text-muted hover:text-text-primary cursor-help shrink-0"
                >
                  <Info className="w-3.5 h-3.5" />
                </span>
              </div>

              {showPendingOrLockedBlock ? (
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 sm:block">
                  <div className="text-base sm:text-lg font-semibold text-text-primary dark:text-[#EFF2EE] tabular-nums">
                    {tier === 'free' ? 'Upgrade required' : `${swapsUsed} / ${swapsLimit} used`}
                  </div>
                  <div className="text-xs sm:text-[11px] text-text-secondary dark:text-[#9FAAB4]">
                    {tier === 'free' ? (
                      'Free tier fixed to 1 repo'
                    ) : entitlement?.nextSwapAvailableAt ? (
                      `Resets ${new Date(entitlement.nextSwapAvailableAt).toLocaleDateString()}`
                    ) : (
                      <>
                        <span className="hidden min-[340px]:inline sm:hidden">· </span>
                        Resets every 30 days
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="text-xl sm:text-lg font-semibold text-text-primary dark:text-[#EFF2EE] tabular-nums leading-tight">
                    {tier === 'free' ? 'Upgrade' : `${swapsUsed} / ${swapsLimit} used`}
                  </div>
                  <div className="text-xs sm:text-[11px] text-text-secondary dark:text-[#9FAAB4] truncate">
                    {tier === 'free'
                      ? 'Fixed to 1 repo'
                      : entitlement?.nextSwapAvailableAt
                      ? `Resets ${new Date(entitlement.nextSwapAvailableAt).toLocaleDateString()}`
                      : 'Resets every 30 days'}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* 3. Repository Cards Grid (Compact SaaS list on mobile, balanced grid on desktop) */}
        <div
          className={`grid grid-cols-1 md:grid-cols-2 gap-2 sm:gap-3 ${
            visibleSlots.length > 5 ? 'xl:grid-cols-3' : 'xl:grid-cols-5'
          }`}
        >
          {visibleSlots.map((slot) => {
            const proj = slot.project;
            const isSelected = Boolean(proj && proj.id === selectedProjectId);
            const isFrozen = Boolean(proj && slot.status === 'frozen');
            const isLifetime = Boolean(proj && slot.accessSource === 'lifetime_slot');
            const isInGrace = Boolean(proj && !isFrozen && isLifetime && slot.withinGracePeriod);
            const remainingGraceText = isInGrace ? formatGraceRemaining(slot.gracePeriodEndsAt) : null;

            /* LOCKED CARD */
            if (proj && isFrozen) {
              return (
                <div
                  key={slot.slotNumber}
                  className="p-3 sm:p-3.5 rounded-lg border border-[#E7CECB] bg-surface dark:bg-[#151817] dark:border-[#3E2826] flex flex-col justify-between gap-2 sm:gap-3 transition-colors duration-150 min-w-0"
                >
                  <div className="space-y-1 sm:space-y-2 min-w-0">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-mono font-medium uppercase tracking-wider text-text-muted">
                        Repo {slot.slotNumber}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-[#FDF2F0] text-[#9B3B31] border border-[#F1D0CB] dark:bg-[#271615] dark:text-[#F09A90] dark:border-[#532B27] shrink-0">
                        <Lock className="w-2.5 h-2.5 shrink-0" />
                        <span>Locked</span>
                      </span>
                    </div>

                    <div className="space-y-0.5 sm:space-y-1 min-w-0">
                      <div
                        className="text-[17px] leading-snug sm:text-sm font-semibold text-text-primary dark:text-[#EFF2EE] truncate"
                        title={proj.githubOwner ? `${proj.githubOwner}/${proj.name}` : proj.name}
                      >
                        {proj.githubOwner ? `${proj.githubOwner}/${proj.name}` : proj.name}
                      </div>
                      <p className="text-xs text-text-secondary dark:text-[#A4AEA6] leading-snug">
                        Outside {limit}-slot active limit · Indexed data preserved
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-row xl:flex-col gap-2 sm:gap-1.5 pt-2 sm:pt-1 border-t border-border-subtle dark:border-[#232B26]">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onUpgradeClick}
                      className="flex-1 xl:w-full min-h-[40px] sm:min-h-0 sm:h-8 text-xs font-medium"
                    >
                      {tier === 'lifetime_5' ? 'Expand Slots' : 'Upgrade'}
                    </Button>
                    {onSwapFreeRepo && tier !== 'free' && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={swappingId === proj.id}
                        onClick={(e) => handleSwapClick(e, proj.id)}
                        className="flex-1 xl:w-full min-h-[40px] sm:min-h-0 sm:h-8 text-xs font-medium gap-1.5"
                      >
                        <ArrowLeftRight className="w-3 h-3 shrink-0" />
                        <span>Replace Slot</span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            }

            /* PENDING LOCK (24h GRACE PERIOD) CARD */
            if (proj && isInGrace) {
              return (
                <button
                  key={slot.slotNumber}
                  type="button"
                  onClick={() => onSelectProject(proj.id)}
                  className={`text-left p-3 sm:p-3.5 rounded-lg border transition-colors duration-150 flex flex-col justify-between gap-2 sm:gap-2.5 min-w-0 ${
                    isSelected
                      ? 'bg-surface border-amber-500/80 ring-1 ring-amber-500/20 dark:bg-[#171B17] dark:border-amber-500/70'
                      : 'bg-surface border-[#EAE0C8] hover:border-amber-500/60 dark:bg-[#151815] dark:border-[#3D331E] dark:hover:border-amber-500/50'
                  }`}
                >
                  <div className="space-y-1.5 sm:space-y-2 w-full min-w-0">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-mono font-medium uppercase tracking-wider text-text-muted">
                        Repo {slot.slotNumber}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-[#FEF7E6] text-[#9A6512] border border-[#F3DDA8] dark:bg-[#261E10] dark:text-[#E8C178] dark:border-[#4F3E1D] shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 dark:bg-amber-400 shrink-0" />
                        <span>Pending Lock</span>
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 min-w-0">
                      <span className="text-[17px] leading-snug sm:text-sm font-semibold text-text-primary dark:text-[#EFF2EE] truncate">
                        {proj.name}
                      </span>
                      {isSelected && (
                        <span className="text-[11px] font-medium text-forest dark:text-[#7FB093] shrink-0">
                          Open
                        </span>
                      )}
                    </div>

                    <div className="px-2 py-1.5 sm:p-2 rounded-md bg-[#FCF9F1] border border-[#EDE0C4] dark:bg-[#1D180F] dark:border-[#3D311B] flex sm:block items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs sm:text-[11px] font-semibold text-[#8C6115] dark:text-[#E8C178]">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span>{remainingGraceText || '24h grace period'}</span>
                      </div>
                      <p className="hidden sm:block text-[11px] text-text-secondary dark:text-[#B9C2BC] leading-snug mt-0.5">
                        Locks permanently after 24h grace ends.
                      </p>
                    </div>
                  </div>

                  <div className="pt-1.5 border-t border-border-subtle dark:border-[#212822] flex items-center justify-between gap-2 text-[13px] sm:text-[11px] text-text-muted w-full">
                    <span>Founder Lifetime · Slot {slot.slotNumber} of {limit}</span>
                  </div>
                </button>
              );
            }

            /* ACTIVE REPOSITORY CARD */
            if (proj) {
              return (
                <button
                  key={slot.slotNumber}
                  type="button"
                  onClick={() => onSelectProject(proj.id)}
                  className={`text-left p-3 sm:p-3.5 rounded-lg border transition-colors duration-150 flex flex-col justify-between gap-2 sm:gap-3 min-w-0 ${
                    isSelected
                      ? 'bg-[#F5FAF7] border-forest/70 ring-1 ring-forest/20 dark:bg-[#15221B] dark:border-[#4D7F61] dark:ring-[#4D7F61]/25'
                      : 'bg-surface border-border hover:border-border-strong hover:bg-surface-subtle/50 dark:bg-[#141916] dark:border-[#242D27] dark:hover:border-[#37453C]'
                  }`}
                >
                  <div className="space-y-1 sm:space-y-2 w-full min-w-0">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-mono font-medium uppercase tracking-wider text-text-muted">
                        Repo {slot.slotNumber}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-[#EDF7F1] text-[#24613E] border border-[#C6E4D1] dark:bg-[#15281D] dark:text-[#7FD19C] dark:border-[#294B37] shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400 shrink-0" />
                        <span>Active</span>
                      </span>
                    </div>

                    <div
                      className="text-[17px] leading-snug sm:text-sm font-semibold text-text-primary dark:text-[#EFF2EE] truncate"
                      title={proj.name}
                    >
                      {proj.name}
                    </div>
                  </div>

                  {/* Mobile single-line metadata + workspace state / Desktop stacked metadata */}
                  <div className="pt-1.5 sm:pt-2 border-t border-border-subtle dark:border-[#212822] space-y-0.5 sm:space-y-1 w-full">
                    <div className="sm:hidden text-[13px] leading-snug text-text-secondary dark:text-[#B9C2BC] truncate">
                      {isLifetime ? 'Founder Lifetime' : `${planName} Slot`} · Slot {slot.slotNumber} of {limit}
                    </div>
                    <div className="hidden sm:flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-text-secondary dark:text-[#B9C2BC] font-medium">
                        {isLifetime ? 'Founder Lifetime' : `${planName} Slot`}
                      </span>
                      <span className="font-mono text-text-muted tabular-nums">
                        Slot {slot.slotNumber} of {limit}
                      </span>
                    </div>
                    <div className="text-xs sm:text-[11px] leading-tight text-text-muted">
                      {isSelected ? (
                        <span className="text-forest dark:text-[#7FB093] font-medium">
                          Selected workspace
                        </span>
                      ) : isLifetime ? (
                        <span>Permanently unlocked</span>
                      ) : (
                        <span>Tap to open workspace</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            }

            /* EMPTY UNLOCKED SLOT */
            if (!slot.isLocked) {
              return (
                <button
                  key={slot.slotNumber}
                  type="button"
                  onClick={onConnectRepo}
                  className="text-left p-3 sm:p-3.5 rounded-lg border border-dashed border-forest/45 bg-[#F7FBF8] dark:bg-[#131B16] hover:border-forest transition-colors duration-150 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0 min-h-[44px]"
                >
                  <div className="flex items-center justify-between gap-1.5 w-full">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-forest dark:text-[#7FB093]">
                      Slot {slot.slotNumber}
                    </span>
                    <Badge variant="forest" size="xs">
                      Available
                    </Badge>
                  </div>
                  <div className="flex sm:block items-center justify-between gap-2">
                    <div className="text-[14px] sm:text-xs font-semibold text-text-primary dark:text-[#EFF2EE]">
                      {slot.accessSource === 'lifetime_slot' ? 'Lifetime Slot Open' : 'Open Repository Slot'}
                    </div>
                    <div className="text-xs sm:text-[11px] text-forest dark:text-[#7FB093] inline-flex items-center gap-1 shrink-0">
                      <Plus className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                      <span>Choose</span>
                    </div>
                  </div>
                </button>
              );
            }

            /* EMPTY LOCKED SLOT */
            return (
              <button
                key={slot.slotNumber}
                type="button"
                onClick={onUpgradeClick}
                className="text-left p-3 sm:p-3.5 rounded-lg border border-dashed border-border dark:border-[#242D27] bg-surface-subtle/40 dark:bg-[#121714] hover:border-border-strong transition-colors duration-150 flex flex-col justify-between gap-1.5 sm:gap-2 group min-w-0 min-h-[44px]"
              >
                <div className="flex items-center justify-between gap-1.5 w-full">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-text-muted">
                    Slot {slot.slotNumber}
                  </span>
                  <Lock className="w-3.5 h-3.5 text-text-subtle shrink-0" />
                </div>
                <div className="flex sm:block items-center justify-between gap-2">
                  <div className="text-[14px] sm:text-xs font-semibold text-text-secondary dark:text-[#B9C2BC]">
                    Locked Slot
                  </div>
                  <div className="text-xs sm:text-[11px] text-text-muted group-hover:text-text-primary dark:group-hover:text-white transition-colors shrink-0">
                    Upgrade to unlock →
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
