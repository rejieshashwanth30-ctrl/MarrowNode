# MarrowNode — The Memory Layer for Software

> **Developer project memory and codebase intelligence platform.**  
> Understand your codebase, trace how it evolved, and uncover the context behind the software you build.

---

## Overview

MarrowNode provides deterministic, evidence-backed project intelligence for serious engineering teams. This frontend implementation is built as a production-grade developer workstation following editorial precision and restrained visual design principles.

### Key Philosophy
- **Serious Engineering Tooling**: No glowing neon, no floating sci-fi blobs, no "AI magic" decorations.
- **Evidence-Oriented**: Every insight cites verified file paths, commit hashes, PRs, or architecture relationships.
- **AST & Blame Depth**: Context coverage represents static symbol analysis and commit history depth, not arbitrary probabilistic scores.

---

## Visual Design System

- **Warm Ivory Background**: `#F5F4EF` (Dark: `#0E1310`)
- **Deep Forest Charcoal**: `#17201B`
- **White Surface**: `#FFFFFF` (Dark: `#151C17`)
- **Soft Neutral**: `#ECEBE5` (Dark: `#1F2822`)
- **Muted Forest Green** *(Primary Functional Accent)*: `#56735F`
- **Restrained Copper** *(Secondary Highlights)*: `#B56B45`
- **Border**: `#D9DAD4` (Dark: `#28352D`)
- **Primary Text**: `#171918` (Dark: `#F2F3EE`)
- **Muted Text**: `#6F746F` (Dark: `#959D96`)

---

## Application Structure

```text
├── app/
│   ├── layout.tsx             # Root layout with ThemeProvider and font tokens
│   ├── page.tsx               # Public compact landing page (hero, pipeline, preview, capabilities)
│   ├── auth/page.tsx          # Authentication (Sign In, Sign Up, Forgot Password, GitHub OAuth)
│   ├── onboarding/page.tsx    # 3-step onboarding (Authorize, Select Repo, Indexing progress)
│   └── dashboard/page.tsx     # Full developer workstation shell with 8 interactive views
├── components/
│   ├── MarrowNodeLogo.tsx     # Official brand logo renderer (full, mark, light, dark)
│   ├── Topbar.tsx             # Breadcrumbs, Cmd+K search trigger, theme switcher
│   ├── Sidebar.tsx            # Left workstation navigation & user profile
│   ├── MobileNavigation.tsx   # Mobile drawer & persistent bottom navigation bar
│   ├── ProjectHeader.tsx      # Repository metadata bar & re-index trigger
│   ├── ContextCoverageWidget.tsx # 87% coverage breakdown with metric meters
│   ├── ProjectIntelligencePanel.tsx # Central Q&A with suggested investigations & evidence
│   ├── ArchitectureGraph.tsx  # SVG topology graph with 7 layers & Node Inspector
│   ├── ProjectTimeline.tsx    # Git memory milestone timeline with author blame
│   ├── ChangeImpactAnalysis.tsx # Change blast-radius predictor (Direct, Potential, Dependencies)
│   ├── EvidenceExplorer.tsx   # Provenance browser across Files, Commits, PRs, Docs
│   ├── RepositoryExplorer.tsx # File tree, metadata inspector, and syntax viewer
│   ├── AskProjectInterface.tsx# 3-column full-page investigation dialogue
│   ├── ProjectSettings.tsx    # General, Analysis, GitHub, and Appearance preferences
│   ├── ThemeProvider.tsx      # Light (default), Dark, and System theme management
│   └── ui/                    # Atomic primitives (Badge, Button, Card, CommandPalette, EvidenceBadge)
├── lib/
│   ├── mockService.ts         # Centralized mock service layer ready for backend API replacement
│   └── utils.ts               # Formatting and class merging helpers
├── mock/
│   └── data.ts                # Structured mock models for adyk-platform repository
└── types/
    └── index.ts               # TypeScript interfaces for projects, AST nodes, commits, evidence
```

---

## Running the Application

### 1. Development Mode
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

### 2. Production Build
```bash
npm run build
npm run start
```

---

## Keyboard Shortcuts
- `⌘K` or `Ctrl+K`: Open Command Palette to search files, AST symbols, commits, and views.
- `ESC`: Dismiss Command Palette or mobile navigation drawer.

---

## Backend Integration Readiness
All data fetching routes through `lib/mockService.ts` utilizing contracts defined in `types/index.ts`. When the MarrowNode backend engine (GitHub OAuth, PostgreSQL, indexing worker, and AI context provider) is deployed, swap the static resolver methods in `MarrowNodeMockService` with `fetch()` calls to the API gateway.

