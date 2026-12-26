/**
 * Hosted worker wiring for `UMBRACO_BASE64_MAX_KB` on the chained mcp-dev side.
 *
 * mcp-dev's own stdio entry point calls `configureBase64MaxKb` itself from its
 * `loadServerConfig()`. The hosted Editor loads mcp-dev's collections
 * in-process (see cms-collections-loader.ts) instead of running mcp-dev's own
 * Worker init, so that call never happens unless made here — mirroring
 * mcp-dev's own `UmbracoMcpAgent.init()`.
 *
 * The Editor's own `upload-media` description is wired separately (see
 * media-management/post/base64-max-kb.ts) because it has to run before
 * `createPerRequestServer`, not after `registerCmsChainedServer` like this
 * does — see worker.ts's init().
 *
 * Kept as a small pure function (mirrors worker-dry-run.ts) so it's testable
 * without a Durable Object or mcp-dev's collections module: pass the loaded
 * module's `configureBase64MaxKb` function in rather than importing it here.
 */
export function applyWorkerBase64MaxKb(
  env: { UMBRACO_BASE64_MAX_KB?: string },
  configureCmsBase64MaxKb: (raw: string | number | undefined) => void,
): void {
  configureCmsBase64MaxKb(env.UMBRACO_BASE64_MAX_KB);
}
