import { prisma } from '@/lib/prisma';

const globalForInit = globalThis as unknown as {
  __marrownode_schema_initialized?: boolean;
};

let isInitialized = false;
let initPromise: Promise<boolean> | null = null;

/**
 * Splits a multi-statement PostgreSQL DDL script into single top-level statements
 * while preserving semicolons inside $$...$$ dollar-quoted blocks, single quotes, and comments.
 * Required because Prisma $executeRawUnsafe uses extended query prepared statements (1 statement per call).
 */
function splitPostgreSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingleQuote = false;
  let inDollarBlock = false;
  let inLineComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      current += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }

    if (!inSingleQuote && !inDollarBlock && ch === '-' && next === '-') {
      inLineComment = true;
      current += ch;
      continue;
    }

    if (!inSingleQuote && ch === '$' && next === '$') {
      inDollarBlock = !inDollarBlock;
      current += '$$';
      i++;
      continue;
    }

    if (!inDollarBlock && ch === "'") {
      current += ch;
      if (inSingleQuote && next === "'") {
        current += next;
        i++;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (!inSingleQuote && !inDollarBlock && ch === ';') {
      const trimmed = current.trim();
      if (trimmed) {
        statements.push(trimmed);
      }
      current = '';
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) {
    statements.push(tail);
  }
  return statements;
}

/**
 * Ensures the 'marrownode' PostgreSQL schema and all required tables exist.
 * Idempotent, safe, and runs on cold start so that ANY Neon database connected
 * to MarrowNode (in production or local) automatically has the required schema.
 * Reuses in-memory flag to never bottleneck warm page-load requests.
 */
export async function ensureMarrowNodeSchema(): Promise<boolean> {
  if (globalForInit.__marrownode_schema_initialized || isInitialized) {
    return true;
  }

  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    try {
      // 1. Fast check: verify marrownode schema, modernized columns, and scalable batch/commit tables exist
      const schemaCheck: any[] = await prisma.$queryRawUnsafe(`
        SELECT c.column_name FROM information_schema.columns c
        INNER JOIN information_schema.tables t1
          ON t1.table_schema = c.table_schema AND t1.table_name = 'pull_request_checks'
        INNER JOIN information_schema.tables t2
          ON t2.table_schema = c.table_schema AND t2.table_name = 'analysis_batches'
        INNER JOIN information_schema.tables t3
          ON t3.table_schema = c.table_schema AND t3.table_name = 'project_commits'
        INNER JOIN information_schema.tables t4
          ON t4.table_schema = c.table_schema AND t4.table_name = 'mcp_tokens'
        INNER JOIN information_schema.tables t5
          ON t5.table_schema = c.table_schema AND t5.table_name = 'payment_orders'
        INNER JOIN information_schema.tables t6
          ON t6.table_schema = c.table_schema AND t6.table_name = 'payment_webhook_events'
        INNER JOIN information_schema.tables t7
          ON t7.table_schema = c.table_schema AND t7.table_name = 'repo_swap_events'
        INNER JOIN information_schema.tables t8
          ON t8.table_schema = c.table_schema AND t8.table_name = 'entitlement_audit_logs'
        INNER JOIN information_schema.columns c2
          ON c2.table_schema = c.table_schema AND c2.table_name = 'users' AND c2.column_name = 'currentPeriodStart'
        INNER JOIN information_schema.columns c3
          ON c3.table_schema = c.table_schema AND c3.table_name = 'repositories' AND c3.column_name = 'accessSource'
        INNER JOIN information_schema.columns c4
          ON c4.table_schema = c.table_schema AND c4.table_name = 'payment_orders' AND c4.column_name = 'subscriptionId'
        WHERE c.table_schema = 'marrownode' 
          AND c.table_name = 'analyses' 
          AND c.column_name = 'totalBatches'
        LIMIT 1;
      `);

      if (schemaCheck.length > 0) {
        globalForInit.__marrownode_schema_initialized = true;
        isInitialized = true;
        return true;
      }

      console.log('[MarrowNode DB Init] marrownode schema, tables, or modernized columns missing. Provisioning now...');

      // 2. Execute idempotent schema DDL one statement at a time (PostgreSQL prepared statements disallow multi-command strings)
      const ddlSql = `
        -- Create Schema
        CREATE SCHEMA IF NOT EXISTS "marrownode";

        -- Create Enum
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON t.typnamespace = n.oid WHERE t.typname = 'AnalysisStatus' AND n.nspname = 'marrownode') THEN
            CREATE TYPE "marrownode"."AnalysisStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED');
          END IF;
        END $$;

        -- Create Users Table
        CREATE TABLE IF NOT EXISTS "marrownode"."users" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "supabaseUserId" TEXT NOT NULL,
          "email" TEXT NOT NULL,
          "displayName" TEXT,
          "avatarUrl" TEXT,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        -- Create GitHub Connections Table
        CREATE TABLE IF NOT EXISTS "marrownode"."github_connections" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "userId" TEXT NOT NULL,
          "githubAccountId" TEXT NOT NULL,
          "githubUsername" TEXT NOT NULL,
          "avatarUrl" TEXT,
          "accessToken" TEXT,
          "connectionStatus" TEXT NOT NULL DEFAULT 'connected',
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "github_connections_userId_fkey" FOREIGN KEY ("userId") REFERENCES "marrownode"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE
        );

        -- Create Projects Table
        CREATE TABLE IF NOT EXISTS "marrownode"."projects" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "ownerId" TEXT NOT NULL,
          "name" TEXT NOT NULL,
          "description" TEXT,
          "githubRepositoryId" TEXT,
          "githubRepositoryName" TEXT,
          "githubOwner" TEXT,
          "defaultBranch" TEXT NOT NULL DEFAULT 'main',
          "visibility" TEXT NOT NULL DEFAULT 'private',
          "primaryLanguage" TEXT,
          "framework" TEXT,
          "database" TEXT,
          "analysisStatus" "marrownode"."AnalysisStatus" NOT NULL DEFAULT 'PENDING',
          "lastAnalyzedAt" TIMESTAMP(3),
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "projects_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "marrownode"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE
        );

        -- Create Repositories Table
        CREATE TABLE IF NOT EXISTS "marrownode"."repositories" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "projectId" TEXT NOT NULL,
          "githubRepoId" TEXT,
          "owner" TEXT NOT NULL,
          "name" TEXT NOT NULL,
          "fullName" TEXT NOT NULL,
          "url" TEXT NOT NULL,
          "defaultBranch" TEXT NOT NULL DEFAULT 'main',
          "isPrivate" BOOLEAN NOT NULL DEFAULT true,
          "language" TEXT,
          "description" TEXT,
          "stars" INTEGER NOT NULL DEFAULT 0,
          "isFork" BOOLEAN NOT NULL DEFAULT false,
          "lastSyncedAt" TIMESTAMP(3),
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "repositories_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "marrownode"."projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
        );

        -- Create Analyses Table
        CREATE TABLE IF NOT EXISTS "marrownode"."analyses" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "projectId" TEXT NOT NULL,
          "status" "marrownode"."AnalysisStatus" NOT NULL DEFAULT 'PENDING',
          "startedAt" TIMESTAMP(3),
          "completedAt" TIMESTAMP(3),
          "filesAnalyzed" INTEGER NOT NULL DEFAULT 0,
          "commitsAnalyzed" INTEGER NOT NULL DEFAULT 0,
          "dependenciesDetected" INTEGER NOT NULL DEFAULT 0,
          "architectureNodes" INTEGER NOT NULL DEFAULT 0,
          "evidenceCount" INTEGER NOT NULL DEFAULT 0,
          "errorMessage" TEXT,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "analyses_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "marrownode"."projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
        );

        -- Create Evidences Table
        CREATE TABLE IF NOT EXISTS "marrownode"."evidences" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "projectId" TEXT NOT NULL,
          "type" TEXT NOT NULL,
          "title" TEXT NOT NULL,
          "path" TEXT,
          "externalUrl" TEXT,
          "reference" TEXT,
          "metadata" JSONB,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "evidences_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "marrownode"."projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
        );

        -- Unique constraints & indexes
        CREATE UNIQUE INDEX IF NOT EXISTS "users_supabaseUserId_key" ON "marrownode"."users"("supabaseUserId");
        CREATE UNIQUE INDEX IF NOT EXISTS "users_email_key" ON "marrownode"."users"("email");
        CREATE UNIQUE INDEX IF NOT EXISTS "github_connections_userId_key" ON "marrownode"."github_connections"("userId");
        CREATE INDEX IF NOT EXISTS "projects_ownerId_idx" ON "marrownode"."projects"("ownerId");
        CREATE UNIQUE INDEX IF NOT EXISTS "repositories_projectId_key" ON "marrownode"."repositories"("projectId");
        CREATE INDEX IF NOT EXISTS "analyses_projectId_idx" ON "marrownode"."analyses"("projectId");
        CREATE INDEX IF NOT EXISTS "evidences_projectId_idx" ON "marrownode"."evidences"("projectId");

        -- Safe idempotency updates for new fields on existing databases
        ALTER TABLE "marrownode"."projects" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;
        ALTER TABLE "marrownode"."repositories" ADD COLUMN IF NOT EXISTS "currentCommitSha" TEXT;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "commitSha" TEXT;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "branch" TEXT;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "coverage" DOUBLE PRECISION;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "analyzerVersion" TEXT DEFAULT 'v1.0';
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "summaryJson" JSONB;

        ALTER TABLE "marrownode"."projects" ADD COLUMN IF NOT EXISTS "prChecksEnabled" BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE "marrownode"."projects" ADD COLUMN IF NOT EXISTS "prCheckAutoPublish" BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE "marrownode"."projects" ADD COLUMN IF NOT EXISTS "prWebhookSecretEnc" TEXT;
        ALTER TABLE "marrownode"."projects" ADD COLUMN IF NOT EXISTS "prWebhookSecretLast4" TEXT;

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_type t
            JOIN pg_namespace n ON n.oid = t.typnamespace
            WHERE t.typname = 'PrCheckStatus' AND n.nspname = 'marrownode'
          ) THEN
            CREATE TYPE "marrownode"."PrCheckStatus" AS ENUM ('PASS', 'REVIEW', 'INCOMPLETE');
          END IF;
        END
        $$;

        CREATE TABLE IF NOT EXISTS "marrownode"."pull_request_checks" (
          "id" TEXT NOT NULL,
          "projectId" TEXT NOT NULL,
          "repositoryId" TEXT NOT NULL,
          "analysisId" TEXT,
          "prNumber" INTEGER NOT NULL,
          "prTitle" TEXT NOT NULL,
          "prUrl" TEXT,
          "prState" TEXT NOT NULL DEFAULT 'open',
          "authorLogin" TEXT,
          "baseBranch" TEXT,
          "headBranch" TEXT,
          "baseSha" TEXT NOT NULL,
          "headSha" TEXT NOT NULL,
          "analyzedCommitSha" TEXT,
          "status" "marrownode"."PrCheckStatus" NOT NULL DEFAULT 'REVIEW',
          "impactLevel" TEXT NOT NULL DEFAULT 'ISOLATED',
          "changedFilesCount" INTEGER NOT NULL DEFAULT 0,
          "directAffectedCount" INTEGER NOT NULL DEFAULT 0,
          "transitiveAffectedCount" INTEGER NOT NULL DEFAULT 0,
          "isPartialAnalysis" BOOLEAN NOT NULL DEFAULT false,
          "isStaleBase" BOOLEAN NOT NULL DEFAULT false,
          "summaryText" TEXT NOT NULL,
          "triggerSource" TEXT NOT NULL DEFAULT 'manual',
          "githubPublishStatus" TEXT,
          "githubPublishNote" TEXT,
          "reportJson" JSONB NOT NULL,
          "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "pull_request_checks_pkey" PRIMARY KEY ("id")
        );

        CREATE UNIQUE INDEX IF NOT EXISTS "pull_request_checks_repositoryId_prNumber_headSha_key"
          ON "marrownode"."pull_request_checks"("repositoryId", "prNumber", "headSha");
        CREATE INDEX IF NOT EXISTS "pull_request_checks_projectId_createdAt_idx"
          ON "marrownode"."pull_request_checks"("projectId", "createdAt");
        CREATE INDEX IF NOT EXISTS "pull_request_checks_projectId_prNumber_idx"
          ON "marrownode"."pull_request_checks"("projectId", "prNumber");
        CREATE INDEX IF NOT EXISTS "pull_request_checks_repositoryId_prNumber_idx"
          ON "marrownode"."pull_request_checks"("repositoryId", "prNumber");

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'pull_request_checks_projectId_fkey'
          ) THEN
            ALTER TABLE "marrownode"."pull_request_checks"
              ADD CONSTRAINT "pull_request_checks_projectId_fkey"
              FOREIGN KEY ("projectId") REFERENCES "marrownode"."projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
          END IF;
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'pull_request_checks_repositoryId_fkey'
          ) THEN
            ALTER TABLE "marrownode"."pull_request_checks"
              ADD CONSTRAINT "pull_request_checks_repositoryId_fkey"
              FOREIGN KEY ("repositoryId") REFERENCES "marrownode"."repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;
          END IF;
        END
        $$;

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'pull_request_checks_analysisId_fkey'
          ) THEN
            ALTER TABLE "marrownode"."pull_request_checks"
              ADD CONSTRAINT "pull_request_checks_analysisId_fkey"
              FOREIGN KEY ("analysisId") REFERENCES "marrownode"."analyses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
          END IF;
        END
        $$;

        -- Scalable Batch Analysis & Paginated Git History Provisioning
        ALTER TYPE "marrownode"."AnalysisStatus" ADD VALUE IF NOT EXISTS 'QUEUED';
        ALTER TYPE "marrownode"."AnalysisStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_COMPLETED';
        ALTER TYPE "marrownode"."AnalysisStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "repositoryId" TEXT;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "totalFiles" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "processedFiles" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "failedFiles" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "ignoredFiles" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "totalSourceFiles" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "processedSourceFiles" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "totalBatches" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "completedBatches" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "currentBatch" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "historyStatus" TEXT NOT NULL DEFAULT 'PENDING';
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "totalCommitsIngested" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "historyNextPage" INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE "marrownode"."analyses" ADD COLUMN IF NOT EXISTS "failedFilesJson" JSONB;

        CREATE TABLE IF NOT EXISTS "marrownode"."analysis_batches" (
          "id" TEXT NOT NULL,
          "analysisId" TEXT NOT NULL,
          "projectId" TEXT NOT NULL,
          "batchNumber" INTEGER NOT NULL,
          "status" TEXT NOT NULL DEFAULT 'PENDING',
          "fileCount" INTEGER NOT NULL DEFAULT 0,
          "processedCount" INTEGER NOT NULL DEFAULT 0,
          "failedCount" INTEGER NOT NULL DEFAULT 0,
          "locTotal" INTEGER NOT NULL DEFAULT 0,
          "fileManifestJson" JSONB,
          "parsedFilesJson" JSONB,
          "failedFilesJson" JSONB,
          "startedAt" TIMESTAMP(3),
          "completedAt" TIMESTAMP(3),
          "error" TEXT,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "analysis_batches_pkey" PRIMARY KEY ("id")
        );

        CREATE UNIQUE INDEX IF NOT EXISTS "analysis_batches_analysisId_batchNumber_key"
          ON "marrownode"."analysis_batches"("analysisId", "batchNumber");
        CREATE INDEX IF NOT EXISTS "analysis_batches_analysisId_status_idx"
          ON "marrownode"."analysis_batches"("analysisId", "status");
        CREATE INDEX IF NOT EXISTS "analysis_batches_projectId_idx"
          ON "marrownode"."analysis_batches"("projectId");

        CREATE TABLE IF NOT EXISTS "marrownode"."ast_file_cache" (
          "id" TEXT NOT NULL,
          "repositoryId" TEXT NOT NULL,
          "filePath" TEXT NOT NULL,
          "blobSha" TEXT NOT NULL,
          "analyzerVersion" TEXT NOT NULL DEFAULT 'v3.0',
          "loc" INTEGER NOT NULL DEFAULT 0,
          "parsedAstJson" JSONB NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "ast_file_cache_pkey" PRIMARY KEY ("id")
        );

        CREATE UNIQUE INDEX IF NOT EXISTS "ast_file_cache_repositoryId_filePath_blobSha_analyzerVersion_key"
          ON "marrownode"."ast_file_cache"("repositoryId", "filePath", "blobSha", "analyzerVersion");
        CREATE INDEX IF NOT EXISTS "ast_file_cache_repositoryId_analyzerVersion_idx"
          ON "marrownode"."ast_file_cache"("repositoryId", "analyzerVersion");

        CREATE TABLE IF NOT EXISTS "marrownode"."project_commits" (
          "id" TEXT NOT NULL,
          "projectId" TEXT NOT NULL,
          "repositoryId" TEXT NOT NULL,
          "commitSha" TEXT NOT NULL,
          "shortSha" TEXT NOT NULL,
          "branch" TEXT NOT NULL DEFAULT 'main',
          "message" TEXT NOT NULL,
          "body" TEXT,
          "eventType" TEXT NOT NULL DEFAULT 'feature',
          "authorName" TEXT NOT NULL DEFAULT 'Developer',
          "authorEmail" TEXT,
          "committedAt" TIMESTAMP(3) NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "project_commits_pkey" PRIMARY KEY ("id")
        );

        CREATE UNIQUE INDEX IF NOT EXISTS "project_commits_repositoryId_commitSha_key"
          ON "marrownode"."project_commits"("repositoryId", "commitSha");
        CREATE INDEX IF NOT EXISTS "project_commits_projectId_committedAt_idx"
          ON "marrownode"."project_commits"("projectId", "committedAt");
        CREATE INDEX IF NOT EXISTS "project_commits_projectId_branch_committedAt_idx"
          ON "marrownode"."project_commits"("projectId", "branch", "committedAt");

        -- Performance Indexes
        CREATE INDEX IF NOT EXISTS "analyses_projectId_status_createdAt_idx"
          ON "marrownode"."analyses"("projectId", "status", "createdAt");
        CREATE INDEX IF NOT EXISTS "repositories_githubRepoId_idx"
          ON "marrownode"."repositories"("githubRepoId");
        CREATE INDEX IF NOT EXISTS "github_connections_githubUsername_idx"
          ON "marrownode"."github_connections"("githubUsername");

        CREATE TABLE IF NOT EXISTS "marrownode"."mcp_tokens" (
          "id" TEXT NOT NULL,
          "userId" TEXT NOT NULL,
          "name" TEXT NOT NULL,
          "tokenHash" TEXT NOT NULL,
          "tokenPrefix" TEXT NOT NULL,
          "projectId" TEXT,
          "expiresAt" TIMESTAMP(3) NOT NULL,
          "lastUsedAt" TIMESTAMP(3),
          "revokedAt" TIMESTAMP(3),
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "mcp_tokens_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "mcp_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "marrownode"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE
        );

        CREATE UNIQUE INDEX IF NOT EXISTS "mcp_tokens_tokenHash_key"
          ON "marrownode"."mcp_tokens"("tokenHash");
        CREATE INDEX IF NOT EXISTS "mcp_tokens_userId_idx"
          ON "marrownode"."mcp_tokens"("userId");
        CREATE INDEX IF NOT EXISTS "mcp_tokens_userId_revokedAt_idx"
          ON "marrownode"."mcp_tokens"("userId", "revokedAt");

        CREATE TABLE IF NOT EXISTS "marrownode"."payment_orders" (
          "id" TEXT NOT NULL,
          "userId" TEXT,
          "orderId" TEXT NOT NULL,
          "receipt" TEXT NOT NULL,
          "amount" INTEGER NOT NULL,
          "currency" TEXT NOT NULL DEFAULT 'INR',
          "planId" TEXT,
          "planName" TEXT,
          "status" TEXT NOT NULL DEFAULT 'created',
          "razorpayPaymentId" TEXT,
          "razorpaySignature" TEXT,
          "failureReason" TEXT,
          "paidAt" TIMESTAMP(3),
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "payment_orders_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "payment_orders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "marrownode"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE
        );

        CREATE UNIQUE INDEX IF NOT EXISTS "payment_orders_orderId_key"
          ON "marrownode"."payment_orders"("orderId");
        CREATE INDEX IF NOT EXISTS "payment_orders_userId_createdAt_idx"
          ON "marrownode"."payment_orders"("userId", "createdAt");
        CREATE INDEX IF NOT EXISTS "payment_orders_status_createdAt_idx"
          ON "marrownode"."payment_orders"("status", "createdAt");

        -- User Plan & Lifetime Repository Entitlement Columns
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "planType" TEXT NOT NULL DEFAULT 'FREE';
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "isPremium" BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "repositoryLimit" INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "premiumPurchasedAt" TIMESTAMP(3);
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "premiumOrderId" TEXT;
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "premiumPaymentId" TEXT;

        -- PaymentOrder Verification & Idempotency Columns
        ALTER TABLE "marrownode"."payment_orders" ADD COLUMN IF NOT EXISTS "paymentType" TEXT NOT NULL DEFAULT 'ONE_TIME';
        ALTER TABLE "marrownode"."payment_orders" ADD COLUMN IF NOT EXISTS "verificationStatus" TEXT NOT NULL DEFAULT 'pending';
        ALTER TABLE "marrownode"."payment_orders" ADD COLUMN IF NOT EXISTS "entitlementGranted" BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE "marrownode"."payment_orders" ADD COLUMN IF NOT EXISTS "webhookEventId" TEXT;
        ALTER TABLE "marrownode"."payment_orders" ADD COLUMN IF NOT EXISTS "verifiedAt" TIMESTAMP(3);
        CREATE UNIQUE INDEX IF NOT EXISTS "payment_orders_razorpayPaymentId_key"
          ON "marrownode"."payment_orders"("razorpayPaymentId");

        -- Webhook Delivery Deduplication Log Table
        CREATE TABLE IF NOT EXISTS "marrownode"."payment_webhook_events" (
          "id" TEXT NOT NULL,
          "eventKey" TEXT NOT NULL,
          "eventType" TEXT NOT NULL,
          "orderId" TEXT,
          "paymentId" TEXT,
          "status" TEXT NOT NULL DEFAULT 'processed',
          "payloadJson" JSONB,
          "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
        );

        CREATE UNIQUE INDEX IF NOT EXISTS "payment_webhook_events_eventKey_key"
          ON "marrownode"."payment_webhook_events"("eventKey");
        CREATE INDEX IF NOT EXISTS "payment_webhook_events_orderId_idx"
          ON "marrownode"."payment_webhook_events"("orderId");
        CREATE INDEX IF NOT EXISTS "payment_webhook_events_paymentId_idx"
          ON "marrownode"."payment_webhook_events"("paymentId");

        -- 4-Tier Plan, Subscription, Lifetime & Freeze Schema Extensions
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "planTier" TEXT NOT NULL DEFAULT 'free';
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "subscriptionStatus" TEXT NOT NULL DEFAULT 'none';
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "subscriptionStartedAt" TIMESTAMP(3);
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "currentPeriodStart" TIMESTAMP(3);
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "currentPeriodEnd" TIMESTAMP(3);
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3);
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "lifetimeSlotsTotal" INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "paymentProviderCustomerId" TEXT;
        ALTER TABLE "marrownode"."users" ADD COLUMN IF NOT EXISTS "subscriptionId" TEXT;

        ALTER TABLE "marrownode"."repositories" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'active';
        ALTER TABLE "marrownode"."repositories" ADD COLUMN IF NOT EXISTS "accessSource" TEXT NOT NULL DEFAULT 'free_slot';
        ALTER TABLE "marrownode"."repositories" ADD COLUMN IF NOT EXISTS "accessType" TEXT NOT NULL DEFAULT 'standard';
        ALTER TABLE "marrownode"."repositories" ADD COLUMN IF NOT EXISTS "isLifetimeLocked" BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE "marrownode"."repositories" ADD COLUMN IF NOT EXISTS "lockedAt" TIMESTAMP(3);
        CREATE INDEX IF NOT EXISTS "repositories_status_idx"
          ON "marrownode"."repositories"("status");

        ALTER TABLE "marrownode"."payment_orders" ADD COLUMN IF NOT EXISTS "subscriptionId" TEXT;
        CREATE INDEX IF NOT EXISTS "payment_orders_subscriptionId_idx"
          ON "marrownode"."payment_orders"("subscriptionId");

        CREATE TABLE IF NOT EXISTS "marrownode"."repo_swap_events" (
          "id" TEXT NOT NULL,
          "userId" TEXT NOT NULL,
          "projectId" TEXT,
          "repoFullName" TEXT NOT NULL,
          "action" TEXT NOT NULL DEFAULT 'disconnect',
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "repo_swap_events_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "repo_swap_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "marrownode"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE
        );
        CREATE INDEX IF NOT EXISTS "repo_swap_events_userId_createdAt_idx"
          ON "marrownode"."repo_swap_events"("userId", "createdAt");

        CREATE TABLE IF NOT EXISTS "marrownode"."entitlement_audit_logs" (
          "id" TEXT NOT NULL,
          "userId" TEXT NOT NULL,
          "eventType" TEXT NOT NULL,
          "planTier" TEXT,
          "projectId" TEXT,
          "repoFullName" TEXT,
          "metadataJson" JSONB,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "entitlement_audit_logs_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "entitlement_audit_logs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "marrownode"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE
        );
        CREATE INDEX IF NOT EXISTS "entitlement_audit_logs_userId_createdAt_idx"
          ON "marrownode"."entitlement_audit_logs"("userId", "createdAt");
        CREATE INDEX IF NOT EXISTS "entitlement_audit_logs_eventType_createdAt_idx"
          ON "marrownode"."entitlement_audit_logs"("eventType", "createdAt");

        -- Backfill existing legacy premium users cleanly to lifetime_5 if already granted
        UPDATE "marrownode"."users"
          SET "planTier" = 'lifetime_5', "lifetimeSlotsTotal" = GREATEST("lifetimeSlotsTotal", 5)
          WHERE "isPremium" = true AND "planTier" = 'free' AND "lifetimeSlotsTotal" = 0;
      `;

      for (const statement of splitPostgreSqlStatements(ddlSql)) {
        await prisma.$executeRawUnsafe(statement);
      }

      console.log('[MarrowNode DB Init] marrownode schema and tables successfully provisioned.');
      globalForInit.__marrownode_schema_initialized = true;
      isInitialized = true;
      return true;
    } catch (err: any) {
      console.error('[MarrowNode DB Init] Error provisioning marrownode schema:', err?.message || err);
      initPromise = null;
      return false;
    }
  })();

  return initPromise;
}
