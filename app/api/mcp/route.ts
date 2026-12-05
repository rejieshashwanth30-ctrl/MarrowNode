import { NextResponse, type NextRequest } from 'next/server';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { resolveMcpPrincipalFromRequest } from '@/lib/mcp/auth';
import { createMarrowNodeMcpServer } from '@/lib/mcp/server-factory';
import { getSafeErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

function jsonRpcHttpError(status: number, code: number, message: string) {
  return NextResponse.json(
    {
      jsonrpc: '2.0',
      error: {
        code,
        message,
      },
      id: null,
    },
    { status }
  );
}

/**
 * POST /api/mcp
 * Remote Model Context Protocol (MCP) Streamable HTTP endpoint (stateless JSON-RPC mode).
 * Every request is strictly authenticated via user-scoped Bearer MCP token (`mn_mcp_...`)
 * or active authenticated Supabase user session before dispatching to any tool.
 */
export async function POST(request: NextRequest) {
  let server: ReturnType<typeof createMarrowNodeMcpServer> | null = null;
  let transport: WebStandardStreamableHTTPServerTransport | null = null;

  try {
    const principal = await resolveMcpPrincipalFromRequest(request);

    transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: 256 * 1024, // 256 KB bound
    });

    server = createMarrowNodeMcpServer(principal);
    await server.connect(transport);

    return await transport.handleRequest(request);
  } catch (error: any) {
    const safe = getSafeErrorResponse(error, 'Failed to process MCP request.', 'mcp.POST');
    const rpcCode = safe.statusCode === 401 || safe.statusCode === 403 ? -32001 : -32603;
    return jsonRpcHttpError(safe.statusCode, rpcCode, safe.message);
  } finally {
    await Promise.allSettled([
      transport ? transport.close() : Promise.resolve(),
      server ? server.close() : Promise.resolve(),
    ]);
  }
}

/**
 * GET /api/mcp
 * Stateless Streamable HTTP server returns 405 Method Not Allowed on GET per MCP spec
 * so serverless deployments never hold hanging SSE sockets.
 */
export async function GET(request: NextRequest) {
  try {
    await resolveMcpPrincipalFromRequest(request);
  } catch (error: any) {
    const safe = getSafeErrorResponse(error, 'Unauthorized', 'mcp.GET');
    return jsonRpcHttpError(safe.statusCode, -32001, safe.message);
  }

  return NextResponse.json(
    {
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed. Use POST /api/mcp with MCP Streamable HTTP JSON-RPC requests.',
      },
      id: null,
    },
    {
      status: 405,
      headers: {
        Allow: 'POST',
      },
    }
  );
}

/**
 * DELETE /api/mcp
 * Stateless transport returns 405 Method Not Allowed on session termination.
 */
export async function DELETE(request: NextRequest) {
  try {
    await resolveMcpPrincipalFromRequest(request);
  } catch (error: any) {
    const safe = getSafeErrorResponse(error, 'Unauthorized', 'mcp.DELETE');
    return jsonRpcHttpError(safe.statusCode, -32001, safe.message);
  }

  return NextResponse.json(
    {
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Stateless MCP endpoint does not maintain server-side sessions.',
      },
      id: null,
    },
    {
      status: 405,
      headers: {
        Allow: 'POST',
      },
    }
  );
}
