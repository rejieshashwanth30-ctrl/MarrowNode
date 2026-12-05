import { prisma } from '@/lib/prisma';
import {
  getProjectWorkstationContext,
  type ProjectWorkstationContext,
} from '@/lib/services/project-context';
import { askProjectQuestion } from '@/lib/services/ai-query';
import {
  DependencyGraphEngine,
  type DependencyEdge,
} from '@/lib/analysis/graph-engine';
import {
  buildArchitectureGraphModel,
  getFunctionalArea,
} from '@/lib/analysis/architecture-graph-model';
import { classifyRepositoryFile, type CompactParsedAstSummary } from '@/lib/github/analysis';
import { telemetry } from '@/lib/observability/timing';
import { getSafeErrorResponse } from '@/lib/errors';
import { AuthError } from '@/lib/auth';
import type { FileTreeNode } from '@/types';
import { resolveAuthorizedProjectForMcp } from './auth';
import {
  buildMcpCacheKey,
  getCachedMcpResult,
  setCachedMcpResult,
} from './cache';
import {
  MCP_TRUST_BOUNDARY,
  logMcpCall,
  sanitizeMcpOutput,
  validateProjectPath,
  wrapUntrustedRepoText,
} from './security';
import type {
  AskProjectData,
  AskProjectInput,
  GetArchitectureData,
  GetArchitectureInput,
  GetChangeImpactData,
  GetChangeImpactInput,
  GetEvidenceData,
  GetEvidenceInput,
  GetFileContextData,
  GetFileContextInput,
  GetFileDependenciesData,
  GetFileDependenciesInput,
  GetProjectContextData,
  GetProjectContextInput,
  GetProjectHistoryData,
  GetProjectHistoryInput,
  McpAnalysisMetadata,
  McpEvidenceRef,
  McpFreshnessState,
  McpPrincipal,
  McpProjectSummaryRef,
  McpToolEnvelope,
  SearchProjectData,
  SearchProjectInput,
  SearchProjectMatch,
  SearchProjectScope,
} from './types';

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

function normalizeLimit(limit?: number, fallback = DEFAULT_LIMIT): number {
  if (typeof limit !== 'number' || Number.isNaN(limit)) return fallback;
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit)));
}

function normalizeOffset(offset?: number): number {
  if (typeof offset !== 'number' || Number.isNaN(offset)) return 0;
  return Math.max(0, Math.floor(offset));
}

function flattenTreeFiles(nodes: FileTreeNode[]): string[] {
  const result: string[] = [];
  const walk = (items: FileTreeNode[]) => {
    for (const item of items) {
      if (item.type === 'file') result.push(item.path);
      if (item.children && item.children.length > 0) walk(item.children);
    }
  };
  walk(nodes);
  return result;
}

function buildPrincipalProfile(principal: McpPrincipal) {
  return {
    id: principal.userId,
    supabaseUserId: principal.supabaseUserId,
    email: principal.email,
    displayName: principal.displayName,
  };
}

function buildProjectSummaryRef(project: any): McpProjectSummaryRef {
  return {
    id: project.id,
    name: project.name,
    repositoryFullName:
      project.repository?.fullName ||
      (project.githubOwner && project.githubRepositoryName
        ? `${project.githubOwner}/${project.githubRepositoryName}`
        : null),
    owner: project.githubOwner || project.repository?.owner || null,
    repo: project.githubRepositoryName || project.repository?.name || null,
    defaultBranch: project.defaultBranch || 'main',
  };
}

function buildAnalysisMetadata(
  project: any,
  context: ProjectWorkstationContext | null
): {
  hasCompletedAnalysis: boolean;
  isAnalyzingWithoutCompleted: boolean;
  meta: McpAnalysisMetadata;
} {
  const analyses: any[] = Array.isArray(project.analyses) ? project.analyses : [];
  const completedAnalysis =
    analyses.find((a) => a.status === 'COMPLETED' || a.status === 'PARTIALLY_COMPLETED') || null;
  const rawLatest = analyses[0] || null;
  const branch =
    context?.latestAnalysis?.branch ||
    completedAnalysis?.branch ||
    project.defaultBranch ||
    'main';

  if (!completedAnalysis) {
    const isRunning =
      rawLatest?.status === 'RUNNING' ||
      rawLatest?.status === 'PENDING' ||
      rawLatest?.status === 'QUEUED';
    const freshness: McpFreshnessState = isRunning ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS';
    return {
      hasCompletedAnalysis: false,
      isAnalyzingWithoutCompleted: isRunning,
      meta: {
        analysisId: rawLatest?.id || null,
        status: rawLatest?.status || project.analysisStatus || 'PENDING',
        freshness,
        freshnessMessage: isRunning
          ? 'Repository analysis is currently in progress. Wait for completion in MarrowNode before trusting incomplete metrics.'
          : 'No completed analysis snapshot exists for this project yet.',
        isLatestCompleted: false,
        commitSha: rawLatest?.commitSha || null,
        liveHeadSha: null,
        branch,
        analyzedAt: null,
        coveragePercent: null,
        guidanceIfNotCurrent: isRunning
          ? 'Analysis is currently running in MarrowNode. Retry after completion for verified architectural context.'
          : 'Trigger repository analysis from the MarrowNode dashboard Overview page before relying on codebase intelligence.',
      },
    };
  }

  const latestCtx = context?.latestAnalysis;
  let freshness: McpFreshnessState = 'CURRENT';
  let freshnessMessage =
    latestCtx?.freshnessMessage || 'Repository analysis matches the latest completed snapshot.';

  const repoShaMismatch = Boolean(
    project.repository?.currentCommitSha &&
      completedAnalysis.commitSha &&
      project.repository.currentCommitSha !== completedAnalysis.commitSha
  );

  if (latestCtx?.freshness === 'ANALYZING') {
    freshness = 'ANALYZING';
  } else if (latestCtx?.freshness === 'SYNC_FAILED') {
    freshness = 'SYNC_FAILED';
  } else if (latestCtx?.freshness === 'STALE' || repoShaMismatch) {
    freshness = 'STALE';
    if (repoShaMismatch && (!latestCtx?.freshnessMessage || latestCtx.freshness !== 'STALE')) {
      freshnessMessage = `Analyzed commit (${completedAnalysis.commitSha?.slice(0, 7)}) differs from repository HEAD (${project.repository.currentCommitSha?.slice(0, 7)}).`;
    }
  } else if (
    latestCtx?.freshness === 'PARTIAL' ||
    completedAnalysis.status === 'PARTIALLY_COMPLETED' ||
    (context?.coverage &&
      context.coverage.files.source > 0 &&
      context.coverage.files.parsed < context.coverage.files.source)
  ) {
    freshness = 'INCOMPLETE';
    freshnessMessage =
      latestCtx?.freshnessMessage ||
      `Partially analyzed snapshot (${context?.coverage?.files.parsed ?? 0}/${context?.coverage?.files.source ?? 0} source files parsed).`;
  } else if (latestCtx?.freshness === 'UNVERIFIED') {
    freshness = 'UNVERIFIED';
  } else {
    freshness = 'CURRENT';
  }

  let guidanceIfNotCurrent: string | null = null;
  if (freshness === 'STALE') {
    guidanceIfNotCurrent =
      'Repository has newer commits since the last completed analysis. Run "Sync changes" or "Analyze again" in MarrowNode before making high-risk edits.';
  } else if (freshness === 'INCOMPLETE') {
    guidanceIfNotCurrent =
      'Analysis snapshot is partial; some source files or imports were not fully resolved. Trigger a full re-analysis in MarrowNode if complete coverage is required.';
  } else if (freshness === 'ANALYZING') {
    guidanceIfNotCurrent =
      'A newer analysis run is currently in progress; returned data reflects the previous completed snapshot.';
  } else if (freshness === 'SYNC_FAILED') {
    guidanceIfNotCurrent =
      'The latest synchronization failed; returned data comes from the previous completed snapshot. Reconnect or re-sync in MarrowNode.';
  } else if (freshness === 'UNVERIFIED') {
    guidanceIfNotCurrent =
      'Live GitHub HEAD verification was unavailable; using the last completed analysis snapshot.';
  }

  const coveragePercent =
    completedAnalysis.coverage ??
    context?.coverage?.overallCoveragePercent ??
    null;

  return {
    hasCompletedAnalysis: true,
    isAnalyzingWithoutCompleted: false,
    meta: {
      analysisId: completedAnalysis.id,
      status: completedAnalysis.status,
      freshness,
      freshnessMessage,
      isLatestCompleted: true,
      commitSha: completedAnalysis.commitSha || null,
      liveHeadSha: latestCtx?.liveHeadSha || project.repository?.currentCommitSha || null,
      branch,
      analyzedAt: completedAnalysis.completedAt
        ? new Date(completedAnalysis.completedAt).toISOString()
        : new Date(completedAnalysis.createdAt).toISOString(),
      coveragePercent,
      guidanceIfNotCurrent,
    },
  };
}

