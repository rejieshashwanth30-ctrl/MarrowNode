import crypto from 'node:crypto';
import { registerCacheInvalidationListener } from '@/lib/services/project-context';

interface McpCacheEntry<T = any> {
  value: T;
  expiresAt: number;
}

// Keyed strictly by `${userId}:${projectId}:${analysisId}:${commitSha}:${tool}:${paramHash}`
const mcpCache = new Map<string, McpCacheEntry>();
const MCP_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes

// Automatically invalidate MCP caches whenever MarrowNode project/analysis caches are invalidated
registerCacheInvalidationListener((projectId) => {
  if (!projectId) {
    mcpCache.clear();
    return;
  }
  for (const key of Array.from(mcpCache.keys())) {
    if (key.includes(`:${projectId}:`)) {
      mcpCache.delete(key);
    }
  }
});

export function invalidateMcpCache(projectId?: string) {
  if (!projectId) {
    mcpCache.clear();
    return;
  }
  for (const key of Array.from(mcpCache.keys())) {
    if (key.includes(`:${projectId}:`)) {
      mcpCache.delete(key);
    }
  }
}

export function buildMcpCacheKey(params: {
  userId: string;
  projectId: string;
  analysisId: string | null;
  commitSha: string | null;
  tool: string;
  args: Record<string, any>;
}): string {
  const canonicalArgs = JSON.stringify(
    Object.keys(params.args || {})
      .sort()
      .reduce<Record<string, any>>((acc, k) => {
        if (params.args[k] !== undefined) acc[k] = params.args[k];
        return acc;
      }, {})
  );
  const paramHash = crypto.createHash('sha256').update(canonicalArgs).digest('hex').slice(0, 16);
  return `${params.userId}:${params.projectId}:${params.analysisId || 'none'}:${params.commitSha || 'none'}:${params.tool}:${paramHash}`;
}

export function getCachedMcpResult<T>(key: string): T | null {
  const entry = mcpCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    mcpCache.delete(key);
    return null;
  }
  return entry.value as T;
}

export function setCachedMcpResult<T>(key: string, value: T, ttlMs = MCP_CACHE_TTL_MS): void {
  if (mcpCache.size > 500) {
    // Evict oldest entry cleanly to keep memory bounded
    const firstKey = mcpCache.keys().next().value;
    if (firstKey) mcpCache.delete(firstKey);
  }
  mcpCache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}
