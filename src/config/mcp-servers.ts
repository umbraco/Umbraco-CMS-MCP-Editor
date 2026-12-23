/**
 * MCP Server Chain Configuration
 *
 * Configure external MCP servers that this server can delegate to internally.
 * Tools from these servers are called via mcpClientManager.callTool() but are
 * NOT exposed/proxied to the editor client.
 *
 * This module is safe in both Node.js (stdio) and Cloudflare Workers (hosted)
 * runtimes. In Workers, mcpServers is empty since chaining uses in-process
 * connections instead of stdio subprocesses.
 */

import { isLoopbackUrl, type McpServerConfig } from "@umbraco-cms/mcp-server-sdk";

/**
 * Subdirectory (under the OS temp dir) that `upload-media`'s verified-base64
 * route (#271) is allowed to write to and that the chained CMS tool's own
 * `filePath` source is allowed to read from. The chained tool refuses any
 * `filePath` outside `UMBRACO_ALLOWED_MEDIA_PATHS` by default (a deliberate
 * local-file-disclosure guard), so the subprocess spawned below gets exactly
 * this one path allowlisted — nothing caller-controlled ever becomes part of
 * it; `upload-media.ts` only ever writes a random-UUID-named temp file inside
 * it. Exported so `upload-media.ts` computes the identical path.
 */
export const VERIFIED_UPLOAD_SCRATCH_DIR_NAME = "umbraco-mcp-editor-verified-uploads";

/**
 * Only disable TLS verification for a loopback Umbraco (the demo site's
 * self-signed dev cert). The chained SDK refuses to start when it's disabled
 * for a remote base URL, so setting it unconditionally broke every chained
 * call against Umbraco Cloud and other remote sites (#274). Remote sites with
 * a private CA should use NODE_EXTRA_CA_CERTS instead.
 */
export function chainedTlsEnv(baseUrl: string): Record<string, string> {
  return isLoopbackUrl(baseUrl) ? { NODE_TLS_REJECT_UNAUTHORIZED: "0" } : {};
}

/**
 * Detects the Cloudflare Workers runtime via its documented
 * `navigator.userAgent` value — reliable across the real edge, `wrangler
 * dev`, and Miniflare. workerd's `node:process` compat shim now provides a
 * `process.env`, so `!process.env` alone no longer distinguishes Workers
 * from Node (#408); this check must run first, before any node:* dynamic
 * imports are evaluated, since `findPackageJSON` isn't implemented in
 * workerd and throws there.
 */
export function isWorkersRuntime(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

async function buildServers(): Promise<McpServerConfig[]> {
  // Guard: bail out before any node:* dynamic imports (findPackageJSON isn't
  // implemented in workerd) so they're never evaluated in the Workers runtime.
  if (isWorkersRuntime() || typeof process === "undefined" || !process.env) return [];

  const useMockChain = process.env.USE_MOCK_MCP_CHAIN === "true";

  if (useMockChain) {
    // Mock server for testing — resolve path from dist/ to src/
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    return [{
      name: "cms",
      command: "npx",
      args: ["tsx", path.resolve(__dirname, "../src/testing/mock-mcp-server.ts")],
      proxyTools: false,
    }];
  }

  // Real Umbraco CMS MCP server.
  // Spawn the locally installed @umbraco-cms/mcp-dev binary directly via the
  // current Node process. This guarantees the subprocess is the exact build
  // our types come from — no version-string round-trip through npx, no
  // registry lookup, works offline. We can't `require()` the package's
  // package.json directly because its exports field doesn't expose the
  // subpath, so we use module.findPackageJSON (Node 22.14+) to locate it.
  // Dynamic imports keep these node:* modules out of the bundler's static
  // graph, which matters because this file is also evaluated in the Workers
  // build (where we already returned [] above).
  const { findPackageJSON } = await import("node:module");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const os = await import("node:os");
  const pkgPath = findPackageJSON("@umbraco-cms/mcp-dev", import.meta.url);
  if (!pkgPath) throw new Error("Could not locate @umbraco-cms/mcp-dev package.json");
  const cmsDevPkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
    bin?: string | Record<string, string>;
  };
  const binEntry = typeof cmsDevPkg.bin === "string"
    ? cmsDevPkg.bin
    : cmsDevPkg.bin
      ? Object.values(cmsDevPkg.bin)[0]
      : undefined;
  if (!binEntry) throw new Error("@umbraco-cms/mcp-dev has no bin entry");
  const binAbs = path.resolve(path.dirname(pkgPath), binEntry);
  const baseUrl = process.env.UMBRACO_BASE_URL || "http://localhost:44391";

  // Append (not replace) — respect any directories the user has already
  // allowlisted for their own direct use of the chained CMS tool.
  const existingAllowedMediaPaths = (process.env.UMBRACO_ALLOWED_MEDIA_PATHS ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const verifiedUploadScratchDir = path.join(os.tmpdir(), VERIFIED_UPLOAD_SCRATCH_DIR_NAME);
  const allowedMediaPaths = [...new Set([...existingAllowedMediaPaths, verifiedUploadScratchDir])];

  return [{
    name: "cms",
    command: process.execPath,
    args: [binAbs],
    env: {
      ...chainedTlsEnv(baseUrl),
      UMBRACO_BASE_URL: baseUrl,
      UMBRACO_CLIENT_ID: process.env.UMBRACO_CLIENT_ID || "",
      UMBRACO_CLIENT_SECRET: process.env.UMBRACO_CLIENT_SECRET || "",
      // Clear tool filters so our editor tool names (search-content etc.) don't
      // leak to the dev MCP which uses different names (search-document etc.).
      // The SDK always merges process.env into chained server env, so we must
      // explicitly override these to prevent filter propagation.
      UMBRACO_INCLUDE_TOOLS: "",
      UMBRACO_EXCLUDE_TOOLS: "",
      UMBRACO_INCLUDE_TOOL_COLLECTIONS: "",
      UMBRACO_EXCLUDE_TOOL_COLLECTIONS: "",
      UMBRACO_INCLUDE_SLICES: "",
      UMBRACO_EXCLUDE_SLICES: "",
      UMBRACO_TOOL_MODES: "",
      UMBRACO_ALLOWED_MEDIA_PATHS: allowedMediaPaths.join(","),
    },
    proxyTools: false,
  }];
}

/**
 * External MCP servers to chain to.
 * Empty in Workers runtime (chaining uses in-process connections there).
 */
export const mcpServers: McpServerConfig[] = await buildServers().catch((e) => {
  if (typeof process !== "undefined") {
    console.error("[mcp-servers] Failed to build chained server config:", (e as Error)?.message ?? e);
  }
  return [];
});
