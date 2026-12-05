export interface McpTokenSummaryItem {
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

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toISOString().split('T')[0];
}

/**
 * Derives truthful MCP Token / Readiness status strictly from backend token records.
 * Never fabricates a "Connected" client state simply because a token was generated.
 */
export function deriveMcpConnectionStatus(tokens: McpTokenSummaryItem[]): {
  label: 'Token active' | 'Ready to connect' | 'Token expired' | 'Token revoked' | 'Token required';
  badgeVariant: 'success' | 'forest' | 'copper' | 'neutral';
  description: string;
} {
  if (tokens.length === 0) {
    return {
      label: 'Token required',
      badgeVariant: 'neutral',
      description: 'Generate a revocable MCP access token to allow compatible AI agents to query MarrowNode.',
    };
  }

  const activeTokens = tokens.filter((t) => t.isActive);
  if (activeTokens.length > 0) {
    const usedToken = activeTokens
      .filter((t) => Boolean(t.lastUsedAt))
      .sort((a, b) => new Date(b.lastUsedAt!).getTime() - new Date(a.lastUsedAt!).getTime())[0];

    if (usedToken?.lastUsedAt) {
      return {
        label: 'Token active',
        badgeVariant: 'success',
        description: `Active token detected. Last MCP request recorded on ${formatShortDate(usedToken.lastUsedAt)}.`,
      };
    }

    return {
      label: 'Ready to connect',
      badgeVariant: 'forest',
      description: `${activeTokens.length} active ${
        activeTokens.length === 1 ? 'token ready' : 'tokens ready'
      }. Add your token to a compatible MCP client to start querying.`,
    };
  }

  const hasRevoked = tokens.some((t) => Boolean(t.revokedAt));
  if (hasRevoked && !tokens.some((t) => !t.revokedAt)) {
    return {
      label: 'Token revoked',
      badgeVariant: 'copper',
      description: 'All existing MCP tokens have been revoked. Generate a new token to reconnect agents.',
    };
  }

  return {
    label: 'Token expired',
    badgeVariant: 'copper',
    description: 'Your previous MCP tokens have expired or been revoked. Generate a new token to continue.',
  };
}
