export type McpToolStatus =
  | 'OK'
  | 'NOT_FOUND'
  | 'NO_COMPLETED_ANALYSIS'
  | 'ANALYZING'
  | 'INCOMPLETE'
  | 'INVALID_INPUT'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'ERROR';

export type McpFreshnessState =
  | 'CURRENT'
  | 'STALE'
  | 'INCOMPLETE'
  | 'ANALYZING'
  | 'SYNC_FAILED'
  | 'UNVERIFIED'
  | 'NO_COMPLETED_ANALYSIS';

export interface McpPrincipal {
  userId: string;
  supabaseUserId: string;
  email: string;
  displayName: string;
  authMethod: 'mcp_token' | 'supabase_session';
  tokenId?: string;
  scopedProjectId?: string | null;
}

export interface McpTrustBoundary {
  trustedMetadataSource: 'MarrowNode-Deterministic-Engine';
  readOnly: true;
  untrustedRepositoryDataNote: string;
}

export interface McpProjectSummaryRef {
  id: string;
  name: string;
  repositoryFullName: string | null;
  owner: string | null;
  repo: string | null;
  defaultBranch: string;
}

export interface McpAnalysisMetadata {
  analysisId: string | null;
  status: string;
  freshness: McpFreshnessState;
  freshnessMessage: string;
  isLatestCompleted: boolean;
  commitSha: string | null;
  liveHeadSha: string | null;
  branch: string;
  analyzedAt: string | null;
  coveragePercent: number | null;
  guidanceIfNotCurrent: string | null;
}

export interface McpEvidenceRef {
  id?: string;
  type: string;
  path?: string;
  symbolOrRelationship?: string;
  reference?: string;
  snippet?: string;
  untrustedContent?: true;
  commitSha?: string | null;
  analysisId?: string | null;
}

export interface McpPaginationMeta {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  truncated?: boolean;
}

export interface McpErrorDetail {
  code: string;
  message: string;
}

export interface McpToolEnvelope<TData = Record<string, any> | null> {
  status: McpToolStatus;
  trustBoundary: McpTrustBoundary;
  project: McpProjectSummaryRef | null;
  analysis: McpAnalysisMetadata | null;
  data: TData;
  evidence: McpEvidenceRef[];
  pagination?: McpPaginationMeta;
  errors?: McpErrorDetail[];
  meta?: {
    tool: string;
    cached: boolean;
    durationMs?: number;
  };
}

export interface UntrustedTextValue {
  text: string | null;
  untrustedContent: true;
  truncated: boolean;
}

// =========================================================================
// Tool Input & Output Data Interfaces
// =========================================================================

export interface GetProjectContextInput {
  projectId?: string;
  verifyFreshness?: boolean;
}

export interface GetProjectContextData {
  projectName: string;
  repositoryIdentity: {
    fullName: string | null;
    owner: string | null;
    name: string | null;
    url: string | null;
    visibility: string;
    isPrivate: boolean | null;
  };
  branch: string;
  analyzedCommitSha: string | null;
  analysisStatus: string;
  framework: string | null;
  languages: {
    primary: string | null;
  };
  database: string | null;
  authTechnology: string | null;
  counts: {
    totalFiles: number;
    sourceFiles: number;
    parsedSourceFiles: number;
    testFiles: number;
    configFiles: number;
    documentationFiles: number;
    dependenciesDetected: number;
    architectureAreas: number;
    dependencyEdges: number;
    commitsTracked: number;
  };
  dependencies: {
    total: number;
    items: string[];
    hasMore: boolean;
  };
  modulesSummary: Array<{
    name: string;
    path: string;
    type: string;
    filesCount: number;
  }>;
  documentation: {
    hasReadme: boolean;
    readmeExcerpt: UntrustedTextValue | null;
  };
  gitHistoryAvailable: boolean;
  cyclesDetectedCount: number;
  coverage: {
    overallPercent: number | null;
    sourceFilesCoveragePercent: number | null;
    importsResolutionPercent: number | null;
  };
}

export type SearchProjectScope =
  | 'all'
  | 'files'
  | 'modules'
  | 'symbols'
  | 'routes'
  | 'dependencies'
  | 'evidence';

export interface SearchProjectInput {
  projectId?: string;
  query: string;
  scope?: SearchProjectScope;
  limit?: number;
  offset?: number;
}

export interface SearchProjectMatch {
  kind: 'file' | 'module' | 'symbol' | 'route' | 'dependency' | 'evidence';
  path: string;
  title: string;
  area: string | null;
  matchReason: string;
  untrustedExcerpt?: UntrustedTextValue;
  evidenceRef: string | null;
}

export interface SearchProjectData {
  query: string;
  scope: SearchProjectScope;
  matches: SearchProjectMatch[];
}

export interface GetFileContextInput {
  projectId?: string;
  filePath: string;
}

