import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  authenticateMcpBearerToken,
  resolveAuthorizedProjectForMcp,
} from '@/lib/mcp/auth';
import { createMarrowNodeMcpServer } from '@/lib/mcp/server-factory';

async function main() {
  const token = process.env.MARROWNODE_MCP_TOKEN?.trim();
  if (!token) {
    console.error(
      '[MarrowNode MCP stdio] Missing MARROWNODE_MCP_TOKEN environment variable. Generate a user-scoped token in MarrowNode Settings -> MCP / AI Agents.'
    );
    process.exit(1);
  }

  let principal = await authenticateMcpBearerToken(token);

  // Optional startup project check if MARROWNODE_PROJECT_ID is configured
  const envProjectId = process.env.MARROWNODE_PROJECT_ID?.trim();
  if (envProjectId) {
    const project = await resolveAuthorizedProjectForMcp(principal, envProjectId);
    principal = {
      ...principal,
      scopedProjectId: principal.scopedProjectId || project.id,
    };
  }

  const server = createMarrowNodeMcpServer(principal);
  const transport = new StdioServerTransport();

  await server.connect(transport);
  console.error(
    `[MarrowNode MCP stdio] Connected (read-only) as authenticated MarrowNode user.`
  );

  const shutdown = async () => {
    await server.close().catch(() => {});
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(
    '[MarrowNode MCP stdio] Fatal startup error:',
    err instanceof Error ? err.message : 'Authentication or startup failed'
  );
  process.exit(1);
});
