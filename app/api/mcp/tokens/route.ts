import { NextResponse, type NextRequest } from 'next/server';
import { getOrCreateCurrentProfile, requireAuth } from '@/lib/auth';
import { createMcpToken, listUserMcpTokens } from '@/lib/mcp/auth';
import { getSafeErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

/**
 * GET /api/mcp/tokens
 * Lists sanitized MCP access token metadata for the authenticated user (never exposes hashes/secrets).
 */
export async function GET() {
  try {
    const supabaseUser = await requireAuth();
    const profile = await getOrCreateCurrentProfile(supabaseUser);
    const tokens = await listUserMcpTokens(profile.id);
    return NextResponse.json({ success: true, tokens });
  } catch (error: any) {
    const safe = getSafeErrorResponse(error, 'Failed to list MCP access tokens.', 'mcp.tokens.GET');
    return NextResponse.json({ error: safe.message }, { status: safe.statusCode });
  }
}

/**
 * POST /api/mcp/tokens
 * Generates a short-lived, revocable, user-scoped (optionally project-scoped) MCP token.
 * Plaintext token is returned ONCE and only its SHA-256 hash is persisted.
 */
export async function POST(request: NextRequest) {
  try {
    const supabaseUser = await requireAuth();
    const profile = await getOrCreateCurrentProfile(supabaseUser);
    const body = await request.json().catch(() => ({}));

    const name = typeof body.name === 'string' ? body.name : 'AI Coding Agent';
    const projectId =
      typeof body.projectId === 'string' && body.projectId.trim()
        ? body.projectId.trim()
        : null;
    const ttlDays = typeof body.ttlDays === 'number' ? body.ttlDays : 30;

    const { token, plaintextTokenOnce } = await createMcpToken({
      userId: profile.id,
      name,
      projectId,
      ttlDays,
    });

    return NextResponse.json({
      success: true,
      token,
      plaintextTokenOnce,
    });
  } catch (error: any) {
    const safe = getSafeErrorResponse(error, 'Failed to create MCP access token.', 'mcp.tokens.POST');
    return NextResponse.json({ error: safe.message }, { status: safe.statusCode });
  }
}
