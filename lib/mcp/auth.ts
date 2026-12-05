import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { ensureMarrowNodeSchema } from '@/lib/db/init';
import { AuthError, getCurrentUser, getOrCreateCurrentProfile } from '@/lib/auth';
import { assertProjectUnlocked, RepositoryLimitError } from '@/lib/payments/entitlements';
import type { McpPrincipal } from './types';

const MCP_TOKEN_PREFIX = 'mn_mcp_';
const DEFAULT_MCP_TOKEN_TTL_DAYS = 30;
const MAX_MCP_TOKEN_TTL_DAYS = 90;

export function hashMcpToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export interface SanitizedMcpTokenRecord {
  id: string;
  name: string;
  tokenPrefix: string;
  projectId: string | null;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  isActive: boolean;
}

export function sanitizeMcpTokenRecord(record: {
  id: string;
  name: string;
  tokenPrefix: string;
  projectId: string | null;
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}): SanitizedMcpTokenRecord {
  const now = new Date();
  const isActive = !record.revokedAt && record.expiresAt > now;
  return {
    id: record.id,
    name: record.name,
    tokenPrefix: record.tokenPrefix,
    projectId: record.projectId,
    expiresAt: record.expiresAt.toISOString(),
    lastUsedAt: record.lastUsedAt ? record.lastUsedAt.toISOString() : null,
    revokedAt: record.revokedAt ? record.revokedAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    isActive,
  };
}

/**
 * Generates a user-scoped, short-lived, revocable MCP access token.
 * Only the SHA-256 hash is stored in Neon PostgreSQL; the plaintext token is returned ONCE.
 */