---

## MCP / AI Agent Integration

MarrowNode includes a read-only **Model Context Protocol (MCP)** layer so compatible AI coding agents can query verified project intelligence before making code changes instead of guessing from partial files.

### Product Positioning
MarrowNode gives AI coding agents deterministic codebase intelligence, architectural relationships, change blast-radius analysis, Git evolution history, and evidence-backed Q&A directly from MarrowNode's analyzed repository snapshots.

### Exposed Read-Only Tools (V1)
1. `get_project_context` — Project identity, branch, analyzed commit SHA, stack, database/auth detection, file counts, dependencies, module summary, and snapshot freshness.
2. `search_project` — Search verified files, modules, AST symbols, routes, dependencies, and evidence records with pagination.
3. `get_file_context` — Project-scoped file existence, classification, module area, AST imports/re-exports, direct consumers, internal dependencies, and external packages.
4. `get_file_dependencies` — Deterministic dependency graph lookup (`DependencyGraphEngine`) returning direct dependencies, direct/transitive consumers, dependency paths, and circular dependencies.
5. `get_architecture` — Machine-readable Architecture / Modules / Files topology matching Project Structure.
6. `get_change_impact` — Blast-radius prediction (`CRITICAL`, `HIGH`, `MODERATE`, `LOW`, `ISOLATED`) for `modify`, `remove`, or `rename` operations with coverage uncertainty notes.
7. `get_project_history` — Paginated Git commits distinguishing observed repository changes from undocumented architectural rationale.
8. `get_evidence` — Sanitized provenance records linking claims to commits, files, dependencies, and analysis snapshots.
9. `ask_project` — Evidence-grounded natural-language answers preserving explicit `FACT`, `INFERENCE`, and `UNKNOWN` separation.

> **Read-Only Scope (V1):** MCP integration is intentionally **read-only**. File edits, commits, branch creation, and PR mutations through MCP are disabled.

### Security, Isolation & Trust Model
- **Strict Multi-User & Project Isolation:** Every MCP call authenticates a MarrowNode user (via user-scoped, SHA-256 hashed, revocable MCP token `Authorization: Bearer mn_mcp_...` or authenticated Supabase session) and verifies PostgreSQL project ownership (`ownerId`) before returning data.
- **Secret Hygiene:** OAuth `accessToken` values, webhook secrets, database URLs, and server environment credentials are stripped/redacted from all MCP outputs and never logged.
- **Prompt-Injection Defense:** Repository content (README excerpts, commit messages, source paths, snippets) is separated from trusted MarrowNode engine metadata via `trustBoundary` and marked `untrustedContent: true`.
- **Freshness & Epistemic Transparency:** Each tool response reports snapshot freshness (`CURRENT`, `STALE`, `INCOMPLETE`, `ANALYZING`, `SYNC_FAILED`, `UNVERIFIED`, or `NO_COMPLETED_ANALYSIS`) with explicit re-sync guidance when not current. Undocumented architectural reasons preserve `UNKNOWN`.

### Connection Options

#### 1. Remote Streamable HTTP (Production)
Generate a user-scoped MCP token in **Dashboard → Settings → MCP / AI Agents** and point a generic MCP-compatible HTTP client at `/api/mcp`:

```json
{
  "mcpServers": {
    "marrownode": {
      "type": "http",
      "url": "https://www.marrownode.online/api/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_MARROWNODE_MCP_TOKEN>"
      }
    }
  }
}
```

#### 2. Local Development (`stdio` Transport)
Build the compiled local MCP binary and run over standard I/O using a token issued from your MarrowNode account:

```bash
npm run mcp:build
```

Generic `stdio` client configuration example:

```json
{
  "mcpServers": {
    "marrownode-local": {
      "command": "node",
      "args": ["<ABSOLUTE_PATH_TO_REPO>/mcp/bin.cjs"],
      "env": {
        "MARROWNODE_MCP_TOKEN": "<YOUR_MARROWNODE_MCP_TOKEN>",
        "MARROWNODE_PROJECT_ID": "<OPTIONAL_PROJECT_ID>"
      }
    }
  }
}
```

> Note: Compatible with standard MCP Streamable HTTP and `stdio` transports verified with the official `@modelcontextprotocol/sdk` client. No claims are made for specific third-party agent UIs not tested directly.


