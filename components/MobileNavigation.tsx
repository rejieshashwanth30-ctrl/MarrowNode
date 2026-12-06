'use client';

import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DashboardView } from '@/components/Sidebar';
import { MarrowNodeLogo } from '@/components/MarrowNodeLogo';
import { createClient } from '@/utils/supabase/client';
import { clearPwaCachesOnSignOut } from '@/lib/pwa/helpers';
import { usePwa } from '@/components/PwaProvider';
import {
  LayoutDashboard,
  FolderTree,
  Network,
  GitCommit,
  HelpCircle,
  Cpu,
  ShieldCheck,
  Settings,
  Github,
  X,
  LogOut,
  User as UserIcon,
  Compass,
  GitPullRequest,
  Plug,
  Lock,
  Download,
} from 'lucide-react';

interface MobileNavigationProps {
  activeView: DashboardView;
  onSelectView: (view: DashboardView) => void;
  isOpen: boolean;
  onClose: () => void;
  project?: { id: string; name: string; githubOwner?: string | null } | null;
  projects?: Array<{ id: string; name: string; githubOwner?: string | null; isLocked?: boolean }>;
  onSelectProject?: (projectId: string) => void;
  onUpgradeClick?: () => void;
  user: {
    displayName?: string | null;
    email?: string | null;
    avatarUrl?: string | null;
    githubConnection?: {
      githubUsername?: string | null;
      connectionStatus?: string | null;
    } | null;
  } | null;
}