function buildErrorEnvelope<T = null>(params: {
  tool: string;
  status: McpToolEnvelope['status'];
  code: string;
  message: string;
  project?: McpProjectSummaryRef | null;
  analysis?: McpAnalysisMetadata | null;
  data?: T;
  startMs: number;
  principal?: McpPrincipal;
}): McpToolEnvelope<T> {
  const envelope: McpToolEnvelope<T> = sanitizeMcpOutput({
    status: params.status,
    trustBoundary: MCP_TRUST_BOUNDARY,
    project: params.project ?? null,
    analysis: params.analysis ?? null,
    data: (params.data ?? null) as T,
    evidence: [],
    errors: [{ code: params.code, message: params.message }],
    meta: {
      tool: params.tool,
      cached: false,
      durationMs: Math.round(performance.now() - params.startMs),
    },
  });

  logMcpCall({
    tool: params.tool,
    userId: params.principal?.userId,
    authMethod: params.principal?.authMethod,
    projectId: params.project?.id,
    durationMs: envelope.meta?.durationMs || 0,
    status: params.status,
    cacheHit: false,
    resultBytes: Buffer.byteLength(JSON.stringify(envelope), 'utf8'),
  });

  return envelope;
}

function finalizeEnvelope<T>(params: {
  tool: string;
  status?: McpToolEnvelope['status'];
  project: McpProjectSummaryRef;
  analysis: McpAnalysisMetadata;
  data: T;
  evidence: McpEvidenceRef[];
  pagination?: McpToolEnvelope['pagination'];
  errors?: McpToolEnvelope['errors'];
  cached: boolean;
  startMs: number;
  principal: McpPrincipal;
}): McpToolEnvelope<T> {
  const durationMs = Math.round(performance.now() - params.startMs);
  const envelope: McpToolEnvelope<T> = sanitizeMcpOutput({
    status: params.status || 'OK',
    trustBoundary: MCP_TRUST_BOUNDARY,
    project: params.project,
    analysis: params.analysis,
    data: params.data,
    evidence: params.evidence,
    ...(params.pagination ? { pagination: params.pagination } : {}),
    ...(params.errors && params.errors.length > 0 ? { errors: params.errors } : {}),
    meta: {
      tool: params.tool,
      cached: params.cached,
      durationMs,
    },
  });

  logMcpCall({
    tool: params.tool,
    userId: params.principal.userId,
    authMethod: params.principal.authMethod,
    projectId: params.project.id,
    durationMs,
    status: envelope.status,
    cacheHit: params.cached,
    resultBytes: Buffer.byteLength(JSON.stringify(envelope), 'utf8'),
  });

  return envelope;
}

/**
 * Loads parsed AST summaries stored in completed AnalysisBatch rows (or AstFileCache fallback).
 */
async function loadParsedAstSummaries(params: {
  analysisId: string | null;
  repositoryId?: string | null;
  targetFilePath?: string;
}): Promise<Map<string, CompactParsedAstSummary>> {
  const map = new Map<string, CompactParsedAstSummary>();

  if (params.analysisId) {
    const batches = await prisma.analysisBatch
      .findMany({
        where: { analysisId: params.analysisId, status: 'COMPLETED' },
        select: { parsedFilesJson: true },
      })
      .catch(() => []);

    for (const batch of batches) {
      if (!Array.isArray(batch.parsedFilesJson)) continue;
      for (const item of batch.parsedFilesJson as unknown as CompactParsedAstSummary[]) {
        if (!item?.filePath) continue;
        if (!params.targetFilePath || item.filePath === params.targetFilePath) {
          map.set(item.filePath, item);
        }
      }
    }
  }

  // Fallback to AstFileCache if needed for a single target file
  if (params.targetFilePath && !map.has(params.targetFilePath) && params.repositoryId) {
    const cachedRow = await prisma.astFileCache
      .findFirst({
        where: {
          repositoryId: params.repositoryId,
          filePath: params.targetFilePath,
        },
        orderBy: { createdAt: 'desc' },
      })
      .catch(() => null);
    if (cachedRow?.parsedAstJson) {
      map.set(
        params.targetFilePath,
        cachedRow.parsedAstJson as unknown as CompactParsedAstSummary
      );
    }
  }

  return map;
}

function reconstructDependencyPaths(
  target: string,
  directConsumers: Array<{ path: string }>,
  transitiveConsumers: Array<{ path: string; via: string; depth: number }>,
  maxPaths = 20
): string[][] {
  const directSet = new Set(directConsumers.map((d) => d.path));
  const viaMap = new Map<string, string>();
  for (const tc of transitiveConsumers) {
    viaMap.set(tc.path, tc.via);
  }

  const paths: string[][] = [];
  for (const d of directConsumers.slice(0, maxPaths)) {
    paths.push([target, d.path]);
  }

  for (const tc of transitiveConsumers) {
    if (paths.length >= maxPaths) break;
    const chain: string[] = [tc.path];
    let curr: string | undefined = tc.via;
    const seen = new Set<string>([tc.path]);
    let steps = 0;
    while (curr && !seen.has(curr) && steps < 10) {
      chain.push(curr);
      seen.add(curr);
      if (directSet.has(curr)) break;
      curr = viaMap.get(curr);
      steps++;
    }
    chain.push(target);
    paths.push(chain.reverse());
  }

  return paths.slice(0, maxPaths);
}

function detectAuthTechnologyFromContext(
  context: ProjectWorkstationContext,
  allFiles: string[]
): string | null {
  const deps = context.dependencies || [];
  const authDeps = deps.filter((d) =>
    /(supabase|next-auth|clerk|lucia|auth0|firebase|passport|jose|jsonwebtoken)/i.test(d)
  );
  if (authDeps.some((d) => /supabase/i.test(d)) || allFiles.some((f) => /supabase/i.test(f))) {
    return 'Supabase Auth';
  }
  if (authDeps.length > 0) return authDeps[0];
  if (allFiles.some((f) => /(^|\/)(auth|login|oauth|session)(\/|\.|$)/i.test(f))) {
    return 'Custom server auth handlers';
  }
  return null;
}

function detectDatabaseFromContext(
  context: ProjectWorkstationContext,
  allFiles: string[]
): string | null {
  if (context.project.database) return context.project.database;
  const deps = context.dependencies || [];
  const hasSchemaPrisma = allFiles.some((f) => f.endsWith('schema.prisma'));
  if (deps.some((d) => d.includes('prisma')) || hasSchemaPrisma) {
    return 'PostgreSQL / Prisma';
  }
  if (deps.some((d) => /mongoose|mongodb/i.test(d))) return 'MongoDB';
  if (deps.some((d) => /drizzle-orm/i.test(d))) return 'Drizzle ORM';
  if (deps.some((d) => /^(pg|postgres|@neondatabase)/i.test(d))) return 'PostgreSQL';
  if (deps.some((d) => /mysql/i.test(d))) return 'MySQL';
  if (deps.some((d) => /sqlite/i.test(d))) return 'SQLite';
  return null;
}

