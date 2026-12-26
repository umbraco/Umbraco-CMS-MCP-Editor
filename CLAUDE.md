# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with the Umbraco Editor MCP server.

## Project Overview

MCP server that gives AI assistants editorial control over Umbraco CMS content. 75+ tools across 21 collections covering content editing, media management, publishing, translation, bulk operations, members, reporting, and more. Tools delegate to the Umbraco CMS via MCP chaining — this server wraps the lower-level CMS dev tools with editor-friendly interfaces, confirmations, and LLM-optimised responses.

Runs as a local stdio MCP server or as a hosted Cloudflare Worker with OAuth.

## Deferred audits

A live-MCP audit campaign in `docs/audits/mcp-live-validation/` exercised every tool exposed by the local stdio MCP. **The 11 tree-walking tools (`list-scheduled-content`, `report-large-media`, `report-empty-fields`, `report-media-missing-alt`, `report-short-content`, `report-content-by-type`, `report-recently-changed`, `report-stale-content`, `report-translation-coverage`, `report-unpublished`, `report-orphan-pages`) were intentionally not live-tested** — they're behind opt-in modes (`content-health`, `content-reporting`, `media-health`, `scheduling`, `relationships`) and their tree-walking cost makes them a separate audit concern. **Plan to cover them in a follow-up campaign** with `UMBRACO_TOOL_MODES` set, after the bugs surfaced in the first audit are fixed.

## Gitflow

**This checkout is the `v18/*` line** — Umbraco 18, short-term support (STS). `main` / `dev`
track the current major (Umbraco 19). Work for v18 goes into `v18/dev` and releases ship
from `v18/main`: a merge there with a new `package.json` version publishes to MyGet + npm
under `sts-18` (stable) or `sts-18-<channel>` (alpha/beta/rc) via `build/azure-pipelines.yml`,
and `release-tag.yml` creates the tag + a GitHub Release that is not marked Latest. Never
release 18.x from `main`. Feature branches for this line: `feature/<name>-v18`, based on
`v18/dev` by hand (the worktree hook always bases off `dev`). PRs into `v18/dev` /
`v18/main` run the test suite; PRs into `v18/main` also run evals.

- `dev` — integration branch, all feature branches merge here
- `main` — release branch, only merged from `dev`
- Feature branches: `feature/<name>` (auto-prefixed by worktree hook)
- `v17/dev` / `v17/main` — a second, parallel branch pair with the same relationship as
  `dev`/`main`, tracking the Umbraco 17–compatible maintenance line instead of the current
  (Umbraco 18) line that `dev`/`main` track. Feature branches: `feature/<name>-v17` (the
  `-v17` suffix says "this branch targets the v17 line"). **The worktree hook doesn't know
  about this yet** — `EnterWorktree` always bases new branches off `dev`/`main`, so a
  `-v17` branch needs its base moved to `v17/dev` by hand until the hook is taught to do it.

## Release process

