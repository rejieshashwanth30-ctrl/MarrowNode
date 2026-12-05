import { NextResponse, type NextRequest } from 'next/server';
import { getOrCreateCurrentProfile, requireAuth } from '@/lib/auth';
import { revokeMcpToken } from '@/lib/mcp/auth';
import { getSafeErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

/**
 * DELETE /api/mcp/tokens/[tokenId]
 * Revokes an MCP access token owned strictly by the authenticated user.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: { tokenId: string } }
) {
  try {
    const supabaseUser = await requireAuth();
    const profile = await getOrCreateCurrentProfile(supabaseUser);

    const tokenId = params.tokenId;
    if (!tokenId) {
      return NextResponse.json({ error: 'Token ID is required.' }, { status: 400 });
    }

    const revoked = await revokeMcpToken({
      userId: profile.id,
      tokenId,
    });

    return NextResponse.json({
      success: true,
      token: revoked,
    });
  } catch (error: any) {
    const safe = getSafeErrorResponse(error, 'Failed to revoke MCP access token.', 'mcp.tokens.DELETE');
    return NextResponse.json({ error: safe.message }, { status: safe.statusCode });
  }
}