// =========================================================================
// TOOL 1: get_project_context
// =========================================================================
export async function mcpGetProjectContext(
  principal: McpPrincipal,
  input: GetProjectContextInput = {}
): Promise<McpToolEnvelope<GetProjectContextData | null>> {
  const startMs = performance.now();
  const tool = 'get_project_context';

  try {
    const project = await resolveAuthorizedProjectForMcp(principal, input.projectId);
    const projectRef = buildProjectSummaryRef(project);
    const profile = buildPrincipalProfile(principal);

    const context = await telemetry.measure(
      'mcp.get_project_context',
      () =>
        getProjectWorkstationContext(project.id, {
          profile,
          checkFreshnessLive: input.verifyFreshness !== false,
        }),
      { projectId: project.id }
    );

    const { hasCompletedAnalysis, isAnalyzingWithoutCompleted, meta } = buildAnalysisMetadata(
      project,
      context
    );

    if (!hasCompletedAnalysis) {
      return buildErrorEnvelope({
        tool,
        status: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        code: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        message: meta.freshnessMessage,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    const cacheKey = buildMcpCacheKey({
      userId: principal.userId,
      projectId: project.id,
      analysisId: meta.analysisId,
      commitSha: meta.commitSha,
      tool,
      args: { verifyFreshness: input.verifyFreshness === true },
    });
    const cached = getCachedMcpResult<McpToolEnvelope<GetProjectContextData>>(cacheKey);
    if (cached) {
      const cloned = { ...cached, meta: { ...cached.meta, tool, cached: true } };
      logMcpCall({
        tool,
        userId: principal.userId,
        authMethod: principal.authMethod,
        projectId: project.id,
        durationMs: Math.round(performance.now() - startMs),
        status: cloned.status,
        cacheHit: true,
      });
      return cloned;
    }

    const allFiles = flattenTreeFiles(context.fileTree);
    const depEdges = context.dependencyEdges || [];
    const archModel = buildArchitectureGraphModel({
      nodes: context.nodes,
      edges: context.edges,
      dependencyEdges: depEdges,
      cycles: context.cycles || [],
      fileTree: context.fileTree,
      projectName: project.name,
      framework: context.summary.framework,
      externalDependencies: context.dependencies,
      packageUsageMap: context.packageUsageMap,
    });

    const summaryJson = (project.analyses.find((a: any) => a.id === meta.analysisId)?.summaryJson as any) || {};
    const fileCounts = summaryJson?.coverage?.files || {};

    const data: GetProjectContextData = {
      projectName: context.project.name,
      repositoryIdentity: {
        fullName: projectRef.repositoryFullName,
        owner: projectRef.owner,
        name: projectRef.repo,
        url: project.repository?.url || null,
        visibility: context.project.visibility,
        isPrivate: project.repository?.isPrivate ?? null,
      },
      branch: meta.branch,
      analyzedCommitSha: meta.commitSha,
      analysisStatus: meta.status,
      framework: context.project.framework || context.summary.framework || null,
      languages: {
        primary: context.project.primaryLanguage || context.summary.topLanguage || null,
      },
      database: detectDatabaseFromContext(context, allFiles),
      authTechnology: detectAuthTechnologyFromContext(context, allFiles),
      counts: {
        totalFiles: context.coverage?.files.discovered ?? context.summary.totalFiles ?? allFiles.length,
        sourceFiles: context.coverage?.files.source ?? fileCounts.source ?? allFiles.length,
        parsedSourceFiles: context.coverage?.files.parsed ?? fileCounts.parsed ?? 0,
        testFiles: Number(fileCounts.test || 0),
        configFiles: Number(fileCounts.config || 0),
        documentationFiles: Number(fileCounts.documentation || (context.summary.hasReadme ? 1 : 0)),
        dependenciesDetected: context.dependencies.length,
        architectureAreas: archModel.nodes.filter((n) => !n.isExternal && n.type !== 'Root').length,
        dependencyEdges: depEdges.length,
        commitsTracked: context.historyTotalCount ?? context.timeline.length,
      },
      dependencies: {
        total: context.dependencies.length,
        items: context.dependencies.slice(0, 30),
        hasMore: context.dependencies.length > 30,
      },
      modulesSummary: archModel.nodes
        .filter((n) => !n.isExternal && n.type !== 'Root')
        .slice(0, 20)
        .map((n) => ({
          name: n.name,
          path: n.path,
          type: n.type,
          filesCount: n.filesCount,
        })),
      documentation: {
        hasReadme: context.summary.hasReadme,
        readmeExcerpt: wrapUntrustedRepoText(context.summary.readmePreview, 800),
      },
      gitHistoryAvailable: (context.historyTotalCount ?? context.timeline.length) > 0,
      cyclesDetectedCount: (context.cycles || []).length,
      coverage: {
        overallPercent: meta.coveragePercent,
        sourceFilesCoveragePercent: context.coverage?.files.coveragePercent ?? null,
        importsResolutionPercent: context.coverage?.imports.resolutionPercent ?? null,
      },
    };

    const evidence: McpEvidenceRef[] = context.evidenceItems.slice(0, 8).map((ev) => ({
      id: ev.id,
      type: ev.type,
      path: ev.pathOrIdentifier,
      snippet: wrapUntrustedRepoText(ev.snippetOrContext, 200)?.text || undefined,
      untrustedContent: true,
      commitSha: meta.commitSha,
      analysisId: meta.analysisId,
    }));

    const result = finalizeEnvelope({
      tool,
      project: projectRef,
      analysis: meta,
      data,
      evidence,
      cached: false,
      startMs,
      principal,
    });
    setCachedMcpResult(cacheKey, result);
    return result;
  } catch (err: any) {
    const safe = getSafeErrorResponse(err, 'Failed to get project context via MCP.');
    return buildErrorEnvelope({
      tool,
      status: safe.statusCode === 401 ? 'UNAUTHORIZED' : safe.statusCode === 403 ? 'FORBIDDEN' : safe.statusCode === 404 ? 'NOT_FOUND' : 'ERROR',
      code: safe.category,
      message: safe.message,
      startMs,
      principal,
    });
  }
}

// =========================================================================
// TOOL 2: search_project
// =========================================================================
export async function mcpSearchProject(
  principal: McpPrincipal,
  input: SearchProjectInput
): Promise<McpToolEnvelope<SearchProjectData | null>> {
  const startMs = performance.now();
  const tool = 'search_project';

  try {
    const rawQuery = typeof input.query === 'string' ? input.query.trim() : '';
    if (!rawQuery || rawQuery.length > 200) {
      return buildErrorEnvelope({
        tool,
        status: 'INVALID_INPUT',
        code: 'INVALID_QUERY',
        message: 'Search query must be between 1 and 200 characters.',
        startMs,
        principal,
      });
    }

    const scope: SearchProjectScope = input.scope || 'all';
    const limit = normalizeLimit(input.limit, 25);
    const offset = normalizeOffset(input.offset);

    const project = await resolveAuthorizedProjectForMcp(principal, input.projectId);
    const projectRef = buildProjectSummaryRef(project);
    const profile = buildPrincipalProfile(principal);
    const context = await getProjectWorkstationContext(project.id, {
      profile,
      checkFreshnessLive: false,
    });

    const { hasCompletedAnalysis, isAnalyzingWithoutCompleted, meta } = buildAnalysisMetadata(
      project,
      context
    );
    if (!hasCompletedAnalysis) {
      return buildErrorEnvelope({
        tool,
        status: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        code: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        message: meta.freshnessMessage,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    const cacheKey = buildMcpCacheKey({
      userId: principal.userId,
      projectId: project.id,
      analysisId: meta.analysisId,
      commitSha: meta.commitSha,
      tool,
      args: { query: rawQuery.toLowerCase(), scope, limit, offset },
    });
    const cached = getCachedMcpResult<McpToolEnvelope<SearchProjectData>>(cacheKey);
    if (cached) {
      return { ...cached, meta: { ...cached.meta, tool, cached: true } };
    }

    const qLower = rawQuery.toLowerCase();
    const tokens = qLower
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    const matchAllTokens = (text: string) => {
      const target = text.toLowerCase();
      if (target.includes(qLower)) return true;
      return tokens.length > 0 && tokens.every((t) => target.includes(t));
    };

    const allFiles = flattenTreeFiles(context.fileTree);
    const ranked: Array<{ score: number; match: SearchProjectMatch }> = [];

    // 1. Search files & routes
    if (scope === 'all' || scope === 'files' || scope === 'routes') {
      for (const filePath of allFiles) {
        const lowerPath = filePath.toLowerCase();
        const isRouteFile =
          /(?:^|\/)(?:app\/.*(?:route|page)\.[tj]sx?|pages\/.*\.[tj]sx?|api\/.*\.[tj]s)$/i.test(
            filePath
          );
        if (scope === 'routes' && !isRouteFile) continue;

        if (matchAllTokens(filePath)) {
          const area = getFunctionalArea(filePath, { isFilePath: true });
          const exactBase = (filePath.split('/').pop() || '').toLowerCase() === qLower;
          const score = lowerPath === qLower ? 100 : exactBase ? 90 : isRouteFile ? 75 : 65;
          ranked.push({
            score,
            match: {
              kind: isRouteFile && scope === 'routes' ? 'route' : 'file',
              path: filePath,
              title: filePath.split('/').pop() || filePath,
              area: area.areaPath,
              matchReason: exactBase ? 'Exact filename match' : 'Analyzed file path match',
              evidenceRef: `${filePath} @ ${meta.commitSha?.slice(0, 7) || 'snapshot'}`,
            },
          });
        }
      }
    }

    // 2. Search architecture areas / modules
    if (scope === 'all' || scope === 'modules') {
      const archModel = buildArchitectureGraphModel({
        nodes: context.nodes,
        edges: context.edges,
        dependencyEdges: context.dependencyEdges || [],
        cycles: context.cycles || [],
        fileTree: context.fileTree,
        projectName: project.name,
        framework: context.summary.framework,
        externalDependencies: context.dependencies,
        packageUsageMap: context.packageUsageMap,
      });
      for (const n of archModel.nodes) {
        if (n.isExternal) continue;
        if (matchAllTokens(`${n.name} ${n.path} ${n.type}`)) {
          ranked.push({
            score: n.path.toLowerCase() === qLower ? 95 : 78,
            match: {
              kind: 'module',
              path: n.path,
              title: n.name,
              area: n.type,
              matchReason: `Architecture tier (${n.filesCount} files)`,
              evidenceRef: `architecture:${n.id}`,
            },
          });
        }
      }
    }

    // 3. Search symbols (from AST edges + parsed AnalysisBatch summaries)
    if (scope === 'all' || scope === 'symbols') {
      const seenSymbols = new Set<string>();
      for (const edge of context.dependencyEdges || []) {
        for (const sym of edge.symbols || []) {
          if (matchAllTokens(sym)) {
            const key = `${sym}@${edge.target}`;
            if (seenSymbols.has(key)) continue;
            seenSymbols.add(key);
            ranked.push({
              score: sym.toLowerCase() === qLower ? 92 : 70,
              match: {
                kind: 'symbol',
                path: edge.target,
                title: sym,
                area: getFunctionalArea(edge.target, { isFilePath: true }).areaPath,
                matchReason: `Imported by ${edge.source}:${edge.line || 1}`,
                evidenceRef: `${edge.source}:${edge.line || 1}`,
              },
            });
          }
        }
      }

      if (meta.analysisId) {
        const astMap = await loadParsedAstSummaries({ analysisId: meta.analysisId });
        for (const [filePath, summary] of Array.from(astMap.entries())) {
          for (const reExp of summary.reExports || []) {
            if (reExp.name && matchAllTokens(reExp.name)) {
              const key = `${reExp.name}@${filePath}`;
              if (seenSymbols.has(key)) continue;
              seenSymbols.add(key);
              ranked.push({
                score: reExp.name.toLowerCase() === qLower ? 92 : 72,
                match: {
                  kind: 'symbol',
                  path: filePath,
                  title: reExp.name,
                  area: getFunctionalArea(filePath, { isFilePath: true }).areaPath,
                  matchReason: `Re-exported at line ${reExp.line}`,
                  evidenceRef: `${filePath}:${reExp.line}`,
                },
              });
            }
          }
        }
      }
    }

    // 4. Search dependencies
    if (scope === 'all' || scope === 'dependencies') {
      for (const dep of context.dependencies) {
        if (matchAllTokens(dep)) {
          const users = context.packageUsageMap?.[dep] || [];
          ranked.push({
            score: dep.toLowerCase() === qLower ? 94 : 68,
            match: {
              kind: 'dependency',
              path: `package:${dep}`,
              title: dep,
              area: 'External Dependency',
              matchReason:
                users.length > 0
                  ? `Imported by ${users.length} file(s)`
                  : 'Declared in package manifest',
              evidenceRef: users[0] || 'package.json',
            },
          });
        }
      }
    }

    // 5. Search stored evidence items
    if (scope === 'all' || scope === 'evidence') {
      for (const ev of context.evidenceItems) {
        const hay = `${ev.type} ${ev.name} ${ev.pathOrIdentifier} ${ev.snippetOrContext || ''}`;
        if (matchAllTokens(hay)) {
          ranked.push({
            score: 60,
            match: {
              kind: 'evidence',
              path: ev.pathOrIdentifier,
              title: ev.name,
              area: ev.type,
              matchReason: `${ev.type} evidence`,
              untrustedExcerpt: wrapUntrustedRepoText(ev.snippetOrContext, 220) || undefined,
              evidenceRef: ev.id,
            },
          });
        }
      }
    }

    ranked.sort((a, b) => b.score - a.score || a.match.path.localeCompare(b.match.path));
    const total = ranked.length;
    const paged = ranked.slice(offset, offset + limit).map((r) => r.match);

    const evidence: McpEvidenceRef[] = paged.slice(0, 6).map((m) => ({
      type: m.kind,
      path: m.path,
      reference: m.evidenceRef || undefined,
      commitSha: meta.commitSha,
      analysisId: meta.analysisId,
    }));

    const envelope = finalizeEnvelope<SearchProjectData>({
      tool,
      project: projectRef,
      analysis: meta,
      data: {
        query: rawQuery,
        scope,
        matches: paged,
      },
      evidence,
      pagination: {
        total,
        limit,
        offset,
        hasMore: offset + paged.length < total,
      },
      cached: false,
      startMs,
      principal,
    });
    setCachedMcpResult(cacheKey, envelope);
    return envelope;
  } catch (err: any) {
    const safe = getSafeErrorResponse(err, 'Failed to search project via MCP.');
    return buildErrorEnvelope({
      tool,
      status: safe.statusCode === 401 ? 'UNAUTHORIZED' : safe.statusCode === 403 ? 'FORBIDDEN' : safe.statusCode === 404 ? 'NOT_FOUND' : 'ERROR',
      code: safe.category,
      message: safe.message,
      startMs,
      principal,
    });
  }
}

// =========================================================================
// TOOL 3: get_file_context
// =========================================================================
export async function mcpGetFileContext(
  principal: McpPrincipal,
  input: GetFileContextInput
): Promise<McpToolEnvelope<GetFileContextData | null>> {
  const startMs = performance.now();
  const tool = 'get_file_context';

  try {
    const pathCheck = validateProjectPath(input.filePath);
    if (!pathCheck.ok) {
      return buildErrorEnvelope({
        tool,
        status: 'INVALID_INPUT',
        code: 'INVALID_PATH',
        message: pathCheck.error,
        startMs,
        principal,
      });
    }
    const targetPath = pathCheck.normalizedPath;

    const project = await resolveAuthorizedProjectForMcp(principal, input.projectId);
    const projectRef = buildProjectSummaryRef(project);
    const profile = buildPrincipalProfile(principal);
    const context = await getProjectWorkstationContext(project.id, {
      profile,
      checkFreshnessLive: false,
    });

    const { hasCompletedAnalysis, isAnalyzingWithoutCompleted, meta } = buildAnalysisMetadata(
      project,
      context
    );
    if (!hasCompletedAnalysis) {
      return buildErrorEnvelope({
        tool,
        status: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        code: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        message: meta.freshnessMessage,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    const cacheKey = buildMcpCacheKey({
      userId: principal.userId,
      projectId: project.id,
      analysisId: meta.analysisId,
      commitSha: meta.commitSha,
      tool,
      args: { filePath: targetPath },
    });
    const cached = getCachedMcpResult<McpToolEnvelope<GetFileContextData>>(cacheKey);
    if (cached) {
      return { ...cached, meta: { ...cached.meta, tool, cached: true } };
    }

    const allFiles = flattenTreeFiles(context.fileTree);
    const depEdges: DependencyEdge[] = (context.dependencyEdges || []) as DependencyEdge[];
    const existsInTree = allFiles.includes(targetPath);
    const appearsInEdges = depEdges.some(
      (e) => e.source === targetPath || e.target === targetPath
    );

    const astMap = await loadParsedAstSummaries({
      analysisId: meta.analysisId,
      repositoryId: project.repository?.id,
      targetFilePath: targetPath,
    });
    const astSummary = astMap.get(targetPath) || null;

    if (!existsInTree && !appearsInEdges && !astSummary) {
      return buildErrorEnvelope({
        tool,
        status: 'NOT_FOUND',
        code: 'FILE_NOT_FOUND',
        message: `File "${targetPath}" does not exist in the analyzed snapshot for project "${project.name}".`,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    const engine = new DependencyGraphEngine(depEdges);
    const blast = engine.calculateBlastRadius(targetPath, 'interface');
    const area = getFunctionalArea(targetPath, { isFilePath: true });

    const outboundEdges = depEdges.filter((e) => e.source === targetPath);
    const outboundBySpecifier = new Map<string, string>();
    for (const oe of outboundEdges) {
      outboundBySpecifier.set(oe.target, oe.target);
    }

    const imports = (astSummary?.imports || []).map((imp) => {
      const matchedEdge = outboundEdges.find(
        (e) =>
          e.line === imp.line ||
          e.target.endsWith(imp.specifier.replace(/^\.+\//, ''))
      );
      return {
        specifier: imp.specifier,
        resolvedTarget: matchedEdge?.target || null,
        line: imp.line,
        symbols: imp.symbols || [],
        isTypeOnly: Boolean(imp.isTypeOnly),
        kind: imp.kind,
      };
    });

    const externalPackages = new Set<string>();
    for (const [pkg, files] of Object.entries(context.packageUsageMap || {})) {
      if (files.includes(targetPath)) externalPackages.add(pkg);
    }
    for (const imp of astSummary?.imports || []) {
      if (!imp.specifier.startsWith('.') && !imp.specifier.startsWith('@/') && !imp.specifier.startsWith('~/')) {
        const pkgName = imp.specifier.startsWith('@')
          ? imp.specifier.split('/').slice(0, 2).join('/')
          : imp.specifier.split('/')[0];
        if (pkgName) externalPackages.add(pkgName);
      }
    }

    const relatedFiles = allFiles
      .filter((f) => {
        if (f === targetPath) return false;
        const fArea = getFunctionalArea(f, { isFilePath: true });
        return fArea.areaId === area.areaId;
      })
      .slice(0, 12);

    const ext = targetPath.includes('.') ? `.${targetPath.split('.').pop()}` : null;
    const rawSymbols = (astSummary as any)?.symbols;
    const declarations = Array.isArray(rawSymbols)
      ? rawSymbols.slice(0, 40).map((s: any) => ({
          name: String(s.name || ''),
          kind: String(s.kind || 'unknown'),
          line: Number(s.line || 0),
          isExported: Boolean(s.isExported),
        }))
      : [];

    const data: GetFileContextData = {
      filePath: targetPath,
      existsInSnapshot: true,
      classification: classifyRepositoryFile(targetPath),
      extension: ext,
      loc: astSummary?.loc ?? null,
      moduleArea: {
        id: area.areaId,
        name: area.areaName,
        path: area.areaPath,
        type: area.areaType,
        isEntryPoint: area.isEntryPoint,
      },
      declarations,
      imports,
      reExports: astSummary?.reExports || [],
      consumers: blast.directConsumers.slice(0, 40).map((c) => ({
        path: c.path,
        line: c.line,
        relationship: c.relationship,
        symbols: c.symbols,
      })),
      internalDependencies: outboundEdges.slice(0, 40).map((e) => ({
        path: e.target,
        line: e.line,
        relationship: e.relationship || 'imports',
        symbols: e.symbols,
      })),
      externalPackages: Array.from(externalPackages).slice(0, 25),
      relatedFiles,
      astIndexed: Boolean(astSummary),
    };

    const evidence: McpEvidenceRef[] = [
      {
        type: 'file',
        path: targetPath,
        reference: `Snapshot commit ${meta.commitSha?.slice(0, 7) || 'unknown'}`,
        commitSha: meta.commitSha,
        analysisId: meta.analysisId,
      },
      ...blast.directConsumers.slice(0, 5).map((c) => ({
        type: 'edge',
        path: c.path,
        symbolOrRelationship: c.relationship,
        reference: `${c.path}:${c.line}`,
        commitSha: meta.commitSha,
        analysisId: meta.analysisId,
      })),
    ];

    const result = finalizeEnvelope({
      tool,
      project: projectRef,
      analysis: meta,
      data,
      evidence,
      cached: false,
      startMs,
      principal,
    });
    setCachedMcpResult(cacheKey, result);
    return result;
  } catch (err: any) {
    const safe = getSafeErrorResponse(err, 'Failed to retrieve file context via MCP.');
    return buildErrorEnvelope({
      tool,
      status: safe.statusCode === 401 ? 'UNAUTHORIZED' : safe.statusCode === 403 ? 'FORBIDDEN' : safe.statusCode === 404 ? 'NOT_FOUND' : 'ERROR',
      code: safe.category,
      message: safe.message,
      startMs,
      principal,
    });
  }
}

// =========================================================================
// TOOL 4: get_file_dependencies
// =========================================================================
export async function mcpGetFileDependencies(
  principal: McpPrincipal,
  input: GetFileDependenciesInput
): Promise<McpToolEnvelope<GetFileDependenciesData | null>> {
  const startMs = performance.now();
  const tool = 'get_file_dependencies';

  try {
    const isPkgTarget = typeof input.target === 'string' && input.target.trim().startsWith('package:');
    let cleanTarget = '';
    if (isPkgTarget) {
      cleanTarget = input.target.trim().slice('package:'.length).trim();
      if (!cleanTarget) {
        return buildErrorEnvelope({
          tool,
          status: 'INVALID_INPUT',
          code: 'INVALID_TARGET',
          message: 'Package target cannot be empty.',
          startMs,
          principal,
        });
      }
    } else {
      const pathCheck = validateProjectPath(input.target);
      if (!pathCheck.ok) {
        return buildErrorEnvelope({
          tool,
          status: 'INVALID_INPUT',
          code: 'INVALID_TARGET',
          message: pathCheck.error,
          startMs,
          principal,
        });
      }
      cleanTarget = pathCheck.normalizedPath;
    }

    const limit = normalizeLimit(input.limit, 40);
    const includeTransitive = input.includeTransitive !== false;

    const project = await resolveAuthorizedProjectForMcp(principal, input.projectId);
    const projectRef = buildProjectSummaryRef(project);
    const profile = buildPrincipalProfile(principal);
    const context = await getProjectWorkstationContext(project.id, {
      profile,
      checkFreshnessLive: false,
    });

    const { hasCompletedAnalysis, isAnalyzingWithoutCompleted, meta } = buildAnalysisMetadata(
      project,
      context
    );
    if (!hasCompletedAnalysis) {
      return buildErrorEnvelope({
        tool,
        status: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        code: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        message: meta.freshnessMessage,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    const cacheKey = buildMcpCacheKey({
      userId: principal.userId,
      projectId: project.id,
      analysisId: meta.analysisId,
      commitSha: meta.commitSha,
      tool,
      args: { target: input.target.trim(), includeTransitive, limit },
    });
    const cached = getCachedMcpResult<McpToolEnvelope<GetFileDependenciesData>>(cacheKey);
    if (cached) {
      return { ...cached, meta: { ...cached.meta, tool, cached: true } };
    }

    const allFiles = flattenTreeFiles(context.fileTree);
    const depEdges: DependencyEdge[] = (context.dependencyEdges || []) as DependencyEdge[];

    if (isPkgTarget) {
      const importers = context.packageUsageMap?.[cleanTarget] || [];
      if (importers.length === 0 && !context.dependencies.includes(cleanTarget)) {
        return buildErrorEnvelope({
          tool,
          status: 'NOT_FOUND',
          code: 'PACKAGE_NOT_FOUND',
          message: `External package "${cleanTarget}" is not in the analyzed dependency manifest or source imports.`,
          project: projectRef,
          analysis: meta,
          startMs,
          principal,
        });
      }

      const data: GetFileDependenciesData = {
        target: cleanTarget,
        targetKind: 'package',
        directDependencies: [],
        directConsumers: importers.slice(0, limit).map((p) => ({
          path: p,
          line: 1,
          relationship: `Imports package ${cleanTarget}`,
        })),
        transitiveConsumers: [],
        externalPackages: [cleanTarget],
        dependencyPaths: importers.slice(0, 15).map((p) => [cleanTarget, p]),
        cycles: [],
        hasCycles: false,
      };

      const env = finalizeEnvelope({
        tool,
        project: projectRef,
        analysis: meta,
        data,
        evidence: importers.slice(0, 6).map((p) => ({
          type: 'package_usage',
          path: p,
          symbolOrRelationship: `imports ${cleanTarget}`,
          commitSha: meta.commitSha,
          analysisId: meta.analysisId,
        })),
        pagination: {
          total: importers.length,
          limit,
          offset: 0,
          hasMore: importers.length > limit,
        },
        cached: false,
        startMs,
        principal,
      });
      setCachedMcpResult(cacheKey, env);
      return env;
    }

    // Verify file or module target exists in analyzed repository snapshot
    const targetExistsAsFile = allFiles.includes(cleanTarget);
    const targetExistsAsModule =
      allFiles.some((f) => f.startsWith(`${cleanTarget}/`)) ||
      context.modules.includes(cleanTarget) ||
      depEdges.some(
        (e) =>
          e.source === cleanTarget ||
          e.target === cleanTarget ||
          e.source.startsWith(`${cleanTarget}/`) ||
          e.target.startsWith(`${cleanTarget}/`)
      );

    if (!targetExistsAsFile && !targetExistsAsModule) {
      return buildErrorEnvelope({
        tool,
        status: 'NOT_FOUND',
        code: 'TARGET_NOT_FOUND',
        message: `Target "${cleanTarget}" was not found in analyzed repository files or modules.`,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    const matchesTargetPath = (p: string) => p === cleanTarget || p.startsWith(`${cleanTarget}/`);
    const directOutboundEdges = depEdges.filter(
      (e) => matchesTargetPath(e.source) && !matchesTargetPath(e.target)
    );

    const engine = new DependencyGraphEngine(depEdges);
    const blast = engine.calculateBlastRadius(cleanTarget, 'interface');

    const transitiveList = includeTransitive ? blast.transitiveConsumers.slice(0, limit) : [];
    const dependencyPaths = reconstructDependencyPaths(
      cleanTarget,
      blast.directConsumers,
      transitiveList,
      20
    );

    const externalPackages = new Set<string>();
    for (const [pkg, files] of Object.entries(context.packageUsageMap || {})) {
      if (files.some((f) => matchesTargetPath(f))) externalPackages.add(pkg);
    }

    const data: GetFileDependenciesData = {
      target: cleanTarget,
      targetKind: targetExistsAsFile ? 'file' : 'module',
      directDependencies: directOutboundEdges.slice(0, limit).map((e) => ({
        path: e.target,
        line: e.line,
        relationship: e.relationship || 'imports',
        symbols: e.symbols,
      })),
      directConsumers: blast.directConsumers.slice(0, limit).map((c) => ({
        path: c.path,
        line: c.line,
        relationship: c.relationship,
        symbols: c.symbols,
      })),
      transitiveConsumers: transitiveList,
      externalPackages: Array.from(externalPackages).slice(0, 25),
      dependencyPaths,
      cycles: blast.cycles,
      hasCycles: blast.cycles.length > 0,
    };

    const evidence: McpEvidenceRef[] = [
      ...directOutboundEdges.slice(0, 5).map((e) => ({
        type: 'dependency_edge',
        path: e.source,
        symbolOrRelationship: `-> ${e.target}`,
        reference: `${e.source}:${e.line || 1}`,
        commitSha: meta.commitSha,
        analysisId: meta.analysisId,
      })),
      ...blast.directConsumers.slice(0, 5).map((c) => ({
        type: 'consumer_edge',
        path: c.path,
        symbolOrRelationship: c.relationship,
        reference: `${c.path}:${c.line}`,
        commitSha: meta.commitSha,
        analysisId: meta.analysisId,
      })),
    ];

    const result = finalizeEnvelope({
      tool,
      project: projectRef,
      analysis: meta,
      data,
      evidence,
      pagination: {
        total: Math.max(directOutboundEdges.length, blast.directConsumers.length),
        limit,
        offset: 0,
        hasMore:
          directOutboundEdges.length > limit ||
          blast.directConsumers.length > limit ||
          (includeTransitive && blast.transitiveConsumers.length > limit),
      },
      cached: false,
      startMs,
      principal,
    });
    setCachedMcpResult(cacheKey, result);
    return result;
  } catch (err: any) {
    const safe = getSafeErrorResponse(err, 'Failed to get file dependencies via MCP.');
    return buildErrorEnvelope({
      tool,
      status: safe.statusCode === 401 ? 'UNAUTHORIZED' : safe.statusCode === 403 ? 'FORBIDDEN' : safe.statusCode === 404 ? 'NOT_FOUND' : 'ERROR',
      code: safe.category,
      message: safe.message,
      startMs,
      principal,
    });
  }
}

// =========================================================================
// TOOL 5: get_architecture
// =========================================================================
export async function mcpGetArchitecture(
  principal: McpPrincipal,
  input: GetArchitectureInput = {}
): Promise<McpToolEnvelope<GetArchitectureData | null>> {
  const startMs = performance.now();
  const tool = 'get_architecture';

  try {
    const depthMode = input.depthMode || 'architecture';
    const activeLevel = input.activeLevel?.trim() || 'root';
    if (activeLevel !== 'root') {
      const check = validateProjectPath(activeLevel);
      if (!check.ok) {
        return buildErrorEnvelope({
          tool,
          status: 'INVALID_INPUT',
          code: 'INVALID_LEVEL',
          message: check.error,
          startMs,
          principal,
        });
      }
    }

    const limit = normalizeLimit(input.limit, 50);
    const offset = normalizeOffset(input.offset);
    const hideIsolated = Boolean(input.hideIsolated);

    const project = await resolveAuthorizedProjectForMcp(principal, input.projectId);
    const projectRef = buildProjectSummaryRef(project);
    const profile = buildPrincipalProfile(principal);
    const context = await getProjectWorkstationContext(project.id, {
      profile,
      checkFreshnessLive: false,
    });

    const { hasCompletedAnalysis, isAnalyzingWithoutCompleted, meta } = buildAnalysisMetadata(
      project,
      context
    );
    if (!hasCompletedAnalysis) {
      return buildErrorEnvelope({
        tool,
        status: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        code: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        message: meta.freshnessMessage,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    const cacheKey = buildMcpCacheKey({
      userId: principal.userId,
      projectId: project.id,
      analysisId: meta.analysisId,
      commitSha: meta.commitSha,
      tool,
      args: { depthMode, activeLevel, hideIsolated, limit, offset },
    });
    const cached = getCachedMcpResult<McpToolEnvelope<GetArchitectureData>>(cacheKey);
    if (cached) {
      return { ...cached, meta: { ...cached.meta, tool, cached: true } };
    }

    // Use the exact same buildArchitectureGraphModel as the web UI
    const graphModel = buildArchitectureGraphModel({
      nodes: context.nodes,
      edges: context.edges,
      dependencyEdges: context.dependencyEdges || [],
      cycles: context.cycles || [],
      fileTree: context.fileTree,
      activeLevel,
      hideIsolated,
      depthMode,
      projectName: project.name,
      framework: context.summary.framework,
      externalDependencies: context.dependencies,
      packageUsageMap: context.packageUsageMap,
    });

    const pagedNodes = graphModel.nodes.slice(offset, offset + limit);
    const includedNodeIds = new Set(pagedNodes.map((n) => n.id));
    const scopedEdges = graphModel.edges.filter(
      (e) => includedNodeIds.has(e.source) && includedNodeIds.has(e.target)
    );
    const edgeLimit = Math.min(MAX_LIMIT * 2, limit * 2);
    const pagedEdges = scopedEdges.slice(0, edgeLimit);

    const data: GetArchitectureData = {
      levelTitle: graphModel.levelTitle,
      depthMode: graphModel.depthMode,
      isDrillDown: graphModel.isDrillDown,
      levelBreadcrumb: graphModel.levelBreadcrumb,
      summary: {
        totalSubsystems: graphModel.totalSubsystems,
        totalConnections: graphModel.totalConnections,
        cyclesDetectedCount: graphModel.cyclesDetectedCount,
        entrypoints: graphModel.nodes.filter((n) => n.isEntryPoint && n.type !== 'Root').map((n) => n.path),
        externalDependencies: graphModel.nodes.filter((n) => n.isExternal).map((n) => n.name),
      },
      nodes: pagedNodes.map((n) => ({
        id: n.id,
        name: n.name,
        path: n.path,
        type: n.type,
        category: n.category,
        filesCount: n.filesCount,
        loc: n.loc,
        fanIn: n.fanIn,
        fanOut: n.fanOut,
        isEntryPoint: n.isEntryPoint,
        isCycle: n.isCycle,
        isIsolated: n.isIsolated,
        isExternal: Boolean(n.isExternal),
        dependencies: n.dependencies,
        dependents: n.dependents,
        sampleFiles: (n.relatedFiles || []).slice(0, 6),
      })),
      edges: pagedEdges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        relationship: e.relationship,
        connectionCount: e.connectionCount || 1,
        isCycle: Boolean(e.isCycle),
        isExternal: Boolean(e.isExternal),
        symbols: e.symbols || [],
      })),
    };

    const evidence: McpEvidenceRef[] = pagedEdges.slice(0, 8).map((e) => ({
      type: 'architecture_edge',
      path: `${e.source} -> ${e.target}`,
      symbolOrRelationship: e.relationship,
      reference: e.evidence,
      commitSha: meta.commitSha,
      analysisId: meta.analysisId,
    }));

    const result = finalizeEnvelope({
      tool,
      project: projectRef,
      analysis: meta,
      data,
      evidence,
      pagination: {
        total: graphModel.nodes.length,
        limit,
        offset,
        hasMore: offset + pagedNodes.length < graphModel.nodes.length,
        truncated: scopedEdges.length > edgeLimit,
      },
      cached: false,
      startMs,
      principal,
    });
    setCachedMcpResult(cacheKey, result);
    return result;
  } catch (err: any) {
    const safe = getSafeErrorResponse(err, 'Failed to get project architecture via MCP.');
    return buildErrorEnvelope({
      tool,
      status: safe.statusCode === 401 ? 'UNAUTHORIZED' : safe.statusCode === 403 ? 'FORBIDDEN' : safe.statusCode === 404 ? 'NOT_FOUND' : 'ERROR',
      code: safe.category,
      message: safe.message,
      startMs,
      principal,
    });
  }
}

// =========================================================================
// TOOL 6: get_change_impact
// =========================================================================
export async function mcpGetChangeImpact(
  principal: McpPrincipal,
  input: GetChangeImpactInput
): Promise<McpToolEnvelope<GetChangeImpactData | null>> {
  const startMs = performance.now();
  const tool = 'get_change_impact';

  try {
    const pathCheck = validateProjectPath(input.target);
    if (!pathCheck.ok) {
      return buildErrorEnvelope({
        tool,
        status: 'INVALID_INPUT',
        code: 'INVALID_TARGET',
        message: pathCheck.error,
        startMs,
        principal,
      });
    }
    const target = pathCheck.normalizedPath;

    const rawOp = input.operation || 'modify';
    let operation: 'modify' | 'remove' | 'rename' = 'modify';
    let mappedEngineChangeType: 'interface' | 'delete' | 'refactor' = 'interface';

    if (rawOp === 'remove' || rawOp === 'delete') {
      operation = 'remove';
      mappedEngineChangeType = 'delete';
    } else if (rawOp === 'rename' || rawOp === 'refactor') {
      operation = 'rename';
      mappedEngineChangeType = 'refactor';
    }

    const project = await resolveAuthorizedProjectForMcp(principal, input.projectId);
    const projectRef = buildProjectSummaryRef(project);
    const profile = buildPrincipalProfile(principal);
    const context = await getProjectWorkstationContext(project.id, {
      profile,
      checkFreshnessLive: false,
    });

    const { hasCompletedAnalysis, isAnalyzingWithoutCompleted, meta } = buildAnalysisMetadata(
      project,
      context
    );
    if (!hasCompletedAnalysis) {
      return buildErrorEnvelope({
        tool,
        status: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        code: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        message: meta.freshnessMessage,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    const cacheKey = buildMcpCacheKey({
      userId: principal.userId,
      projectId: project.id,
      analysisId: meta.analysisId,
      commitSha: meta.commitSha,
      tool,
      args: { target, operation },
    });
    const cached = getCachedMcpResult<McpToolEnvelope<GetChangeImpactData>>(cacheKey);
    if (cached) {
      return { ...cached, meta: { ...cached.meta, tool, cached: true } };
    }

    const allFiles = flattenTreeFiles(context.fileTree);
    const depEdges: DependencyEdge[] = (context.dependencyEdges || []) as DependencyEdge[];
    const matchesTargetInSnapshot =
      allFiles.some((f) => f === target || f.startsWith(`${target}/`)) ||
      context.modules.includes(target) ||
      depEdges.some(
        (e) =>
          e.source === target ||
          e.target === target ||
          e.source.startsWith(`${target}/`) ||
          e.target.startsWith(`${target}/`)
      );

    if (!matchesTargetInSnapshot) {
      return buildErrorEnvelope({
        tool,
        status: 'NOT_FOUND',
        code: 'TARGET_NOT_FOUND',
        message: `Target "${target}" was not found in analyzed repository files or modules.`,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    // Identical engine call & uncertainty rules as /api/projects/[id]/impact
    const engine = new DependencyGraphEngine(depEdges);
    const blast = engine.calculateBlastRadius(target, mappedEngineChangeType);

    const parsedSourceFiles = context.coverage?.files.parsed ?? 0;
    const totalSourceFiles = context.coverage?.files.source ?? allFiles.length;
    const isPartial =
      meta.freshness === 'INCOMPLETE' ||
      (totalSourceFiles > 0 && parsedSourceFiles < totalSourceFiles);

    const affectedAreasSet = new Set<string>();
    for (const c of blast.directConsumers) {
      affectedAreasSet.add(getFunctionalArea(c.path, { isFilePath: true }).areaPath);
    }
    for (const tc of blast.transitiveConsumers) {
      affectedAreasSet.add(getFunctionalArea(tc.path, { isFilePath: true }).areaPath);
    }

    const dependencyPaths = reconstructDependencyPaths(
      target,
      blast.directConsumers,
      blast.transitiveConsumers,
      25
    );

    const uncertaintyNote = isPartial
      ? `Partial analysis warning: only ${parsedSourceFiles}/${totalSourceFiles} source files were parsed. Callers in unparsed files or dynamic runtime imports remain unknown.`
      : 'Static AST dependency graph cannot observe dynamic runtime imports, reflection, or external webhook callers.';

    const data: GetChangeImpactData = {
      target,
      operation,
      mappedEngineChangeType,
      blastRating: blast.blastRating,
      isIsolated: blast.totalAffectedCount === 0,
      isCoreSubsystem: blast.isCoreSubsystem,
      confidenceScore: blast.confidenceScore,
      directConsumersCount: blast.directConsumersCount,
      transitiveConsumersCount: blast.transitiveConsumersCount,
      totalAffectedCount: blast.totalAffectedCount,
      maxDepth: blast.maxDepth,
      directConsumers: blast.directConsumers.slice(0, 50),
      transitiveConsumers: blast.transitiveConsumers.slice(0, 50),
      dependencyPaths,
      affectedAreas: Array.from(affectedAreasSet),
      cycles: blast.cycles,
      uncertaintyNote,
    };

    const evidence: McpEvidenceRef[] = [
      ...blast.directConsumers.slice(0, 8).map((c) => ({
        type: 'impact_direct_consumer',
        path: c.path,
        symbolOrRelationship: c.relationship,
        reference: `${c.path}:${c.line}`,
        commitSha: meta.commitSha,
        analysisId: meta.analysisId,
      })),
    ];

    const result = finalizeEnvelope({
      tool,
      status: isPartial ? 'INCOMPLETE' : 'OK',
      project: projectRef,
      analysis: meta,
      data,
      evidence,
      pagination: {
        total: blast.totalAffectedCount,
        limit: 50,
        offset: 0,
        hasMore: blast.directConsumers.length > 50 || blast.transitiveConsumers.length > 50,
      },
      cached: false,
      startMs,
      principal,
    });
    setCachedMcpResult(cacheKey, result);
    return result;
  } catch (err: any) {
    const safe = getSafeErrorResponse(err, 'Failed to calculate change impact via MCP.');
    return buildErrorEnvelope({
      tool,
      status: safe.statusCode === 401 ? 'UNAUTHORIZED' : safe.statusCode === 403 ? 'FORBIDDEN' : safe.statusCode === 404 ? 'NOT_FOUND' : 'ERROR',
      code: safe.category,
      message: safe.message,
      startMs,
      principal,
    });
  }
}

// =========================================================================
// TOOL 7: get_project_history
// =========================================================================
export async function mcpGetProjectHistory(
  principal: McpPrincipal,
  input: GetProjectHistoryInput = {}
): Promise<McpToolEnvelope<GetProjectHistoryData | null>> {
  const startMs = performance.now();
  const tool = 'get_project_history';

  try {
    const limit = normalizeLimit(input.limit, 20);
    const offset = normalizeOffset(input.offset);
    const eventType = input.eventType || 'all';
    const q = input.query?.trim() || '';

    const project = await resolveAuthorizedProjectForMcp(principal, input.projectId);
    const projectRef = buildProjectSummaryRef(project);
    const profile = buildPrincipalProfile(principal);
    const context = await getProjectWorkstationContext(project.id, {
      profile,
      checkFreshnessLive: false,
    });

    const { hasCompletedAnalysis, isAnalyzingWithoutCompleted, meta } = buildAnalysisMetadata(
      project,
      context
    );
    if (!hasCompletedAnalysis && context.timeline.length === 0) {
      return buildErrorEnvelope({
        tool,
        status: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        code: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        message: meta.freshnessMessage,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    const cacheKey = buildMcpCacheKey({
      userId: principal.userId,
      projectId: project.id,
      analysisId: meta.analysisId,
      commitSha: meta.commitSha,
      tool,
      args: { limit, offset, eventType, q: q.toLowerCase() },
    });
    const cached = getCachedMcpResult<McpToolEnvelope<GetProjectHistoryData>>(cacheKey);
    if (cached) {
      return { ...cached, meta: { ...cached.meta, tool, cached: true } };
    }

    const where: any = {
      projectId: project.id,
      branch: meta.branch,
    };
    if (eventType && eventType !== 'all') where.eventType = eventType;
    if (q) {
      where.OR = [
        { message: { contains: q, mode: 'insensitive' } },
        { authorName: { contains: q, mode: 'insensitive' } },
        { commitSha: { startsWith: q, mode: 'insensitive' } },
      ];
    }

    const [dbCount, dbRows] = await Promise.all([
      prisma.projectCommit.count({ where }).catch(() => 0),
      prisma.projectCommit
        .findMany({
          where,
          orderBy: { committedAt: 'desc' },
          skip: offset,
          take: limit,
        })
        .catch(() => []),
    ]);

    let commits: GetProjectHistoryData['commits'] = [];
    let total = dbCount;

    if (dbRows.length > 0 || dbCount > 0) {
      commits = dbRows.map((c) => ({
        commitSha: c.commitSha,
        shortSha: c.shortSha,
        date: c.committedAt.toISOString().split('T')[0],
        eventType: c.eventType,
        authorName: c.authorName,
        title: wrapUntrustedRepoText(c.message.split('\n')[0], 240)!,
        body: wrapUntrustedRepoText(c.body, 400),
        observedSummary: `Commit ${c.shortSha} on ${c.committedAt.toISOString().split('T')[0]} (${c.eventType})`,
      }));
    } else {
      // Fallback to context.timeline (when ProjectCommit table wasn't populated separately)
      const filtered = context.timeline.filter((ev) => {
        if (eventType !== 'all' && ev.type !== eventType) return false;
        if (q) {
          const hay = `${ev.title} ${ev.explanation} ${ev.commitHash} ${ev.author?.name || ''}`.toLowerCase();
          return hay.includes(q.toLowerCase());
        }
        return true;
      });
      total = filtered.length;
      commits = filtered.slice(offset, offset + limit).map((ev) => ({
        commitSha: ev.commitHash,
        shortSha: ev.commitShort,
        date: ev.date,
        eventType: ev.type,
        authorName: ev.author?.name || 'Developer',
        title: wrapUntrustedRepoText(ev.title, 240)!,
        body: wrapUntrustedRepoText(ev.architecturalImpact, 400),
        observedSummary: `Commit ${ev.commitShort} on ${ev.date} (${ev.type})`,
      }));
    }

    const data: GetProjectHistoryData = {
      branch: meta.branch,
      totalCommitsIndexed: total,
      commits,
      epistemicBoundary: {
        observedEvidence:
          'Commits reflect real Git commit timestamps, authors, subjects, and bodies stored from repository history.',
        interpretationConstraint:
          'Commit subjects describe observed changes only. Do not infer undocumented architectural rationale unless explicitly written in commit bodies or README.',
      },
    };

    const evidence: McpEvidenceRef[] = commits.slice(0, 8).map((c) => ({
      type: 'commit',
      path: c.shortSha,
      reference: c.commitSha,
      snippet: c.title?.text || undefined,
      untrustedContent: true,
      commitSha: meta.commitSha,
      analysisId: meta.analysisId,
    }));

    const result = finalizeEnvelope({
      tool,
      project: projectRef,
      analysis: meta,
      data,
      evidence,
      pagination: {
        total,
        limit,
        offset,
        hasMore: offset + commits.length < total,
      },
      cached: false,
      startMs,
      principal,
    });
    setCachedMcpResult(cacheKey, result);
    return result;
  } catch (err: any) {
    const safe = getSafeErrorResponse(err, 'Failed to get project history via MCP.');
    return buildErrorEnvelope({
      tool,
      status: safe.statusCode === 401 ? 'UNAUTHORIZED' : safe.statusCode === 403 ? 'FORBIDDEN' : safe.statusCode === 404 ? 'NOT_FOUND' : 'ERROR',
      code: safe.category,
      message: safe.message,
      startMs,
      principal,
    });
  }
}

// =========================================================================
// TOOL 8: get_evidence
// =========================================================================
export async function mcpGetEvidence(
  principal: McpPrincipal,
  input: GetEvidenceInput = {}
): Promise<McpToolEnvelope<GetEvidenceData | null>> {
  const startMs = performance.now();
  const tool = 'get_evidence';

  try {
    const typeFilter = input.type || 'all';
    const targetFilter = input.target?.trim() || '';
    if (targetFilter) {
      const check = validateProjectPath(targetFilter);
      if (!check.ok) {
        return buildErrorEnvelope({
          tool,
          status: 'INVALID_INPUT',
          code: 'INVALID_TARGET',
          message: check.error,
          startMs,
          principal,
        });
      }
    }

    const limit = normalizeLimit(input.limit, 25);
    const offset = normalizeOffset(input.offset);

    const project = await resolveAuthorizedProjectForMcp(principal, input.projectId);
    const projectRef = buildProjectSummaryRef(project);
    const profile = buildPrincipalProfile(principal);
    const context = await getProjectWorkstationContext(project.id, {
      profile,
      checkFreshnessLive: false,
    });

    const { hasCompletedAnalysis, isAnalyzingWithoutCompleted, meta } = buildAnalysisMetadata(
      project,
      context
    );
    if (!hasCompletedAnalysis) {
      return buildErrorEnvelope({
        tool,
        status: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        code: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        message: meta.freshnessMessage,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    const cacheKey = buildMcpCacheKey({
      userId: principal.userId,
      projectId: project.id,
      analysisId: meta.analysisId,
      commitSha: meta.commitSha,
      tool,
      args: { typeFilter, targetFilter: targetFilter.toLowerCase(), limit, offset },
    });
    const cached = getCachedMcpResult<McpToolEnvelope<GetEvidenceData>>(cacheKey);
    if (cached) {
      return { ...cached, meta: { ...cached.meta, tool, cached: true } };
    }

    const rawEvidences = await prisma.evidence.findMany({
      where: {
        projectId: project.id,
        ...(typeFilter !== 'all' ? { type: typeFilter } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    const qLower = targetFilter.toLowerCase();
    const mapped = rawEvidences
      .map((ev) => {
        const m = (ev.metadata as any) || {};
        const sampleRefs: string[] = [];

        if (ev.type === 'files' && Array.isArray(m.tree)) {
          sampleRefs.push(
            ...m.tree
              .map((t: any) => t.path)
              .filter((p: string) => !qLower || p.toLowerCase().includes(qLower))
              .slice(0, 8)
          );
        } else if (ev.type === 'architecture' && Array.isArray(m.dependencyEdges)) {
          sampleRefs.push(
            ...m.dependencyEdges
              .filter(
                (e: any) =>
                  !qLower ||
                  String(e.source || '').toLowerCase().includes(qLower) ||
                  String(e.target || '').toLowerCase().includes(qLower)
              )
              .slice(0, 8)
              .map((e: any) => `${e.source}:${e.line || 1} -> ${e.target}`)
          );
        } else if (ev.type === 'dependencies' && Array.isArray(m.allDependencies)) {
          sampleRefs.push(
            ...m.allDependencies
              .filter((d: string) => !qLower || d.toLowerCase().includes(qLower))
              .slice(0, 10)
          );
        } else if (ev.type === 'commits' && Array.isArray(m.recentCommits)) {
          sampleRefs.push(
            ...m.recentCommits
              .slice(0, 6)
              .map((c: any) => `${(c.sha || '').slice(0, 7)}: ${(c.message || '').split('\n')[0]}`)
          );
        }

        const item = context.evidenceItems.find((ci) => ci.id === ev.id);
        const rawSummary =
          item?.snippetOrContext ||
          (typeof m.preview === 'string' ? m.preview : null) ||
          `${ev.title} (${ev.type})`;

        const matchesTarget =
          !qLower ||
          (ev.path || '').toLowerCase().includes(qLower) ||
          ev.title.toLowerCase().includes(qLower) ||
          rawSummary.toLowerCase().includes(qLower) ||
          sampleRefs.length > 0;

        if (!matchesTarget) return null;

        return {
          id: ev.id,
          type: ev.type,
          title: ev.title,
          pathOrIdentifier: ev.path || item?.pathOrIdentifier || '/',
          commitSha: meta.commitSha,
          analysisId: meta.analysisId,
          summary: wrapUntrustedRepoText(rawSummary, 600)!,
          sampleReferences: sampleRefs,
          createdAt: ev.createdAt.toISOString(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const paged = mapped.slice(offset, offset + limit);
    const evidenceRefs: McpEvidenceRef[] = paged.map((rec) => ({
      id: rec.id,
      type: rec.type,
      path: rec.pathOrIdentifier,
      reference: rec.sampleReferences[0] || rec.id,
      snippet: rec.summary.text || undefined,
      untrustedContent: true,
      commitSha: meta.commitSha,
      analysisId: meta.analysisId,
    }));

    const result = finalizeEnvelope<GetEvidenceData>({
      tool,
      project: projectRef,
      analysis: meta,
      data: { records: paged },
      evidence: evidenceRefs,
      pagination: {
        total: mapped.length,
        limit,
        offset,
        hasMore: offset + paged.length < mapped.length,
      },
      cached: false,
      startMs,
      principal,
    });
    setCachedMcpResult(cacheKey, result);
    return result;
  } catch (err: any) {
    const safe = getSafeErrorResponse(err, 'Failed to get project evidence via MCP.');
    return buildErrorEnvelope({
      tool,
      status: safe.statusCode === 401 ? 'UNAUTHORIZED' : safe.statusCode === 403 ? 'FORBIDDEN' : safe.statusCode === 404 ? 'NOT_FOUND' : 'ERROR',
      code: safe.category,
      message: safe.message,
      startMs,
      principal,
    });
  }
}

// =========================================================================
// TOOL 9: ask_project
// =========================================================================
export async function mcpAskProject(
  principal: McpPrincipal,
  input: AskProjectInput
): Promise<McpToolEnvelope<AskProjectData | null>> {
  const startMs = performance.now();
  const tool = 'ask_project';

  try {
    const rawQuery = typeof input.query === 'string' ? input.query.trim() : '';
    if (!rawQuery || rawQuery.length > 1000) {
      return buildErrorEnvelope({
        tool,
        status: 'INVALID_INPUT',
        code: 'INVALID_QUERY',
        message: 'Question query must be between 1 and 1000 characters.',
        startMs,
        principal,
      });
    }

    const project = await resolveAuthorizedProjectForMcp(principal, input.projectId);
    const projectRef = buildProjectSummaryRef(project);
    const profile = buildPrincipalProfile(principal);
    const context = await getProjectWorkstationContext(project.id, {
      profile,
      checkFreshnessLive: false,
    });

    const { hasCompletedAnalysis, isAnalyzingWithoutCompleted, meta } = buildAnalysisMetadata(
      project,
      context
    );
    if (!hasCompletedAnalysis) {
      return buildErrorEnvelope({
        tool,
        status: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        code: isAnalyzingWithoutCompleted ? 'ANALYZING' : 'NO_COMPLETED_ANALYSIS',
        message: meta.freshnessMessage,
        project: projectRef,
        analysis: meta,
        startMs,
        principal,
      });
    }

    // Reuse the EXACT existing Ask MarrowNode engine
    const askResult = await askProjectQuestion({
      projectId: project.id,
      query: rawQuery,
      profile,
      checkFreshnessLive: false,
    });

    let epistemicStatus: AskProjectData['epistemicStatus'] = 'MIXED';
    const factLower = (askResult.fact || '').toLowerCase();
    const unknownLower = (askResult.unknown || '').toLowerCase();
    if (
      askResult.confidence === 'Low' ||
      factLower.includes("couldn't verify") ||
      unknownLower.includes("couldn't verify why") ||
      (askResult.unknown && !askResult.fact && !askResult.inference)
    ) {
      epistemicStatus = 'UNKNOWN';
    } else if (askResult.fact && !askResult.inference && !askResult.unknown) {
      epistemicStatus = 'FACT';
    } else if (askResult.inference && !askResult.fact) {
      epistemicStatus = 'INFERENCE';
    } else {
      epistemicStatus = 'MIXED';
    }

    const data: AskProjectData = {
      query: rawQuery,
      epistemicStatus,
      confidence: askResult.confidence,
      intent: askResult.intent || 'GENERAL_PROJECT',
      fact: askResult.fact,
      inference: askResult.inference,
      unknown: askResult.unknown,
      formattedAnswer: askResult.answer,
      citations: askResult.citations,
      modelUsed: askResult.modelUsed,
    };

    const evidence: McpEvidenceRef[] = askResult.citations.map((c) => ({
      type: c.type,
      path: c.path,
      reference: c.label,
      commitSha: meta.commitSha,
      analysisId: meta.analysisId,
    }));

    return finalizeEnvelope({
      tool,
      project: projectRef,
      analysis: meta,
      data,
      evidence,
      cached: askResult.cached,
      startMs,
      principal,
    });
  } catch (err: any) {
    const safe = getSafeErrorResponse(err, 'Failed to answer project question via MCP.');
    return buildErrorEnvelope({
      tool,
      status: safe.statusCode === 401 ? 'UNAUTHORIZED' : safe.statusCode === 403 ? 'FORBIDDEN' : safe.statusCode === 404 ? 'NOT_FOUND' : 'ERROR',
      code: safe.category,
      message: safe.message,
      startMs,
      principal,
    });
  }
}
