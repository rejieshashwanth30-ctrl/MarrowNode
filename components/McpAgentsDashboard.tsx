'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  Plug,
  KeyRound,
  Copy,
  Check,
  Shield,
  ShieldCheck,
  AlertTriangle,
  Plus,
  Trash2,
  ChevronDown,
  ChevronUp,
  BookOpen,
  Globe,
  Terminal,
  X,
  Lock,
  CheckCircle2,
  Clock,
  FolderGit2,
} from 'lucide-react';
import {
  deriveMcpConnectionStatus,
  formatShortDate,
  type McpTokenSummaryItem,
} from '@/lib/mcp/status';

export type McpTokenItem = McpTokenSummaryItem;

export interface McpProjectOption {
  id: string;
  name: string;
  githubOwner?: string | null;
}

interface McpAgentsDashboardProps {
  project?: McpProjectOption | null;
  projects?: McpProjectOption[];
}

const REMOTE_MCP_ENDPOINT = 'https://www.marrownode.online/api/mcp';

const REMOTE_MCP_CONFIG = JSON.stringify(
  {
    mcpServers: {
      marrownode: {
        type: 'http',
        url: REMOTE_MCP_ENDPOINT,
        headers: {
          Authorization: 'Bearer <YOUR_MARROWNODE_MCP_TOKEN>',
        },
      },
    },
  },
  null,
  2
);

const LOCAL_STDIO_CONFIG = JSON.stringify(
  {
    mcpServers: {
      'marrownode-local': {
        command: 'node',
        args: ['<ABSOLUTE_PATH_TO_REPO>/mcp/bin.cjs'],
        env: {
          MARROWNODE_MCP_TOKEN: '<YOUR_MARROWNODE_MCP_TOKEN>',
          MARROWNODE_PROJECT_ID: '<OPTIONAL_PROJECT_ID>',
        },
      },
    },
  },
  null,
  2
);

const MCP_CAPABILITIES = [
  {
    title: 'Project Context',
    toolName: 'get_project_context',
    description:
      'Retrieve project stack, framework, languages, detected auth/database, file counts, and snapshot freshness.',
  },
  {
    title: 'Project Search',
    toolName: 'search_project',
    description:
      'Search analyzed files, modules, AST symbols, routes, dependencies, and evidence records.',
  },
  {
    title: 'File Context',
    toolName: 'get_file_context',
    description:
      'Inspect a specific file’s module area, imports, re-exports, consumers, dependencies, and related files.',
  },
  {
    title: 'Dependencies',
    toolName: 'get_file_dependencies',
    description:
      'Query direct dependencies, direct/transitive callers, external packages, paths, and circular cycles.',
  },
  {
    title: 'Architecture',
    toolName: 'get_architecture',
    description:
      'Explore the repository’s entrypoints, functional areas, subsystems, and verified directional connections.',
  },
  {
    title: 'Change Impact',
    toolName: 'get_change_impact',
    description:
      'Understand which parts of the project may be affected before modifying, removing, or renaming code.',
  },
  {
    title: 'Project History',
    toolName: 'get_project_history',
    description:
      'Inspect indexed Git commits, authors, and observed code evolution without guessing intent.',
  },
  {
    title: 'Evidence',
    toolName: 'get_evidence',
    description:
      'Review supporting files, architecture edges, dependencies, and commit references behind MarrowNode insights.',
  },
  {
    title: 'Ask MarrowNode',
    toolName: 'ask_project',
    description:
      'Ask grounded natural-language questions backed by FACT, INFERENCE, and UNKNOWN evidence boundaries.',
  },
] as const;

const SECURITY_GUARANTEES = [
  'User-scoped access',
  'Project-level authorization',
  'Revocable tokens',
  'Token expiration',
  'Server-side token validation',
  'Sensitive data redaction',
  'Read-only access',
  'Project isolation',
] as const;

