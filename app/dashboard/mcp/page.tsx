import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Dedicated route alias for MCP / AI Agents management.
 * Enforces server-side authentication and opens the dashboard workstation with the MCP view active.
 */
export default async function DashboardMcpPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/auth');
  }
  redirect('/dashboard?view=mcp');
}
