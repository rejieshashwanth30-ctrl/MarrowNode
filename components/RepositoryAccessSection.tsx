'use client';

import React from 'react';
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
} from 'lucide-react';

interface RepositoryAccessSectionProps {
  entitlement: EntitlementSummary | null;
  slots: RepositorySlotInfo[];
  selectedProjectId?: string | null;
  onSelectProject: (projectId: string) => void;
  onConnectRepo: () => void;
  onUpgradeClick: () => void;
}

export function RepositoryAccessSection({
  entitlement,
  slots,
  selectedProjectId,
  onSelectProject,
  onConnectRepo,
  onUpgradeClick,
}: RepositoryAccessSectionProps) {
  const isPremium = Boolean(entitlement?.isPremium);
  const limit = entitlement?.repositoryLimit ?? (isPremium ? 5 : 1);
  const connected = entitlement?.connectedCount ?? 0;

  const displaySlots: RepositorySlotInfo[] =
    slots && slots.length === 5
      ? slots
      : Array.from({ length: 5 }, (_, idx) => ({
          slotNumber: idx + 1,
          isLocked: idx + 1 > limit,
          project: null,
        }));

  return (
    <Card className="overflow-hidden font-sans border-border dark:border-border-dark">
      <CardHeader className="bg-surface-subtle dark:bg-[#1A221D] py-3.5 px-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="flex items-center gap-2 flex-wrap">
            {isPremium ? (
              <Crown className="w-4 h-4 text-forest dark:text-[#86EFAC]" />
            ) : (
              <FolderGit2 className="w-4 h-4 text-forest dark:text-[#88B094]" />
            )}
            <CardTitle className="text-sm">Repository Access</CardTitle>
            {isPremium ? (
              <Badge variant="success" size="xs" className="gap-1">
                <CheckCircle2 className="w-3 h-3" />
                Premium Active · 5/5 Repository Access
              </Badge>
            ) : (
              <Badge variant="neutral" size="xs" className="gap-1">
                Free Plan · {Math.min(connected, 1)}/1 Repository Access
              </Badge>
            )}
          </div>

          {!isPremium ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={onUpgradeClick}
              className="text-xs gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Upgrade to Premium — ₹90</span>
            </Button>
          ) : (
            connected < 5 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onConnectRepo}
                className="text-xs gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Repository ({connected}/5)</span>
              </Button>
            )
          )}
        </div>
      </CardHeader>

      <CardContent className="p-4 sm:p-5 space-y-3">
        {!isPremium && (
          <div className="p-3 rounded border border-copper/30 bg-copper/5 dark:bg-copper/10 text-xs text-text-secondary dark:text-[#E5D3C3] flex flex-wrap items-center justify-between gap-2">
            <span>
              Free accounts can use <strong>1 repository</strong>. Repositories 2–5 are locked until you unlock Premium with a single <strong>₹90 one-time</strong> payment.
            </span>
            <button
              type="button"
              onClick={onUpgradeClick}
              className="font-semibold text-copper hover:underline shrink-0"
            >
              Unlock all 5 →
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {displaySlots.map((slot) => {
            const proj = slot.project;
            const isSelected = Boolean(proj && proj.id === selectedProjectId);

            if (slot.isLocked) {
              return (
                <button
                  key={slot.slotNumber}
                  type="button"
                  onClick={onUpgradeClick}
                  className="text-left p-3 rounded-lg border border-dashed border-border dark:border-[#2E3C33] bg-surface-subtle/50 dark:bg-[#131915] hover:border-copper/60 transition-colors space-y-1.5 group"
                  title="Locked on Free plan — Upgrade to Premium (₹90) to unlock"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-mono font-semibold text-text-muted">
                      Repo {slot.slotNumber}
                    </span>
                    <Lock className="w-3.5 h-3.5 text-copper shrink-0" />
                  </div>
                  <div className="text-xs font-medium text-text-primary dark:text-white truncate">
                    {proj
                      ? proj.githubOwner
                        ? `${proj.githubOwner}/${proj.name}`
                        : proj.name
                      : 'Locked Slot'}
                  </div>
                  <div className="text-[11px] text-copper group-hover:underline">
                    Locked · Upgrade (₹90)
                  </div>
                </button>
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
                      ? 'bg-forest/10 border-forest ring-1 ring-forest dark:bg-[#1A2A21] dark:border-[#86EFAC]'
                      : 'bg-surface border-border hover:border-forest/60 dark:bg-[#17201B] dark:border-[#2C3930]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-mono font-semibold text-forest dark:text-[#86EFAC]">
                      Repo {slot.slotNumber}
                    </span>
                    <Unlock className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC] shrink-0" />
                  </div>
                  <div className="text-xs font-semibold text-text-primary dark:text-white truncate">
                    {proj.name}
                  </div>
                  <div className="text-[11px] text-text-muted truncate">
                    {isSelected ? 'Active workspace' : 'Unlocked · Switch'}
                  </div>
                </button>
              );
            }

            return (
              <button
                key={slot.slotNumber}
                type="button"
                onClick={onConnectRepo}
                className="text-left p-3 rounded-lg border border-dashed border-forest/40 bg-forest/[0.03] dark:bg-[#15201A] hover:border-forest transition-colors space-y-1.5"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-mono font-semibold text-forest dark:text-[#86EFAC]">
                    Repo {slot.slotNumber}
                  </span>
                  <Plus className="w-3.5 h-3.5 text-forest dark:text-[#86EFAC] shrink-0" />
                </div>
                <div className="text-xs font-medium text-text-primary dark:text-white">
                  Unlocked Slot
                </div>
                <div className="text-[11px] text-forest dark:text-[#86EFAC]">
                  Connect repository →
                </div>
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