export function McpAgentsDashboard({ project, projects = [] }: McpAgentsDashboardProps) {
  const [tokens, setTokens] = useState<McpTokenItem[]>([]);
  const [isLoadingTokens, setIsLoadingTokens] = useState(true);
  const [isMutating, setIsMutating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [plaintextTokenOnce, setPlaintextTokenOnce] = useState<string | null>(null);

  // Modal & UI toggles
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [showLearnMore, setShowLearnMore] = useState(false);
  const [copiedField, setCopiedField] = useState<
    'onceToken' | 'remoteUrl' | 'remoteConfig' | 'localConfig' | null
  >(null);

  // Modal form state
  const [tokenName, setTokenName] = useState('AI Coding Agent');
  const [scopeMode, setScopeMode] = useState<'all' | 'specific'>('all');
  const [selectedScopeProjectId, setSelectedScopeProjectId] = useState<string>(project?.id || '');
  const [ttlDays, setTtlDays] = useState<number>(30);

  const connectSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (project?.id && !selectedScopeProjectId) {
      setSelectedScopeProjectId(project.id);
    }
  }, [project?.id, selectedScopeProjectId]);

  const loadTokens = useCallback(async () => {
    setIsLoadingTokens(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/mcp/tokens', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to load MCP access tokens.');
      }
      setTokens(Array.isArray(data.tokens) ? data.tokens : []);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load MCP access tokens.');
    } finally {
      setIsLoadingTokens(false);
    }
  }, []);

  useEffect(() => {
    loadTokens();
  }, [loadTokens]);

  const handleCopy = async (
    field: 'onceToken' | 'remoteUrl' | 'remoteConfig' | 'localConfig',
    value: string
  ) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Ignore clipboard failures cleanly
    }
  };

  const handleOpenCreateModal = () => {
    setTokenName('AI Coding Agent');
    setScopeMode('all');
    setSelectedScopeProjectId(project?.id || projects[0]?.id || '');
    setTtlDays(30);
    setErrorMsg(null);
    setIsCreateModalOpen(true);
  };

  const handleGenerateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsMutating(true);
    setErrorMsg(null);
    setPlaintextTokenOnce(null);

    try {
      const targetProjectId =
        scopeMode === 'specific' ? selectedScopeProjectId || project?.id || null : null;

      if (scopeMode === 'specific' && !targetProjectId) {
        throw new Error('Select a project to scope this MCP token.');
      }

      const res = await fetch('/api/mcp/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: tokenName.trim() || 'AI Coding Agent',
          projectId: targetProjectId,
          ttlDays,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to generate MCP access token.');
      }
      if (data.plaintextTokenOnce) {
        setPlaintextTokenOnce(data.plaintextTokenOnce);
      }
      setIsCreateModalOpen(false);
      await loadTokens();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to generate MCP access token.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleRevokeToken = async (tokenId: string) => {
    setIsMutating(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/mcp/tokens/${encodeURIComponent(tokenId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to revoke MCP access token.');
      }
      await loadTokens();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to revoke MCP access token.');
    } finally {
      setIsMutating(false);
    }
  };

  const resolveScopeLabel = (projectId: string | null) => {
    if (!projectId) return 'All accessible projects';
    const match = projects.find((p) => p.id === projectId);
    if (match) {
      return match.githubOwner ? `${match.githubOwner}/${match.name}` : match.name;
    }
    if (project?.id === projectId) {
      return project.githubOwner ? `${project.githubOwner}/${project.name}` : project.name;
    }
    return `Project ${projectId.slice(0, 8)}…`;
  };

  const statusInfo = useMemo(() => deriveMcpConnectionStatus(tokens), [tokens]);

  return (
    <div className="space-y-5 sm:space-y-6 font-sans min-w-0">
      {/* 1. Page Header & Primary Actions */}
      <Card className="overflow-hidden">
        <CardContent className="p-4 sm:p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
            <div className="space-y-1.5 min-w-0 max-w-2xl">
              <div className="flex items-center gap-2 flex-wrap">
                <Plug className="w-4 h-4 text-forest dark:text-[#88B094] shrink-0" />
                <h1 className="text-lg sm:text-xl font-bold text-text-primary dark:text-white tracking-tight">
                  MCP / AI Agents
                </h1>
                <Badge variant="forest" size="xs" className="font-mono uppercase">
                  Read-Only V1
                </Badge>
              </div>
              <p className="text-sm font-medium text-text-primary dark:text-[#EEF2ED]">
                Connect your AI coding agents to MarrowNode&apos;s codebase intelligence.
              </p>
              <p className="text-xs text-text-secondary dark:text-[#B4BEB6] leading-relaxed">
                MCP allows compatible AI coding agents to securely access verified project context from MarrowNode — including architecture, dependencies, history, evidence, and change impact.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={handleOpenCreateModal}
                className="gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Generate MCP Token</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() =>
                  connectSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
                className="gap-1.5"
              >
                <BookOpen className="w-3.5 h-3.5 text-text-muted" />
                <span>Documentation / Setup</span>
              </Button>
            </div>
          </div>

          {/* Expandable Learn how MCP works */}
          <div className="pt-2 border-t border-border/80 dark:border-border-dark">
            <button
              type="button"
              onClick={() => setShowLearnMore((v) => !v)}
              aria-expanded={showLearnMore}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-forest dark:text-[#9AC6A7] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest rounded"
            >
              <span>Learn how MCP works</span>
              {showLearnMore ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {showLearnMore && (
              <div className="mt-3 p-3.5 rounded-lg bg-surface-subtle dark:bg-[#17201B] border border-border dark:border-[#2C3930] text-xs space-y-2 leading-relaxed">
                <div className="font-semibold text-text-primary dark:text-white">
                  MCP = Model Context Protocol
                </div>
                <p className="text-text-secondary dark:text-[#C6CDC7]">
                  A standard way for AI tools to securely access external context and tools.
                </p>
                <p className="text-text-secondary dark:text-[#C6CDC7]">
                  MarrowNode uses MCP to expose its existing codebase intelligence to compatible AI coding agents — giving agents verified architectural context and change impact instead of forcing them to infer everything from raw files.
                </p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 2. Honest Status Strip: MCP Status + Read-Only Status */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardContent className="p-4 flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="text-[11px] uppercase tracking-wider font-semibold text-text-muted">
                MCP Status
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant={statusInfo.badgeVariant} size="sm">
                  {statusInfo.label}
                </Badge>
              </div>
              <p className="text-xs text-text-secondary dark:text-[#C6CDC7] leading-relaxed pt-1">
                {statusInfo.description}
              </p>
            </div>
            <Clock className="w-4 h-4 text-text-muted shrink-0 mt-0.5" />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] uppercase tracking-wider font-semibold text-text-muted">
                  Read-only MCP
                </span>
                <Badge variant="forest" size="xs" className="font-mono uppercase">
                  READ-ONLY
                </Badge>
              </div>
              <p className="text-xs text-text-secondary dark:text-[#C6CDC7] leading-relaxed pt-1">
                AI agents can access MarrowNode&apos;s project intelligence, but MCP cannot modify your files, commits, branches, or pull requests in this version.
              </p>
            </div>
            <Lock className="w-4 h-4 text-forest dark:text-[#88B094] shrink-0 mt-0.5" />
          </CardContent>
        </Card>
      </div>

      {/* Error Banner */}
      {errorMsg && !isCreateModalOpen && (
        <div className="p-3 rounded-lg border border-copper/40 bg-copper/10 text-copper dark:text-[#FDBA74] flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="break-words">{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-text-muted hover:text-text-primary dark:hover:text-white shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 3. Token Created One-Time Panel */}
      {plaintextTokenOnce && (
        <Card className="border-forest/50 dark:border-[#3D6B4F] bg-forest/[0.04] dark:bg-[#14231A]">
          <CardContent className="p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-bold text-forest dark:text-[#86EFAC]">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>MCP token created</span>
                </div>
                <p className="text-xs text-text-secondary dark:text-[#D5DFD8]">
                  Copy this token now. For security, the full token will not be shown again.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPlaintextTokenOnce(null)}
                aria-label="Dismiss created token notice"
                className="p-1 text-text-muted hover:text-text-primary dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg bg-surface dark:bg-[#0E1511] border border-border dark:border-[#2C3930] space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                Your MCP token
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <code className="flex-1 min-w-0 font-mono text-xs text-text-primary dark:text-white break-all">
                  {plaintextTokenOnce}
                </code>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => handleCopy('onceToken', plaintextTokenOnce)}
                  className="gap-1.5 shrink-0"
                >
                  {copiedField === 'onceToken' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Token</span>
                    </>
                  )}
                </Button>
              </div>
              <p className="text-[11px] text-copper dark:text-[#FDBA74] font-medium">
                This token will only be shown once. Store it securely.
              </p>
            </div>

            <div className="space-y-2 pt-1">
              <div className="text-xs font-semibold text-text-primary dark:text-white">
                Next step
              </div>
              <p className="text-xs text-text-secondary dark:text-[#C6CDC7]">
                Add this token to your MCP-compatible AI coding agent using the Remote Streamable HTTP configuration:
              </p>
              <pre className="p-3 rounded-lg bg-charcoal text-[#DCE5DF] text-[11px] font-mono overflow-x-auto">
                {REMOTE_MCP_CONFIG}
              </pre>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 4. MCP Access Tokens Card (Empty State vs Token List) */}
      <Card>
        <CardHeader className="bg-surface-subtle dark:bg-[#1A221D] flex flex-row items-center justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-forest dark:text-[#88B094] shrink-0" />
              <span>MCP Access Tokens</span>
            </CardTitle>
            <p className="text-xs text-text-muted mt-0.5">
              Create secure, revocable tokens for connecting AI agents to MarrowNode.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleOpenCreateModal}
            className="gap-1 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New Token</span>
          </Button>
        </CardHeader>

        <CardContent className="p-4 sm:p-5">
          {isLoadingTokens ? (
            <div className="py-8 text-center text-xs text-text-muted">
              Loading MCP access tokens…
            </div>
          ) : tokens.length === 0 ? (
            <div className="py-8 px-4 text-center space-y-3 border border-dashed border-border dark:border-[#2C3930] rounded-lg bg-surface-subtle/40 dark:bg-[#121915]">
              <div className="w-10 h-10 rounded-full bg-forest/10 dark:bg-[#1E2E23] text-forest dark:text-[#9AC6A7] flex items-center justify-center mx-auto">
                <Plug className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h3 className="text-sm font-semibold text-text-primary dark:text-white">
                  Connect your AI workflow
                </h3>
                <p className="text-xs text-text-muted leading-relaxed">
                  Give compatible AI coding agents access to MarrowNode&apos;s verified project intelligence.
                </p>
              </div>
              <div className="pt-1">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  onClick={handleOpenCreateModal}
                  className="gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Generate MCP Token</span>
                </Button>
              </div>
              <p className="text-[11px] text-text-muted">
                Read-only access • Revocable tokens • Project-scoped permissions
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {tokens.map((t) => {
                const statusLabel = t.revokedAt ? 'Revoked' : t.isActive ? 'Active' : 'Expired';
                const statusVariant = t.revokedAt
                  ? 'neutral'
                  : t.isActive
                  ? 'success'
                  : 'copper';

                return (
                  <div
                    key={t.id}
                    className="p-3.5 rounded-lg border border-border dark:border-[#2C3930] bg-surface-subtle/50 dark:bg-[#141C17] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-text-primary dark:text-white break-words">
                          {t.name}
                        </span>
                        <code className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-surface dark:bg-[#0E1511] border border-border dark:border-[#2C3930] text-text-secondary dark:text-[#C6CDC7]">
                          {t.tokenPrefix}
                        </code>
                        <Badge variant={statusVariant} size="xs">
                          {statusLabel}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-text-muted">
                        <span className="inline-flex items-center gap-1">
                          <FolderGit2 className="w-3 h-3 shrink-0" />
                          <span>Scope: {resolveScopeLabel(t.projectId)}</span>
                        </span>
                        <span>Created: {formatShortDate(t.createdAt)}</span>
                        <span>Expires: {formatShortDate(t.expiresAt)}</span>
                        <span>Last used: {t.lastUsedAt ? formatShortDate(t.lastUsedAt) : 'Never'}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {t.isActive && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isMutating}
                          onClick={() => handleRevokeToken(t.id)}
                          className="text-copper border-copper/40 hover:bg-copper/10 gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Revoke</span>
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 5. Connect an AI Agent Section */}
      <div ref={connectSectionRef} id="mcp-connect-section" className="space-y-3">
        <div>
          <h2 className="text-base font-semibold text-text-primary dark:text-white">
            Connect an AI Agent
          </h2>
          <p className="text-xs text-text-muted mt-0.5">
            Use your MCP token to connect MarrowNode with a compatible AI coding agent.
          </p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Card A: Remote MCP */}
          <Card className="min-w-0">
            <CardHeader className="bg-surface-subtle dark:bg-[#1A221D] flex flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Globe className="w-4 h-4 text-forest dark:text-[#88B094] shrink-0" />
                <CardTitle>Remote MCP</CardTitle>
              </div>
              <Badge variant="forest" size="xs">
                Recommended
              </Badge>
            </CardHeader>
            <CardContent className="p-4 space-y-3 min-w-0">
              <p className="text-xs text-text-secondary dark:text-[#C6CDC7]">
                Connect to MarrowNode remotely using Streamable HTTP.
              </p>

              <div className="p-2.5 rounded border border-border dark:border-[#2C3930] bg-surface-subtle/60 dark:bg-[#121915] flex items-center justify-between gap-2">
                <code className="text-[11px] font-mono text-text-primary dark:text-[#EEF2ED] truncate">
                  {REMOTE_MCP_ENDPOINT}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleCopy('remoteUrl', REMOTE_MCP_ENDPOINT)}
                  className="shrink-0 h-7 px-2"
                >
                  {copiedField === 'remoteUrl' ? (
                    <Check className="w-3.5 h-3.5 text-forest" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </Button>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-text-muted">
                    Generic Streamable HTTP configuration
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleCopy('remoteConfig', REMOTE_MCP_CONFIG)}
                    className="h-7 text-[11px] gap-1"
                  >
                    {copiedField === 'remoteConfig' ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy JSON</span>
                      </>
                    )}
                  </Button>
                </div>
                <pre className="p-3 rounded-lg bg-charcoal text-[#DCE5DF] text-[11px] font-mono overflow-x-auto">
                  {REMOTE_MCP_CONFIG}
                </pre>
              </div>
            </CardContent>
          </Card>

          {/* Card B: Local / stdio */}
          <Card className="min-w-0">
            <CardHeader className="bg-surface-subtle dark:bg-[#1A221D] flex flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Terminal className="w-4 h-4 text-text-muted shrink-0" />
                <CardTitle>Local / stdio</CardTitle>
              </div>
              <Badge variant="neutral" size="xs">
                Local CLI
              </Badge>
            </CardHeader>
            <CardContent className="p-4 space-y-3 min-w-0">
              <p className="text-xs text-text-secondary dark:text-[#C6CDC7]">
                Run the MarrowNode MCP server locally from your project environment.
              </p>

              <div className="p-2.5 rounded border border-border dark:border-[#2C3930] bg-surface-subtle/60 dark:bg-[#121915] text-[11px] font-mono text-text-secondary dark:text-[#C6CDC7] overflow-x-auto">
                npm run mcp:build
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-text-muted">
                    Generic stdio configuration
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleCopy('localConfig', LOCAL_STDIO_CONFIG)}
                    className="h-7 text-[11px] gap-1"
                  >
                    {copiedField === 'localConfig' ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy JSON</span>
                      </>
                    )}
                  </Button>
                </div>
                <pre className="p-3 rounded-lg bg-charcoal text-[#DCE5DF] text-[11px] font-mono overflow-x-auto">
                  {LOCAL_STDIO_CONFIG}
                </pre>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* 6. What can AI agents access? */}
      <Card>
        <CardHeader className="bg-surface-subtle dark:bg-[#1A221D]">
          <CardTitle>What can AI agents access?</CardTitle>
          <p className="text-xs text-text-muted mt-0.5">
            Nine read-only MCP intelligence tools backed by MarrowNode&apos;s analyzed project snapshots.
          </p>
        </CardHeader>
        <CardContent className="p-4 sm:p-5">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {MCP_CAPABILITIES.map((cap) => (
              <div
                key={cap.toolName}
                className="p-3 rounded-lg border border-border dark:border-[#2C3930] bg-surface-subtle/40 dark:bg-[#141C17] space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text-primary dark:text-white">
                    {cap.title}
                  </span>
                  <code className="text-[10px] font-mono text-text-muted shrink-0">
                    {cap.toolName}
                  </code>
                </div>
                <p className="text-xs text-text-secondary dark:text-[#B4BEB6] leading-relaxed">
                  {cap.description}
                </p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 7. Secure by design */}
      <Card>
        <CardHeader className="bg-surface-subtle dark:bg-[#1A221D]">
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-forest dark:text-[#88B094]" />
            <span>Secure by design</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {SECURITY_GUARANTEES.map((item) => (
              <div
                key={item}
                className="flex items-center gap-2 px-3 py-2 rounded border border-border/80 dark:border-[#2C3930] bg-surface-subtle/50 dark:bg-[#141C17] text-xs font-medium text-text-primary dark:text-[#EEF2ED]"
              >
                <Shield className="w-3.5 h-3.5 text-forest dark:text-[#88B094] shrink-0" />
                <span>{item}</span>
              </div>
            ))}
          </div>

          <details className="pt-2 border-t border-border/80 dark:border-border-dark text-xs text-text-muted">
            <summary className="cursor-pointer font-medium hover:text-text-primary dark:hover:text-white select-none">
              Technical details
            </summary>
            <div className="mt-2.5 p-3 rounded-lg bg-surface-subtle dark:bg-[#141A16] border border-border/70 dark:border-[#2C3930] space-y-1.5 text-[11px] leading-relaxed text-text-secondary dark:text-[#C6CDC7]">
              <p>
                • Tokens are stored as SHA-256 hashes in PostgreSQL and validated server-side against expiration, revocation state, and project ownership (`ownerId`).
              </p>
              <p>
                • Repository content (README excerpts, commit messages, source paths) is isolated under explicit untrusted-data boundaries to protect against prompt injection.
              </p>
              <p>
                • Sensitive server values such as GitHub OAuth tokens, webhook secrets, and database credentials are redacted before tool serialization.
              </p>
              <p>
                • Responses report snapshot freshness (`CURRENT`, `STALE`, `INCOMPLETE`, `ANALYZING`, `NO_COMPLETED_ANALYSIS`) so agents know when a project needs re-analysis.
              </p>
            </div>
          </details>
        </CardContent>
      </Card>

      {/* 8. Generate MCP Token Modal */}
      {isCreateModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-mcp-token-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-charcoal/60 backdrop-blur-xs"
        >
          <Card className="w-full max-w-md max-h-[90vh] overflow-y-auto shadow-2xl border-border dark:border-[#2C3930]">
            <CardHeader className="bg-surface-subtle dark:bg-[#1A221D] flex flex-row items-center justify-between gap-2">
              <CardTitle id="create-mcp-token-title" className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-forest dark:text-[#88B094]" />
                <span>Generate MCP Token</span>
              </CardTitle>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                aria-label="Close modal"
                className="p-1 text-text-muted hover:text-text-primary dark:hover:text-white rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </CardHeader>

            <CardContent className="p-4 sm:p-5">
              <form onSubmit={handleGenerateToken} className="space-y-4">
                <div>
                  <label
                    htmlFor="mcp-token-label"
                    className="text-xs font-medium text-text-primary dark:text-white block mb-1.5"
                  >
                    Token name
                  </label>
                  <input
                    id="mcp-token-label"
                    type="text"
                    value={tokenName}
                    onChange={(e) => setTokenName(e.target.value)}
                    placeholder="e.g. Workstation CLI"
                    maxLength={80}
                    className="w-full h-9 px-3 bg-surface border border-border rounded text-xs text-text-primary dark:bg-[#121915] dark:border-[#2C3930] dark:text-[#F2F4F0] focus:outline-none focus:ring-1 focus:ring-forest"
                  />
                </div>

                {/* Token scope */}
                <div className="space-y-2">
                  <label className="text-xs font-medium text-text-primary dark:text-white block">
                    Token scope
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    <label className="flex items-start gap-2.5 p-2.5 rounded border border-border dark:border-[#2C3930] bg-surface-subtle/40 dark:bg-[#141C17] cursor-pointer text-xs">
                      <input
                        type="radio"
                        name="mcp-scope"
                        checked={scopeMode === 'all'}
                        onChange={() => setScopeMode('all')}
                        className="mt-0.5 text-forest focus:ring-forest"
                      />
                      <div>
                        <div className="font-medium text-text-primary dark:text-white">
                          All accessible projects
                        </div>
                        <div className="text-[11px] text-text-muted">
                          Access any project owned by your MarrowNode account.
                        </div>
                      </div>
                    </label>

                    <label className="flex items-start gap-2.5 p-2.5 rounded border border-border dark:border-[#2C3930] bg-surface-subtle/40 dark:bg-[#141C17] cursor-pointer text-xs">
                      <input
                        type="radio"
                        name="mcp-scope"
                        checked={scopeMode === 'specific'}
                        onChange={() => setScopeMode('specific')}
                        className="mt-0.5 text-forest focus:ring-forest"
                      />
                      <div>
                        <div className="font-medium text-text-primary dark:text-white">
                          Specific project
                        </div>
                        <div className="text-[11px] text-text-muted">
                          Restrict token requests strictly to one repository workspace.
                        </div>
                      </div>
                    </label>
                  </div>

                  {scopeMode === 'specific' && (
                    <div className="pt-1">
                      <select
                        aria-label="Select project for scoped MCP token"
                        value={selectedScopeProjectId}
                        onChange={(e) => setSelectedScopeProjectId(e.target.value)}
                        className="w-full h-9 px-3 bg-surface border border-border rounded text-xs text-text-primary dark:bg-[#121915] dark:border-[#2C3930] dark:text-[#F2F4F0]"
                      >
                        {projects.length > 0 ? (
                          projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.githubOwner ? `${p.githubOwner}/${p.name}` : p.name}
                            </option>
                          ))
                        ) : project?.id ? (
                          <option value={project.id}>
                            {project.githubOwner ? `${project.githubOwner}/${project.name}` : project.name}
                          </option>
                        ) : (
                          <option value="">No connected projects available</option>
                        )}
                      </select>
                    </div>
                  )}
                </div>

                {/* Expiration */}
                <div>
                  <label
                    htmlFor="mcp-token-expiry"
                    className="text-xs font-medium text-text-primary dark:text-white block mb-1.5"
                  >
                    Expiration
                  </label>
                  <select
                    id="mcp-token-expiry"
                    value={ttlDays}
                    onChange={(e) => setTtlDays(Number(e.target.value))}
                    className="w-full h-9 px-3 bg-surface border border-border rounded text-xs text-text-primary dark:bg-[#121915] dark:border-[#2C3930] dark:text-[#F2F4F0]"
                  >
                    <option value={7}>7 days</option>
                    <option value={30}>30 days (Recommended)</option>
                    <option value={90}>90 days</option>
                  </select>
                </div>

                {errorMsg && (
                  <div className="p-2.5 rounded border border-copper/40 bg-copper/10 text-copper flex items-center gap-2 text-xs">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span className="break-words">{errorMsg}</span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-border dark:border-[#2C3930]">
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    onClick={() => setIsCreateModalOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    loading={isMutating}
                    disabled={isMutating}
                  >
                    Generate Token
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
