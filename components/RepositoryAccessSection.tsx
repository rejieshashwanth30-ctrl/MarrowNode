'use client';

import React, { useState } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import type { EntitlementSummary, RepositorySlotInfo } from '@/lib/payments/entitlements';
import {
  Lock,
  Unlock,
  Crown,
  Sparkles,
  Plus,
  FolderGit2,
  CheckCircle2,
  Snowflake,
  ArrowLeftRight,
  Clock,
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
  const activeCount = entitlement?.activeReposCount ?? 0;
  const frozenCount = entitlement?.frozenReposCount ?? 0;
  const limit = entitlement?.allowedRepoLimit ?? 1;
  const remaining = entitlement?.remainingSlots ?? Math.max(0, limit - activeCount);

  const visibleSlots: RepositorySlotInfo[] =
    slots && slots.length > 0
      ? slots.slice(0, Math.max(5, Math.min(15, limit)))
      : Array.from({ length: 5 }, (_, idx) => ({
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

  const usageLabel =
    tier === 'lifetime_5'
      ? `${entitlement?.lifetimeSlotsUsed ?? activeCount} / 5 Lifetime Repos locked`
      : `${activeCount} / ${limit} Active Repos used`;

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
    <Card className="overflow-hidden font-sans border-border dark:border-[#243028] rounded-xl">
      <CardHeader className="bg-surface-subtle dark:bg-[#161E19] py-3.5 px-4 sm:px-5 border-b border-border dark:border-[#243028]">
        <div className="flex flex-wrap items-center justify-between gap-2.5 w-full">
          <div className="flex items-center gap-2 flex-wrap">
            {tier !== 'free' ? (
              <Crown className="w-4 h-4 text-forest dark:text-[#86EFAC]" />
            ) : (
              <FolderGit2 className="w-4 h-4 text-forest dark:text-[#88B094]" />
            )}
            <CardTitle className="text-sm">Repository Slots &amp; Access</CardTitle>
            <Badge variant={tier === 'free' ? 'neutral' : 'success'} size="xs" className="gap-1">
              {tier !== 'free' && <CheckCircle2 className="w-3 h-3" />}
              <span>{entitlement?.planName || 'Free'} · {usageLabel}</span>
            </Badge>
            {frozenCount > 0 && (
              <Badge variant="copper" size="xs" className="gap-1">
                <Snowflake className="w-3 h-3" />
                {frozenCount} Frozen
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {tier !== 'free' && (
              <span className="text-[11px] font-mono text-text-muted">
                Swaps left (30d): {entitlement?.swapsRemaining30Days ?? 2}/
                {entitlement?.swapsLimit30Days ?? 2}
              </span>
            )}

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
                variant="primary"
                size="sm"
                onClick={onUpgradeClick}
                className="text-xs gap-1.5 h-8"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {frozenCount > 0
                    ? 'Upgrade to Unfreeze'
                    : tier === 'free'
                    ? 'Upgrade Plans'
                    : 'Manage / Upgrade Plan'}
                </span>
              </Button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-4 sm:p-5 space-y-3.5">
        {frozenCount > 0 && (
          <div className="p-3 rounded-lg border border-copper/35 bg-copper/8 dark:bg-[#231914] dark:border-[#5D3F30] text-xs text-text-secondary dark:text-[#E5D3C3] flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-2">
              <Snowflake className="w-4 h-4 text-copper shrink-0 mt-0.5 sm:mt-0" />
              <span>
                <strong>{frozenCount}</strong> repository slot(s) are locked because your active plan limit is <strong>{limit}</strong>. All indexed project data is safely preserved.{' '}
                {tier === 'free'
                  ? 'Upgrade to unlock and activate additional repositories.'
                  : 'Upgrade for more slots, or click Replace Active Slot on a frozen repository below.'}
              </span>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={onUpgradeClick}
              className="text-xs gap-1.5 shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Upgrade to Unfreeze</span>
            </Button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5">
          {visibleSlots.map((slot) => {
            const proj = slot.project;
            const isSelected = Boolean(proj && proj.id === selectedProjectId);
            const isFrozen = Boolean(proj && slot.status === 'frozen');
            const isLifetime = Boolean(proj && slot.accessSource === 'lifetime_slot');

            if (proj && isFrozen) {
              return (
                <div
                  key={slot.slotNumber}
                  className="p-3 rounded-lg border border-copper/35 bg-copper/[0.04] dark:bg-[#191513] dark:border-[#493226] space-y-2 flex flex-col justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-mono text-text-muted">
                        Repo {slot.slotNumber}
                      </span>
                      <Badge variant="copper" size="xs" className="gap-1">
                        <Snowflake className="w-2.5 h-2.5" /> Frozen
                      </Badge>
                    </div>
                    <div className="text-xs font-semibold text-text-primary dark:text-white truncate">
                      {proj.githubOwner ? `${proj.githubOwner}/${proj.name}` : proj.name}
                    </div>
                    <p className="text-[10px] text-text-muted leading-snug">
                      MCP &amp; auto-sync paused until plan upgrade.
                    </p>
                  </div>

                  <div className="flex flex-col gap-1.5 pt-1">
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={onUpgradeClick}
                      className="w-full h-7 text-[11px]"
                    >
                      Upgrade to Unfreeze
                    </Button>
                    {onSwapFreeRepo && tier !== 'free' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        loading={swappingId === proj.id}
                        onClick={(e) => handleSwapClick(e, proj.id)}
                        className="w-full h-7 text-[11px] gap-1"
                      >
                        <ArrowLeftRight className="w-3 h-3" />
                        <span>Replace Active Slot</span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            }

            if (proj) {
              return (
                <button
                  key={slot.slotNumber}
                  type="button"
                  onClick={() => onSelectProject(proj.id)}
                  className={`text-left p-3 rounded-lg border transition-all space-y-1.5 ${
                    isSelected
                      ? 'bg-forest/10 border-forest ring-1 ring-forest dark:bg-[#192A20] dark:border-[#86EFAC]'
                      : 'bg-surface border-border hover:border-forest/60 dark:bg-[#161F19] dark:border-[#29372E]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-mono font-semibold text-forest dark:text-[#86EFAC]">
                      Repo {slot.slotNumber}
                    </span>
                    {isLifetime ? (
                      <Badge variant="forest" size="xs" className="gap-1">
                        <Crown className="w-2.5 h-2.5" /> Lifetime
                      </Badge>
                    ) : (
                      <Badge variant="success" size="xs" className="gap-1">
                        <Unlock className="w-2.5 h-2.5" /> Active
                      </Badge>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-text-primary dark:text-white truncate">
                    {proj.name}
                  </div>
                  <div className="text-[11px] text-text-muted truncate flex items-center gap-1">
                    {isLifetime && slot.withinGracePeriod ? (
                      <>
                        <Clock className="w-3 h-3 text-copper shrink-0" />
                        <span>24h grace before lock</span>
                      </>
                    ) : isLifetime ? (
                      <span>Permanently unlocked</span>
                    ) : isSelected ? (
                      <span>Active workspace</span>
                    ) : (
                      <span>Active · Switch</span>
                    )}
                  </div>
                </button>
              );
            }

            if (!slot.isLocked) {
              return (
                <button
                  key={slot.slotNumber}
                  type="button"
                  onClick={onConnectRepo}
                  className="text-left p-3 rounded-lg border border-dashed border-forest/40 bg-forest/[0.03] dark:bg-[#15201A] hover:border-forest transition-colors space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-mono font-semibold text-forest dark:text-[#86EFAC]">
                      Slot {slot.slotNumber}
                    </span>
                    <Plus className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC] shrink-0" />
                  </div>
                  <div className="text-xs font-medium text-text-primary dark:text-white">
                    {slot.accessSource === 'lifetime_slot' ? 'Lifetime Slot Open' : 'Unlocked Slot'}
                  </div>
                  <div className="text-[11px] text-forest dark:text-[#86EFAC]">
                    Connect repository →
                  </div>
                </button>
              );
            }

            return (
              <button
                key={slot.slotNumber}
                type="button"
                onClick={onUpgradeClick}
                className="text-left p-3 rounded-lg border border-dashed border-border dark:border-[#28352C] bg-surface-subtle/40 dark:bg-[#121814] hover:border-forest/50 transition-colors space-y-1.5 group"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-mono font-semibold text-text-muted">
                    Slot {slot.slotNumber}
                  </span>
                  <Lock className="w-3.5 h-3.5 text-copper shrink-0" />
                </div>
                <div className="text-xs font-medium text-text-primary dark:text-white">
                  Locked Slot
                </div>
                <div className="text-[11px] text-forest dark:text-[#86EFAC] group-hover:underline">
                  Upgrade to unlock →
                </div>
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