export function MobileNavigation({
  activeView,
  onSelectView,
  isOpen,
  onClose,
  project,
  projects = [],
  onSelectProject,
  onUpgradeClick,
  user,
}: MobileNavigationProps) {
  const router = useRouter();
  const { canInstall, isStandalone, promptInstall } = usePwa();

  const handleSignOut = async () => {
    try {
      clearPwaCachesOnSignOut();
      const supabase = createClient();
      await supabase.auth.signOut();
      await fetch('/api/auth/signout', { method: 'POST' });
    } catch (_) {}
    router.push('/');
    router.refresh();
  };

  const primaryNavItems: { id: DashboardView; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4 sm:w-5 sm:h-5" /> },
    { id: 'explorer', label: 'Files', icon: <FolderTree className="w-4 h-4 sm:w-5 sm:h-5" /> },
    { id: 'architecture', label: 'Structure', icon: <Network className="w-4 h-4 sm:w-5 sm:h-5" /> },
    { id: 'timeline', label: 'History', icon: <GitCommit className="w-4 h-4 sm:w-5 sm:h-5" /> },
    { id: 'ask', label: 'Ask', icon: <HelpCircle className="w-4 h-4 sm:w-5 sm:h-5" /> },
  ];

  const allNavItems: { id: DashboardView; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-5 h-5" /> },
    { id: 'onboarding', label: 'Onboarding', icon: <Compass className="w-5 h-5" /> },
    { id: 'explorer', label: 'Files', icon: <FolderTree className="w-5 h-5" /> },
    { id: 'architecture', label: 'Project Structure', icon: <Network className="w-5 h-5" /> },
    { id: 'timeline', label: 'History', icon: <GitCommit className="w-5 h-5" /> },
    { id: 'ask', label: 'Ask MarrowNode', icon: <HelpCircle className="w-5 h-5" /> },
    { id: 'impact', label: 'Change Impact', icon: <Cpu className="w-5 h-5" /> },
    { id: 'pull-requests', label: 'PR Check', icon: <GitPullRequest className="w-5 h-5" /> },
    { id: 'evidence', label: 'Evidence', icon: <ShieldCheck className="w-5 h-5" /> },
    { id: 'mcp', label: 'MCP / AI Agents', icon: <Plug className="w-5 h-5" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-5 h-5" /> },
  ];

  const githubName = user?.githubConnection?.githubUsername;

  return (
    <>
      {/* 1. Bottom Nav Bar (Mobile only, persistent above safe-area) */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-surface border-t border-border dark:bg-[#131815] dark:border-[#242D27] pb-[env(safe-area-inset-bottom)] font-sans shadow-[0_-1px_4px_rgba(20,23,21,0.04)] dark:shadow-[0_-1px_6px_rgba(0,0,0,0.28)]"
      >
        <div className="h-[var(--mobile-nav-height)] flex items-stretch justify-around px-1.5">
          {primaryNavItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectView(item.id)}
                className={`relative min-w-0 flex-1 flex flex-col items-center justify-center py-1.5 px-1 text-[11px] font-sans transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest ${
                  isActive
                    ? 'text-forest font-semibold dark:text-[#86BA9B]'
                    : 'text-text-secondary font-medium hover:text-text-primary dark:text-[#9CA69F] dark:hover:text-white'
                }`}
              >
                {isActive && (
                  <span className="absolute top-0 left-3 right-3 h-[2px] rounded-b bg-forest dark:bg-[#86BA9B]" />
                )}
                <span className="shrink-0">{item.icon}</span>
                <span className="mt-1 truncate max-w-full leading-tight">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* 2. Slide-over Mobile Drawer for Full Navigation */}
      {isOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex font-sans">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-charcoal/55 transition-opacity"
            onClick={onClose}
          />

          {/* Drawer Pane */}
          <div className="relative w-4/5 max-w-xs bg-surface border-r border-border h-full flex flex-col justify-between p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] overflow-y-auto z-10 dark:bg-[#131815] dark:border-[#242D27] animate-in slide-in-from-left duration-200">
            <div>
              {/* Header */}
              <div className="flex items-center justify-between pb-4 border-b border-border dark:border-[#2C3930]">
                <MarrowNodeLogo variant="full" size="sm" />
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close navigation menu"
                  className="p-1.5 text-text-muted hover:text-text-primary dark:text-[#C6CDC7] dark:hover:text-white rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Mobile Project Switcher */}
              {projects.length > 0 && (
                <div className="pt-3 pb-1 border-b border-border dark:border-[#2C3930] space-y-1">
                  <div className="px-1 text-[10px] uppercase font-semibold tracking-wider text-text-muted">
                    Active Project
                  </div>
                  {projects.length > 1 && onSelectProject ? (
                    <div className="space-y-1 max-h-36 overflow-y-auto">
                      {projects.map((p) => {
                        const isCur = p.id === project?.id;
                        const locked = Boolean(p.isLocked);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              onClose();
                              if (locked && onUpgradeClick) {
                                onUpgradeClick();
                              } else {
                                onSelectProject(p.id);
                              }
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded text-xs flex items-center justify-between gap-2 ${
                              locked
                                ? 'text-text-muted opacity-85'
                                : isCur
                                ? 'bg-forest/15 text-forest dark:text-[#9AC6A7] font-semibold'
                                : 'text-text-secondary hover:bg-surface-muted dark:text-[#C6CDC7]'
                            }`}
                          >
                            <span className="truncate">
                              {p.githubOwner ? `${p.githubOwner}/${p.name}` : p.name}
                            </span>
                            {locked ? (
                              <Lock className="w-3 h-3 text-copper shrink-0" />
                            ) : isCur ? (
                              <span className="text-[10px] shrink-0">Active</span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="px-2 py-1 text-xs font-medium text-text-primary dark:text-white truncate">
                      {project?.githubOwner ? `${project.githubOwner}/${project.name}` : project?.name}
                    </div>
                  )}
                </div>
              )}

              {/* Navigation Items */}
              <div className="py-3 space-y-1">
                {allNavItems.map((item) => {
                  const isActive = activeView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectView(item.id);
                        onClose();
                      }}
                      className={`relative w-full flex items-center justify-between px-3 py-2.5 rounded-md text-[13px] font-sans transition-colors text-left ${
                        isActive
                          ? 'bg-surface-subtle text-text-primary font-semibold border border-border dark:bg-[#1B231E] dark:text-[#EFF2EE] dark:border-[#2C3730]'
                          : 'text-text-secondary border border-transparent hover:text-text-primary hover:bg-surface-muted/70 dark:text-[#A4AEA6] dark:hover:bg-[#18201B] dark:hover:text-white'
                      }`}
                    >
                      {isActive && (
                        <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-forest" />
                      )}
                      <div className="flex items-center gap-2.5">
                        <span className={isActive ? 'text-forest dark:text-[#7FB093]' : 'text-text-muted'}>
                          {item.icon}
                        </span>
                        <span>{item.label}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* User Profile & GitHub */}
            <div className="border-t border-border pt-3 space-y-2 dark:border-[#2C3930] text-xs font-sans">
              {canInstall && !isStandalone && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    void promptInstall();
                  }}
                  className="w-full px-2.5 py-2 rounded-md bg-forest/10 border border-forest/30 text-forest dark:bg-forest/20 dark:border-[#3D5947] dark:text-[#9AC6A7] flex items-center justify-between font-medium hover:bg-forest/15 transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>Install MarrowNode</span>
                  </span>
                  <span className="text-[11px] opacity-80">App</span>
                </button>
              )}

              <div className="px-2.5 py-1.5 rounded bg-surface-subtle border border-border flex items-center justify-between dark:bg-[#1A221D] dark:border-[#2C3930]">
                <div className="flex items-center gap-1.5 truncate text-text-muted">
                  <Github className="w-3.5 h-3.5 text-text-primary dark:text-white shrink-0" />
                  <span className="truncate">
                    {githubName ? `@${githubName}` : 'GitHub: Not connected'}
                  </span>
                </div>
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    githubName ? 'bg-forest' : 'bg-border-strong'
                  }`}
                />
              </div>

              <div className="flex items-center justify-between px-1 gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-6 h-6 rounded-full overflow-hidden bg-surface-muted flex items-center justify-center border border-border text-text-muted shrink-0">
                    {user?.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={user.avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                    ) : (
                      <UserIcon className="w-3.5 h-3.5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold text-text-primary dark:text-white truncate">
                      {user?.displayName || user?.email?.split('@')[0] || 'Developer'}
                    </div>
                    <div className="text-[11px] text-text-muted truncate">{user?.email}</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSignOut}
                  title="Sign out"
                  aria-label="Sign out"
                  className="text-text-muted hover:text-text-primary dark:hover:text-white p-1.5 shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