export async function createMcpToken(params: {
  userId: string;
  name: string;
  projectId?: string | null;
  ttlDays?: number;
}): Promise<{
  token: SanitizedMcpTokenRecord;
  plaintextTokenOnce: string;
}> {
  await ensureMarrowNodeSchema();
  const cleanName = params.name.trim().slice(0, 80);
  if (!cleanName) {
    throw new AuthError('Token name is required.', 400);
  }

  let scopedProjectId: string | null = null;
  if (params.projectId) {
    const owned = await prisma.project.findFirst({
      where: { id: params.projectId, ownerId: params.userId },
      select: { id: true },
    });
    if (!owned) {
      throw new AuthError('Cannot scope MCP token to an unauthorized or non-existent project.', 404);
    }
    scopedProjectId = owned.id;
  }

  const ttlDays = Math.min(
    MAX_MCP_TOKEN_TTL_DAYS,
    Math.max(1, Math.floor(params.ttlDays || DEFAULT_MCP_TOKEN_TTL_DAYS))
  );

  const rawSecret = `${MCP_TOKEN_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
  const tokenHash = hashMcpToken(rawSecret);
  const tokenPrefix = `${rawSecret.slice(0, 14)}…`;
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);

  const created = await prisma.mcpToken.create({
    data: {
      userId: params.userId,
      name: cleanName,
      tokenHash,
      tokenPrefix,
      projectId: scopedProjectId,
      expiresAt,
    },
  });

  return {
    token: sanitizeMcpTokenRecord(created),
    plaintextTokenOnce: rawSecret,
  };
}

/**
 * Lists sanitized MCP tokens belonging strictly to the authenticated user.
 */
export async function listUserMcpTokens(userId: string): Promise<SanitizedMcpTokenRecord[]> {
  await ensureMarrowNodeSchema();
  const rows = await prisma.mcpToken.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 25,
  });
  return rows.map(sanitizeMcpTokenRecord);
}

/**
 * Revokes an MCP token belonging strictly to the authenticated user.
 */
export async function revokeMcpToken(params: {
  userId: string;
  tokenId: string;
}): Promise<SanitizedMcpTokenRecord> {
  await ensureMarrowNodeSchema();
  const existing = await prisma.mcpToken.findFirst({
    where: { id: params.tokenId, userId: params.userId },
  });
  if (!existing) {
    throw new AuthError('MCP token not found or access denied.', 404);
  }
  const updated = await prisma.mcpToken.update({
    where: { id: existing.id },
    data: { revokedAt: existing.revokedAt || new Date() },
  });
  return sanitizeMcpTokenRecord(updated);
}

/**
 * Revokes all active MCP tokens for a user (useful on credential rotation or full sign-out).
 */
export async function revokeAllUserMcpTokens(userId: string): Promise<number> {
  await ensureMarrowNodeSchema();
  const res = await prisma.mcpToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return res.count;
}

/**
 * Authenticates an MCP Bearer token (`mn_mcp_...`), enforcing expiry and revocation checks.
 */
export async function authenticateMcpBearerToken(rawToken: string): Promise<McpPrincipal> {
  await ensureMarrowNodeSchema();
  const trimmed = rawToken.trim();
  if (!trimmed.startsWith(MCP_TOKEN_PREFIX) || trimmed.length < 24) {
    throw new AuthError('Invalid MCP token format.', 401);
  }

  const tokenHash = hashMcpToken(trimmed);
  const record = await prisma.mcpToken.findUnique({
    where: { tokenHash },
    include: {
      user: true,
    },
  });

  if (!record || !record.user) {
    throw new AuthError('Invalid MCP access token.', 401);
  }
  if (record.revokedAt) {
    throw new AuthError('MCP access token has been revoked. Generate a new token in MarrowNode Settings.', 401);
  }
  if (record.expiresAt <= new Date()) {
    throw new AuthError('MCP access token has expired. Generate a new token in MarrowNode Settings.', 401);
  }

  // Update lastUsedAt non-blockingly
  prisma.mcpToken
    .update({
      where: { id: record.id },
      data: { lastUsedAt: new Date() },
    })
    .catch(() => {});

  return {
    userId: record.user.id,
    supabaseUserId: record.user.supabaseUserId,
    email: record.user.email,
    displayName: record.user.displayName || record.user.email?.split('@')[0] || 'Developer',
    authMethod: 'mcp_token',
    tokenId: record.id,
    scopedProjectId: record.projectId || null,
  };
}

/**
 * Resolves authenticated MarrowNode principal from an incoming HTTP Request:
 * 1) `Authorization: Bearer mn_mcp_...` (standard MCP client auth)
 * 2) Authenticated Supabase cookie session (web session)
 */
export async function resolveMcpPrincipalFromRequest(request: Request): Promise<McpPrincipal> {
  const authHeader = request.headers.get('authorization') || request.headers.get('Authorization') || '';

  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match || !match[1]) {
      throw new AuthError('Malformed Authorization header. Expected Bearer MCP token.', 401);
    }
    return authenticateMcpBearerToken(match[1]);
  }

  const supabaseUser = await getCurrentUser();
  if (!supabaseUser) {
    throw new AuthError(
      'MCP authentication required. Provide Authorization: Bearer <MARROWNODE_MCP_TOKEN> or sign in.',
      401
    );
  }

  const profile = await getOrCreateCurrentProfile(supabaseUser);
  return {
    userId: profile.id,
    supabaseUserId: profile.supabaseUserId,
    email: profile.email,
    displayName: profile.displayName || profile.email?.split('@')[0] || 'Developer',
    authMethod: 'supabase_session',
    scopedProjectId: null,
  };
}

/**
 * Strictly authorizes access to a target (or active) project for the resolved MCP principal.
 * Enforces both optional token-level project scoping and database `ownerId === principal.userId`.
 */
export async function resolveAuthorizedProjectForMcp(
  principal: McpPrincipal,
  requestedProjectId?: string
) {
  const cleanRequested = requestedProjectId?.trim();

  if (principal.scopedProjectId && cleanRequested && cleanRequested !== principal.scopedProjectId) {
    throw new AuthError(
      'This MCP access token is scoped to a specific project and cannot query other projects.',
      403
    );
  }

  const targetProjectId = cleanRequested || principal.scopedProjectId || null;

  const projectInclude = {
    repository: true,
    analyses: {
      orderBy: { createdAt: 'desc' as const },
      take: 5,
    },
  };

  if (targetProjectId) {
    const project = await prisma.project.findFirst({
      where: {
        id: targetProjectId,
        ownerId: principal.userId,
      },
      include: projectInclude,
    });
    if (!project) {
      throw new AuthError('Project not found or access denied.', 404);
    }
    try {
      await assertProjectUnlocked(principal.userId, project.id, 'mcp');
    } catch (err: any) {
      if (err instanceof RepositoryLimitError || err?.name === 'RepositoryLimitError') {
        throw new AuthError(err.message, 403);
      }
      throw err;
    }
    return project;
  }

  // Fallback to the authenticated user's active unlocked project in PostgreSQL
  const active =
    (await prisma.project.findFirst({
      where: {
        ownerId: principal.userId,
        isActive: true,
        repository: { is: { status: { not: 'frozen' } } },
      },
      include: projectInclude,
      orderBy: { updatedAt: 'desc' },
    })) ||
    (await prisma.project.findFirst({
      where: { ownerId: principal.userId, isActive: true },
      include: projectInclude,
      orderBy: { updatedAt: 'desc' },
    })) ||
    (await prisma.project.findFirst({
      where: { ownerId: principal.userId },
      include: projectInclude,
      orderBy: { updatedAt: 'desc' },
    }));

  if (!active) {
    throw new AuthError('No analyzed projects found for this MarrowNode account.', 404);
  }

  try {
    await assertProjectUnlocked(principal.userId, active.id, 'mcp');
  } catch (err: any) {
    if (err instanceof RepositoryLimitError || err?.name === 'RepositoryLimitError') {
      throw new AuthError(err.message, 403);
    }
    throw err;
  }

  return active;
}