Version files for this package: **`package.json`** (the `version` field) and
**`package-lock.json`** (its root `version` field, plus `packages[""].version` — both
must match `package.json`'s version). There is no CHANGELOG.md in this repo; the GitHub
Release notes are the changelog.

To bump the version, edit `package.json`'s `version` field, then sync the lockfile with:

```bash
npm run sync-lockfile
```

This updates only the root `version` fields in `package-lock.json` to match
`package.json` — it does not touch `node_modules`, run lifecycle scripts, or change any
dependency resolution (verify with `git diff --stat package-lock.json`: it should show
only the two version-field lines changed). **Never hand-edit or hand-reconstruct
`package-lock.json`** — it's ~400KB with hundreds of long integrity hashes, too large and
too failure-prone to retype accurately through a chat-based tool call; use a real local
`git clone` + this npm command instead. This is the same pattern `dependabot-rollup` uses
to reconcile lockfiles after merging bump branches (see
`.claude/skills/dependabot-rollup/references/lockfile-and-verification.md` in the
umbraco-mcp-ops repo).

## PR / CI workflow

Pushing is not the finish line — watch CI and fix failures before reporting a PR as ready:

1. Open / update the PR (`gh pr create` / `git push`).
2. Poll `gh pr checks <number>` until every check has reported (or one has clearly failed).
3. For a failing check, read the log (`gh run view --job <job-id> --log-failed`), diagnose the root cause, fix it in code or the workflow, and push a new commit.
4. Loop on 2–3 until all checks are green. Treat a CI failure like a local test failure — a real regression that blocks shipping, not something to hand to the reviewer.

## Demo Site

The local Umbraco instance used by dev and CI lives in two places:

- `demo-site-template/` — tracked source of truth. Seven files: `Program.cs`, `McpOAuthComposer.cs`, `demo-site-template.csproj`, `appsettings.json`, `appsettings.Development.json`, `Properties/launchSettings.json`, `.gitignore`. Everything else (Views, wwwroot, umbraco/Data, compiled assemblies) is generated by Clean starter kit on first boot or by Umbraco at runtime.
- `demo-site/` — gitignored working instance. Created by `npm run umbraco:bootstrap`, which rsyncs the template and renames the csproj. Idempotent: skip if `demo-site/` exists, pass `--force` to overwrite. Pass `--sqlite` (e.g. `npm run umbraco:bootstrap -- --sqlite`) to write a server-less SQLite `appsettings.local.json` — no SQL Server or Docker needed; the SQLite provider ships in `Umbraco.Cms` and the DB file is created under `umbraco/Data/` on first boot. Without a flag the DB config is left to you (worktrees write a SQL Server connection string for integration tests / CI).

`npm run start:umbraco` runs `scripts/start-umbraco.sh` (assumes `demo-site/` already exists — run `umbraco:bootstrap` first to bootstrap from `demo-site-template/` on a fresh checkout).

## Git Worktrees

This project uses git worktrees for feature work. Use `EnterWorktree` to create or enter a worktree — hooks in `.claude/settings.json` handle everything automatically:

- Files listed in `.worktreeinclude` (currently `.env` and `demo-site`) are copied from the main repo
- A new SQL Server database is created (`umbraco-mcp-editor-<slug>`)
- `demo-site/appsettings.local.json` is written with the worktree database connection string
- `demo-site/Properties/launchSettings.json` is rewritten to use a dynamic port (port 0)
- `npm install` runs automatically

First `dotnet run` in a new worktree triggers Umbraco unattended install in the new database.

**Running the demo site in a worktree:**

`npm run start:umbraco` — starts Umbraco on a random available port. The port is written to `.demo-site-port`, the script PID to `.demo-site-pid`, and `UMBRACO_BASE_URL` in `.env` is updated automatically. Ctrl+C (or killing the script) now propagates to the `dotnet run` child and the compiled `demo-site` binary, so the worktree directory is left free for removal.

`npm run stop:umbraco` — idempotent stop for the current worktree/project. Reads `.demo-site-pid` if present, plus any `demo-site/bin/...` binary still running, and clears the port/pid files.

**Cleanup:**

Use `ExitWorktree` with remove action, or the `/cleanup` skill. The `WorktreeRemove` hook now uses `lsof +D` and path-based `pgrep` to find every process holding files in the worktree (not just `dotnet run`) before removing — so demo-site binaries that got re-parented to launchd still get killed. It also drops the worktree's SQL Server database.

If you removed a worktree outside the hook (plain `git worktree remove`) and left orphaned processes, run `npm run stop:umbraco` from inside the stale directory first, or kill holders by path: `pkill -f .claude/worktrees/<slug>`.

## Commands

```bash
npm run build          # Build with tsup
npm run compile        # Type-check only
npm run lint           # ESLint (flat config in eslint.config.js)
npm run lint:fix       # ESLint with auto-fix
npm run inspect        # Run MCP inspector
npm run test           # All integration tests
npm run test:one       # Single test file (requires --testPathPattern)
npm run test:evals     # LLM eval tests (requires Claude Code subscription or ANTHROPIC_API_KEY)
npm run test:all       # Both unit and eval tests
npm run test:e2e       # Playwright E2E tests for hosted worker
```

**Single test file:** `npm run test:one -- --testPathPattern='collection/__tests__/tool-name'`

**Important:** Do NOT use `npm test --` to run a single file — it has a hardcoded `--testPathPattern=__tests__` that matches everything, so both patterns apply and all 126 suites run. Always use `npm run test:one` for single-file iteration.

**Linting:** `npm run lint` runs in the PR checks (`test.yml`, after compile) and must report **0 errors**. `@typescript-eslint/no-explicit-any` is an **error** everywhere, tests included, and there are no `eslint-disable` escapes for it — keep it that way. Type chained results with `CmsTools["<tool>"]["output"]` and use `unknown` plus type guards for free-form values. In tests, read a tool result with `getToolOutput(tool, result)` (`src/testing/tool-output.ts`, typed from the tool's outputSchema) rather than `getStructuredContent(result) as …`; `callTool`'s args are typed from the tool's handler, so a deliberately invalid input needs `// @ts-expect-error <reason>`. Prefix an intentionally unused variable or argument with `_`. Generated code, `demo-site*`, `docs/` and `.claude/` (including worktrees) are ignored in `eslint.config.js`.

**Always use npm scripts** (`npm run compile`, `npm run lint`, `npm test`, `npm run build`) — never run `node`, `npx tsc`, or `jest` directly.

## Running Umbraco for tests

Integration tests require a running Umbraco instance with an API user. Both are automated:

- `npm run start:umbraco` starts Umbraco in the current worktree on a random port (first run triggers unattended install, which takes a few minutes).
- The API user (`umbraco-back-office-mcp` / `1234567890`) is auto-created by `scripts/create-api-user.mjs` as part of starting Umbraco in a worktree.

Run Umbraco in the background, wait for `.demo-site-port` to exist and the base URL to respond, then run tests.

**Before asking to create a PR, run ALL tests (`npm run test:all`) and confirm they pass.** `npm run compile` alone is not sufficient — integration tests are where regressions show up. If Umbraco isn't running, start it first.

**Stale test data:** file-based entities (partial views, scripts, stylesheets) live on the filesystem, and content/media live in the database. If a test run dies mid-way, leftover state can cause spurious failures in later runs (duplicate items, wrong tree counts). To reset, recycle the database: change the DB name in `demo-site/appsettings.local.json` and restart Umbraco (or spin up a fresh worktree, which gets its own DB). After recycling, re-run `node scripts/create-api-user.mjs` — tests fail with 401 until the API user exists in the new database.

## Source Structure

```
src/
├── umbraco-api/
│   ├── tools/
│   │   └── {collection-name}/
│   │       ├── index.ts       # ToolCollectionExport
│   │       ├── get/           # GET tools (read-only)
│   │       ├── post/          # POST tools (create/action)
│   │       ├── put/           # PUT tools (update)
│   │       ├── delete/        # DELETE tools
│   │       └── __tests__/     # Integration tests
│   ├── mcp-client.ts          # MCP chaining client (singleton)
│   └── helpers/               # Shared helpers (bulk-handler, tree-walker)
├── config/
│   ├── index.ts               # Exports all config
│   ├── server-config.ts       # Custom config field definitions
│   ├── slice-registry.ts      # Valid slice names for tool filtering
│   ├── mode-registry.ts       # Mode-to-collection mappings
│   └── mcp-servers.ts         # Chained MCP server configs
├── worker.ts                  # Cloudflare Worker entry point (hosted deployment)
├── testing/                   # Test helpers specific to this project
└── index.ts                   # Stdio server entry point
tests/
└── evals/
    ├── jest.config.ts         # Separate Jest config for evals
    ├── helpers/
    │   └── e2e-setup.ts       # configureEvals setup (loaded via setupFilesAfterEnv)
    └── *.test.ts              # LLM eval test files
docs/
├── specs/                     # Design specs for each phase
└── plans/                     # Implementation plans for each phase
```

## Architecture: MCP Chaining

Tools in this server do **not** call the Umbraco API directly. They delegate to the `@umbraco-cms/mcp-dev` MCP server via chaining:

```
AI Client → Editor MCP (this server) → CMS Dev MCP (@umbraco-cms/mcp-dev) → Umbraco API
```

- `mcpClientManager.callTool("cms", "tool-name", { ... })` calls a chained CMS tool
- `extractChainedResult(result)` unwraps the response
- In stdio mode, the CMS server runs as a subprocess
- In hosted mode (worker.ts), the CMS server runs in-process via a client factory

## Tool Collections (24 registered)

`src/collections.ts` is the **single registry** — both entry points consume it
(`src/index.ts` for stdio, `src/worker.ts` for the hosted worker). A new
collection is only reachable once it is (a) exported from `collections.ts` and
(b) named by a mode in `config/mode-registry.ts`, because `UMBRACO_TOOL_MODES`
gates registration by collection. Integration tests import tool modules
directly, so they pass either way — `src/__tests__/collection-registry.test.ts`
is what actually enforces both halves. Never re-add a hand-written collection
list to an entry point: that drift once hid the whole `element` collection from
the stdio server.

| Domain | Collections |
|--------|------------|
| Content | `content`, `publishing`, `versioning` |
| Media | `media`, `media-management` |
| Elements | `element` (Umbraco 18 Library section) |
| Structure | `blueprint`, `site-structure`, `tag`, `dictionary`, `redirect`, `relationships` |
| Translation | `language`, `translation` |
| Bulk | `bulk-operations` |
| Members | `member`, `member-group`, `member-reporting`, `public-access` |
| Health | `content-health` |
| Scheduling | `scheduling` |
| Other | `notifications`, `recycle-bin`, `account` |
| Utilities | `helpers` (not exposed — shared code for bulk-handler, tree-walker, block-inspector) |

**Built but NOT registered:** `content-reporting` and `media-health` exist under
`tools/` with working tools, but appear in neither `collections.ts` nor any mode,
so none of their tools reach clients. This is why the tree-walking report tools
in "Deferred audits" above were never live-validated. They are allowlisted in
`collection-registry.test.ts`; registering them needs a mode, eval `allTools`
entries, and the tree-walk audit — its own change.

## Configuration

**Environment Variables / CLI Flags:**

| Variable | CLI Flag | Purpose |
|----------|----------|---------|
| `UMBRACO_CLIENT_ID` | `--umbraco-client-id` | OAuth client ID |
| `UMBRACO_CLIENT_SECRET` | `--umbraco-client-secret` | OAuth client secret |
| `UMBRACO_BASE_URL` | `--umbraco-base-url` | Umbraco instance URL |
| `UMBRACO_TOOL_MODES` | `--umbraco-tool-modes` | Comma-separated modes |
| `UMBRACO_INCLUDE_SLICES` | `--umbraco-include-slices` | Include only these slices |
| `UMBRACO_EXCLUDE_SLICES` | `--umbraco-exclude-slices` | Exclude these slices |
| `UMBRACO_READONLY` | `--umbraco-readonly` | Block write operations |
| `UMBRACO_DRY_RUN` | `--umbraco-dry-run` | Preview mutations instead of executing them (read-only tools unaffected) |
| `DISABLE_MCP_CHAINING` | `--disable-mcp-chaining` | Disable MCP server chaining |
| `UMBRACO_EXPECTED_MAJOR` | `--umbraco-expected-major` (stdio only) | Umbraco major to check the connected instance against. Defaults to this package's major; a blank value falls back to it |
| `UMBRACO_BASE64_MAX_KB` | — | Ceiling on decoded base64 media uploads, in KiB (default 10 KiB). Stdio forwards it to the chained `@umbraco-cms/mcp-dev` subprocess env (it enforces the limit and bakes the number into its own tool description); hosted calls mcp-dev's `configureBase64MaxKb` itself in `UmbracoMcpAgent.init()` (see `config/worker-base64-max-kb.ts`), since the in-process load skips mcp-dev's own Worker init. `upload-media`'s own description is wired separately (`media-management/post/base64-max-kb.ts`) so it quotes the same limit. No Editor CLI flag — mcp-dev's own `--umbraco-base64-max-kb` isn't reachable through the Editor's CLI, and forwarding a new Editor flag into this env var would need to run before `config/mcp-servers.ts`'s module-level subprocess spawn, which isn't wired up (#475) |

Custom fields defined in `config/server-config.ts`.

**Umbraco-major version guard** (`config/version-guard.ts`, #247). This package's
major tracks the Umbraco major it targets (18.x on `v18/*`, 19.x on `dev`/`main`, 17.x on `v17/*`),
so the guard checks against the package major, not a generated constant.

- **Stdio blocks once**, the same as `@umbraco-cms/mcp-dev`: `src/index.ts` runs the
  SDK's `runStartupVersionCheck` against `/server/information` (direct call, 5s
  deadline). On a mismatch the first editor tool call is refused once and a retry
  succeeds; the warning is also appended to `instructions`. An unreachable or slow
  CMS gives a warning and no block.
- **Hosted only warns**, via the request's `instructions` (`@umbraco-cms/mcp-hosted`).
  A block is per isolate and would leak across requests and sites
  (umbraco/Umbraco-MCP-Base#224). `env.UMBRACO_EXPECTED_MAJOR` overrides it per
  deployment, with the same blank-falls-back rule (umbraco/Umbraco-MCP-Base#426).
- **One block, not two.** The chained mcp-dev subprocess runs its own guard. The
  editor passes it `UMBRACO_MCP_PARENT_CHECKED_MAJOR` (`withParentCheckedMajor`, via
  the SDK's `chainedVersionCheckEnv`) when it connects to the same instance, so an
  mcp-dev that targets the same major (18.3.0+ / 17.8.0+) skips its check. Don't
  add a second guard or a retry around mcp-dev's block (the #109 approach).

## Modes and Slices

**Modes** (`config/mode-registry.ts`) — named groups of collections users enable via `UMBRACO_TOOL_MODES`:
- `content`, `media`, `library`, `blueprints`, `translation`, `tags`, `content-health`, `site-structure`, `bulk-operations`, `members`, `scheduling`, `redirects`, `relationships`, `public-access`, `notifications`, `recycle-bin`, `account`

Element tools live behind the `library` mode. An unknown mode name is silently
ignored, so a typo'd or stale mode reads as "no tools" rather than an error —
which is how the eval setup lost the whole element collection. The eval env
derives its mode list from `allModeNames` for that reason; don't hard-code it.

**Slices** (`config/slice-registry.ts`) — operation-type categories for fine-grained filtering:
- Base: `create`, `read`, `update`, `delete`, `list`
- Extended: `tree`, `search`, `publish`, `version`, `move`
- Tools with empty slices array are categorised as `other`

## Tool Conventions

- One file per tool in operation-type subfolder (`get/`, `post/`, etc.)
- Export default with `withStandardDecorators(tool)`
- Input/output schemas use Zod — hand-written for clarity, not generated
- Use `chainCms(toolName, args)` from `src/umbraco-api/cms-chain.ts` to call chained CMS tools — typed end-to-end via `@umbraco-cms/mcp-dev/tool-types`. Returns `{ ok: true; data } | { ok: false; errorResult }`. Prefer this over raw `mcpClientManager.callTool("cms", …)` + `extractChainedResult` (those still exist for niche cases but lose type safety).
- Use `confirmAction(extra, message, { title, defaultValue })` for write operations
- Set `slices` array for filtering categorisation
- Set `annotations` for MCP hints (`readOnlyHint`, `destructiveHint`, `idempotentHint`)

### Schema validation: `uuid()` vs `guid()`

Umbraco emits GUIDs that are **not** RFC 4122 compliant — e.g. sequential version IDs like `000005e3-0000-0000-0000-000000000000`, or keys like `42d9a83d-5d30-5407-d6d2-be57b1161476`, whose version/variant nibbles fail Zod's `uuid()` check. Those keys flow back in as tool **inputs** (an `id` copied from a prior list/get result), so a strict `uuid()` check there wrongly rejects legitimate Umbraco data before it ever reaches Umbraco:

- **Any input field holding an Umbraco key or identifier** (page/media/member/element keys, type keys, block `contentKey`s, version IDs, parent IDs, arrays of IDs) → `z.guid()`, which accepts any `8-4-4-4-12` hex string and still rejects malformed values.
- **`z.string().uuid()`** → only for an input that genuinely must be an RFC 4122 UUID and never comes from Umbraco. No tool currently has one.
- **Output schemas** echo these same keys back as plain `z.string()` — untyped, so they never reject anything regardless of RFC compliance. There's no input-style bug to fix on the output side; `z.guid()` isn't applied there today, and `entity-key-schemas.test.ts` doesn't require it to be.

Getting this wrong on an input field causes tools to pass integration tests (which use Umbraco-generated or RFC-shaped test IDs) but reject legitimate keys on the wire with `-32602` (#360). `src/__tests__/entity-key-schemas.test.ts` walks every tool's input and output schema and fails if a field *already typed* `guid()`/`uuid()` would reject a non-RFC Umbraco key. See `src/umbraco-api/tools/versioning/post/rollback-page.ts` for the canonical example (its input `id` and `versionId` both use `guid()`).

## Shared Helpers

**`helpers/bulk-handler.ts`** — shared bulk operation infrastructure:
- `validateBulkIds(ids)` — enforces 10-item cap
- `fetchBulkItemDetails(ids)` — fetches page names and version IDs for confirmation/rollback
- `executeBulkSequentially(items, fn)` — sequential fail-fast execution
- `buildBulkOutput(verb, results)` — aggregates success/failure/skipped counts

**Block detection** (used by inspect-blocks, edit-block, bulk-set-block-property):
- `isBlockListOrGridValue(value)` — detects BlockList/BlockGrid content
- `isRteWithBlocks(value)` — detects Rich Text with embedded blocks
- `findMatchingBlocks(doc, propertyAlias, contentTypeKey)` — finds blocks by element type

**`helpers/block-inspector.ts`** — the block walk shared by `inspect-blocks` (documents) and `inspect-element-blocks` (Library elements), so the two stay in lockstep:
- `collectBlockProperties(values, propertyAlias?)` — walks an entity's property values and returns only the block-bearing ones, flattened
- `blockPropertiesSchema(editTool)` — the shared output schema; `editTool` names the tool that consumes `contentKey`
- `findSettingsKey(container, contentKey)` — a block's settings live in a separate `settingsData` entry under their own key, paired only via the layout. Recurses through BlockGrid `areas[].items[]`. `edit-element-block` uses this to translate a caller's `contentKey` into the settings key the chained CMS tool expects for `blockType: "settings"`
- `extractBlocks`, `isBlockListOrGridValue`, `isRteWithBlocks` (re-exported from `block-builder.ts`)

## Testing

**Integration tests (`__tests__/`):**
- Run against a real Umbraco instance — no mocking
- Require a running Umbraco instance with an API user configured (see below)
- Call `setupTestEnvironment()` in describe block
- Use `setupEditorElicitation(jest.fn)` from `src/testing/setup-elicitation.ts` for write operations (NOT `setupElicitationMock` from the SDK — it doesn't set the server ref needed by `confirmAction`)
- Use `getStructuredContent(result)` to extract typed output
- **Prefer `callTool(tool, args, extra)` over `tool.handler(args, extra)`** — it runs the response through the tool's outputSchema (matching what the live MCP transport does on the wire). Direct handler calls bypass that validation and can pass while the live tool fails with `-32602`. The helper lives in `src/testing/call-tool-with-validation.ts`. Use it as the default for new tests; retrofit existing tests when touching them
- Tests must create their own state — never skip because data doesn't exist. If a create fails, search for existing items as fallback
- **Never rely on pre-existing Umbraco data** — CI runs against a fresh Umbraco install with only the demo site. Tests that snapshot list/report results from existing content will fail on CI because the data differs from local dev. Every test must use builders to create the specific data it needs, then snapshot/assert against that known data, and clean up afterwards
- **Snapshot tests must be deterministic** — only snapshot data the test created itself. Use `createSnapshotResult()` with the created item's ID for normalization. For tools that report on all content (list-children, report-short-content, etc.), create test data, run the tool, then assert the created item appears in the results — don't snapshot the entire result
- Clean up by ID (via `ContentTestHelper.cleanupById`) not by name search — name search can fail with large datasets
- **Always run tests locally first** (`npm test`) and verify they pass before pushing to CI. Fix failures locally, don't rely on CI for iteration

**Eval tests (`tests/evals/`):**
- LLM-based acceptance tests using Claude Agent SDK
- Require Claude Code subscription or `ANTHROPIC_API_KEY`
- Use `runScenarioTest` with prompt, tools, requiredTools, successPattern
- Each eval file has an `allTools` array — new tools must be added to all eval files
- Separate Jest config at `tests/evals/jest.config.ts`
- Setup loaded automatically via `setupFilesAfterEnv` (no per-file import needed)
- Run with `--runInBand` to avoid parallel API calls

## API User Setup

Integration tests authenticate as an API user (`umbraco-back-office-mcp` / `1234567890`). **This is created automatically — you rarely need to do it by hand:**

- The worktree hook and `npm run start:umbraco` run `scripts/create-api-user.mjs` for you, and CI runs it explicitly.
- The script is **idempotent** — it checks for the user first and prints `API user already exists — skipping creation`.

To (re)create it manually after recycling the database:

```bash
node scripts/create-api-user.mjs <baseUrl> <adminEmail> <adminPassword>
# e.g. node scripts/create-api-user.mjs http://localhost:56472 admin@admin.com 1234567890
```

Then ensure `.env` has the matching credentials:

```
UMBRACO_CLIENT_ID=umbraco-back-office-mcp
UMBRACO_CLIENT_SECRET=1234567890
```

If you'd rather create it via the backoffice: **Settings > Users**, new API user with the client ID/secret above, granted permissions for the APIs under test.

## Hosted Worker (`src/worker.ts`)

Cloudflare Worker entry point for hosted deployment:

- `McpAgent.serve("/mcp", { binding: "MCP_AGENT" })` — use `.serve()` for Streamable HTTP (NOT `.mount()` which is SSE)
- CMS server registered as in-process (not subprocess) via client factory
- OAuth via `@cloudflare/workers-oauth-provider`
- `new_sqlite_classes` in `wrangler.toml` migrations (agents library requires SQLite-backed DOs)
- `.dev.vars` — local secrets including `UMBRACO_SERVER_URL` for self-signed cert workaround

Run locally: `npx wrangler dev --port 8787`
Test with MCP Inspector in Direct mode: `http://localhost:8787/`
