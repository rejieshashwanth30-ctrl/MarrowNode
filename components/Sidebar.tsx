'use client';

import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MarrowNodeLogo } from '@/components/MarrowNodeLogo';
import { createClient } from '@/utils/supabase/client';
import { clearPwaCachesOnSignOut } from '@/lib/pwa/helpers';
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
  LogOut,
  User as UserIcon,
  Compass,
  GitPullRequest,
  Plug,
} from 'lucide-react';

export type DashboardView =
  | 'overview'
  | 'onboarding'
  | 'explorer'
  | 'architecture'
  | 'timeline'
  | 'ask'
  | 'impact'
  | 'pull-requests'
  | 'evidence'
  | 'mcp'
  | 'settings';

interface SidebarProps {
  activeView: DashboardView;
  onSelectView: (view: DashboardView) => void;
  user: {
    displayName?: string | null;
    email?: string | null;
    avatarUrl?: string | null;
    githubConnection?: {
      githubUsername?: string | null;
      connectionStatus?: string | null;
    } | null;
  } | null;
  collapsed?: boolean;
}

export function Sidebar({ activeView, onSelectView, user, collapsed = false }: SidebarProps) {
  const router = useRouter();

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

  const navItems: { id: DashboardView; label: string; description: string; icon: React.ReactNode }[] = [
    {
      id: 'overview',
      label: 'Overview',
      description: 'See what MarrowNode found in your project',
      icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'onboarding',
      label: 'Onboarding',
      description: 'Quick-start orientation, structure, auth, data & important files',
      icon: <Compass className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'explorer',
      label: 'Files',
      description: 'Browse the files and folders in your project',
      icon: <FolderTree className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'architecture',
      label: 'Project Structure',
      description: 'See how different parts of your project connect',
      icon: <Network className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'timeline',
      label: 'History',
      description: 'See how your project has changed over time',
      icon: <GitCommit className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'ask',
      label: 'Ask MarrowNode',
      description: 'Ask questions about your codebase',
      icon: <HelpCircle className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'impact',
      label: 'Change Impact',
      description: 'See what could be affected by a change',
      icon: <Cpu className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'pull-requests',
      label: 'PR Check',
      description: 'Evaluate GitHub Pull Requests for blast radius, breaking refs & risk',
      icon: <GitPullRequest className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'evidence',
      label: 'Evidence',
      description: 'See the files, commits, and packages behind the analysis',
      icon: <ShieldCheck className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'mcp',
      label: 'MCP / AI Agents',
      description: 'Connect AI coding agents to MarrowNode verified project context',
      icon: <Plug className="w-4 h-4 shrink-0" />,
    },
  ];

  const githubName = user?.githubConnection?.githubUsername;

  return (
    <aside className="w-60 bg-surface-subtle/60 border-r border-border h-full flex flex-col justify-between shrink-0 select-none font-sans dark:bg-[#101512] dark:border-[#212A24]">
      {/* Top Header & Brand */}
      <div>
        <div className="h-14 px-4 border-b border-border-subtle flex items-center justify-between dark:border-[#1E2621]">
          <Link href="/dashboard" className="flex items-center">
            <MarrowNodeLogo variant="full" size="md" />
          </Link>
          <span className="text-[11px] font-mono text-text-muted border border-border bg-surface px-1.5 py-0.5 rounded dark:bg-[#171E1A] dark:border-[#28332B]">
            v2.4
          </span>
        </div>

        {/* Primary Navigation List */}
        <div className="p-2.5 space-y-0.5">
          <div className="px-2.5 py-1.5 text-[11px] font-medium text-text-muted">
            Workspace
          </div>

          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                title={item.description}
                onClick={() => onSelectView(item.id)}
                className={`relative w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[13px] font-sans transition-colors duration-150 text-left ${
                  isActive
                    ? 'bg-surface text-text-primary font-medium border border-border shadow-[0_1px_1px_rgba(20,23,21,0.04)] dark:bg-[#1A221D] dark:text-[#EFF2EE] dark:border-[#2C3730]'
                    : 'text-text-secondary border border-transparent hover:text-text-primary hover:bg-surface-muted/60 dark:text-[#9CA69F] dark:hover:bg-[#161D19] dark:hover:text-white'
                }`}
              >
                {isActive && (
                  <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-forest" />
                )}
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className={isActive ? 'text-forest dark:text-[#7FB093]' : 'text-text-muted'}>
                    {item.icon}
                  </span>
                  <span className="truncate">{item.label}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom Footer Section */}
      <div className="border-t border-border-subtle p-2.5 space-y-1.5 dark:border-[#1E2621] font-sans">
        {/* Settings button */}
        <button
          onClick={() => onSelectView('settings')}
          className={`relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-sans transition-colors duration-150 text-left ${
            activeView === 'settings'
              ? 'bg-surface text-text-primary font-medium border border-border shadow-[0_1px_1px_rgba(20,23,21,0.04)] dark:bg-[#1A221D] dark:text-[#EFF2EE] dark:border-[#2C3730]'
              : 'text-text-secondary border border-transparent hover:text-text-primary hover:bg-surface-muted/60 dark:text-[#9CA69F] dark:hover:bg-[#161D19] dark:hover:text-white'
          }`}
        >
          {activeView === 'settings' && (
            <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-forest" />
          )}
          <Settings className={`w-4 h-4 ${activeView === 'settings' ? 'text-forest dark:text-[#7FB093]' : 'text-text-muted'}`} />
          <span>Settings</span>
        </button>

        {/* GitHub Connection Status */}
        <div className="px-2.5 py-2 rounded-md bg-surface border border-border-subtle flex items-center justify-between text-xs font-sans text-text-muted dark:bg-[#151B17] dark:border-[#232C26]">
          <div className="flex items-center gap-1.5 truncate">
            <Github className="w-3.5 h-3.5 text-text-primary dark:text-white shrink-0" />
            <span className="truncate">
              {githubName ? `@${githubName}` : 'GitHub: Not connected'}
            </span>
          </div>
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              githubName ? 'bg-forest' : 'bg-border-strong'
            }`}
            title={githubName ? 'Connected' : 'Not connected'}
          />
        </div>

        {/* User Profile Mini Bar */}
        <div className="pt-0.5 flex items-center justify-between px-2 py-1.5 rounded-md hover:bg-surface-muted/60 transition-colors duration-150 dark:hover:bg-[#161D19]">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 rounded-full overflow-hidden bg-surface-muted flex items-center justify-center shrink-0 border border-border dark:border-border-dark text-text-muted">
              {user?.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={user.avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
              ) : (
                <UserIcon className="w-3.5 h-3.5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-sans font-medium text-text-primary truncate dark:text-white leading-tight">
                {user?.displayName || user?.email?.split('@')[0] || 'Developer'}
              </div>
              <div className="text-[11px] font-sans text-text-muted truncate">
                {user?.email || 'MarrowNode Workspace'}
              </div>
            </div>
          </div>

          <button
            onClick={handleSignOut}
            title="Sign out"
            className="text-text-muted hover:text-text-primary p-1 dark:hover:text-white"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </aside>
  );
}