export interface GetFileContextData {
  filePath: string;
  existsInSnapshot: boolean;
  classification: string | null;
  extension: string | null;
  loc: number | null;
  moduleArea: {
    id: string;
    name: string;
    path: string;
    type: string;
    isEntryPoint: boolean;
  } | null;
  declarations: Array<{
    name: string;
    kind: string;
    line: number;
    isExported: boolean;
  }>;
  imports: Array<{
    specifier: string;
    resolvedTarget: string | null;
    line: number;
    symbols: string[];
    isTypeOnly: boolean;
    kind: string;
  }>;
  reExports: Array<{
    name: string;
    line: number;
    reExportFrom?: string;
  }>;
  consumers: Array<{
    path: string;
    line: number;
    relationship: string;
    symbols?: string[];
  }>;
  internalDependencies: Array<{
    path: string;
    line: number;
    relationship: string;
    symbols?: string[];
  }>;
  externalPackages: string[];
  relatedFiles: string[];
  astIndexed: boolean;
}

export interface GetFileDependenciesInput {
  projectId?: string;
  target: string;
  includeTransitive?: boolean;
  limit?: number;
}

export interface GetFileDependenciesData {
  target: string;
  targetKind: 'file' | 'module' | 'package';
  directDependencies: Array<{
    path: string;
    line: number;
    relationship: string;
    symbols?: string[];
  }>;
  directConsumers: Array<{
    path: string;
    line: number;
    relationship: string;
    symbols?: string[];
  }>;
  transitiveConsumers: Array<{
    path: string;
    via: string;
    depth: number;
  }>;
  externalPackages: string[];
  dependencyPaths: string[][];
  cycles: string[][];
  hasCycles: boolean;
}

export interface GetArchitectureInput {
  projectId?: string;
  depthMode?: 'architecture' | 'modules' | 'files';
  activeLevel?: string;
  hideIsolated?: boolean;
  limit?: number;
  offset?: number;
}

export interface GetArchitectureData {
  levelTitle: string;
  depthMode: 'architecture' | 'modules' | 'files';
  isDrillDown: boolean;
  levelBreadcrumb: Array<{ label: string; path: string }>;
  summary: {
    totalSubsystems: number;
    totalConnections: number;
    cyclesDetectedCount: number;
    entrypoints: string[];
    externalDependencies: string[];
  };
  nodes: Array<{
    id: string;
    name: string;
    path: string;
    type: string;
    category: string;
    filesCount: number;
    loc: number;
    fanIn: number;
    fanOut: number;
    isEntryPoint: boolean;
    isCycle: boolean;
    isIsolated: boolean;
    isExternal: boolean;
    dependencies: string[];
    dependents: string[];
    sampleFiles: string[];
  }>;
  edges: Array<{
    id: string;
    source: string;
    target: string;
    relationship: string;
    connectionCount: number;
    isCycle: boolean;
    isExternal: boolean;
    symbols: string[];
  }>;
}

export interface GetChangeImpactInput {
  projectId?: string;
  target: string;
  operation?: 'modify' | 'remove' | 'rename' | 'interface' | 'refactor' | 'delete';
}

export interface GetChangeImpactData {
  target: string;
  operation: 'modify' | 'remove' | 'rename';
  mappedEngineChangeType: 'interface' | 'delete' | 'refactor';
  blastRating: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW' | 'ISOLATED' | 'UNDETERMINED';
  isIsolated: boolean;
  isCoreSubsystem: boolean;
  confidenceScore: number;
  directConsumersCount: number;
  transitiveConsumersCount: number;
  totalAffectedCount: number;
  maxDepth: number;
  directConsumers: Array<{
    path: string;
    line: number;
    relationship: string;
    edgeType: string;
    symbols?: string[];
  }>;
  transitiveConsumers: Array<{
    path: string;
    via: string;
    depth: number;
  }>;
  dependencyPaths: string[][];
  affectedAreas: string[];
  cycles: string[][];
  uncertaintyNote: string;
}

export interface GetProjectHistoryInput {
  projectId?: string;
  limit?: number;
  offset?: number;
  eventType?: 'all' | 'feature' | 'refactor' | 'database' | 'security' | 'milestone';
  query?: string;
}

export interface GetProjectHistoryData {
  branch: string;
  totalCommitsIndexed: number;
  commits: Array<{
    commitSha: string;
    shortSha: string;
    date: string;
    eventType: string;
    authorName: string;
    title: UntrustedTextValue;
    body: UntrustedTextValue | null;
    observedSummary: string;
  }>;
  epistemicBoundary: {
    observedEvidence: string;
    interpretationConstraint: string;
  };
}

export interface GetEvidenceInput {
  projectId?: string;
  type?: 'all' | 'files' | 'architecture' | 'commits' | 'dependencies' | 'documentation' | 'pull_requests';
  target?: string;
  limit?: number;
  offset?: number;
}

export interface GetEvidenceData {
  records: Array<{
    id: string;
    type: string;
    title: string;
    pathOrIdentifier: string;
    commitSha: string | null;
    analysisId: string | null;
    summary: UntrustedTextValue;
    sampleReferences: string[];
    createdAt: string;
  }>;
}

export interface AskProjectInput {
  projectId?: string;
  query: string;
}

export interface AskProjectData {
  query: string;
  epistemicStatus: 'FACT' | 'INFERENCE' | 'UNKNOWN' | 'MIXED';
  confidence: 'High' | 'Medium' | 'Low';
  intent: string;
  fact: string | null;
  inference: string | null;
  unknown: string | null;
  formattedAnswer: string;
  citations: Array<{ path: string; label: string; type: string }>;
  modelUsed: string;
}
