/**
 * Loads @umbraco-cms/mcp-dev's collections on first use instead of at module
 * scope.
 *
 * Importing the collections builds the input/output schemas of every mcp-dev
 * tool. In the hosted worker that ran during Worker startup, which Cloudflare
 * caps at 1 s of CPU, and the v18 Editor worker had reached about 930 ms.
 * Loading it on first use (worker.ts fetch for the routes that need it, and
 * init()) moves that cost out of startup.
 *
 * The loaded module is the same static code for every session, so caching it
 * at module level shares no per-session state.
 */

/**
 * `configureBase64MaxKb` is exported at runtime from mcp-dev's collections
 * entry point (see its dist/collections.js) but isn't yet in its hand-written
 * collections.d.ts (umbraco/Umbraco-CMS-MCP-Dev#794 shipped the function
 * ahead of the type). Augment the module's type until that catches up —
 * remove this block once @umbraco-cms/mcp-dev's own collections.d.ts
 * declares configureBase64MaxKb (check the signature still matches before
 * removing: TS module augmentation merges rather than conflicts, so a
 * stale/diverged copy here would not fail the build on its own).
 */
declare module "@umbraco-cms/mcp-dev/collections" {
  export function configureBase64MaxKb(raw: string | number | undefined): void;
}

type CmsCollectionsModule = typeof import("@umbraco-cms/mcp-dev/collections");

/** The exports the editor reads; all must be arrays for the module to count as loaded. */
const REQUIRED_ARRAY_EXPORTS = ["collections", "allModes", "allModeNames", "allSliceNames"] as const;

/**
 * Exports read as callables rather than arrays. Checked separately so a future
 * mcp-dev release that drops or renames one (configureBase64MaxKb shipped ahead
 * of its own .d.ts — see the declare module above) fails loudly here, with this
 * loader's own "loaded incompletely" error, instead of an unguarded TypeError
 * the first time worker.ts's init() calls it.
 */
const REQUIRED_FUNCTION_EXPORTS = ["configureBase64MaxKb"] as const;

/** @internal Exported for tests; use loadCmsCollections / getLoadedCmsCollections. */
export function createCmsCollectionsLoader<T>(importModule: () => Promise<T>) {
  let loaded: T | undefined;
  let loading: Promise<T> | undefined;

  return {
    /**
     * Loads the module once. A failed load is kept and rethrown on every later
     * call, without importing again: a module that throws while loading throws
     * again on re-import in Node, and in the bundled worker esbuild's run-once
     * wrapper returns the half-initialised module instead, so a retry can never
     * recover and must not be mistaken for success.
     */
    load(): Promise<T> {
      if (loaded) return Promise.resolve(loaded);
      loading ??= importModule().then((mod) => {
        const record = mod as Record<string, unknown>;
        const missing = [
          ...REQUIRED_ARRAY_EXPORTS.filter((name) => !Array.isArray(record[name])),
          ...REQUIRED_FUNCTION_EXPORTS.filter((name) => typeof record[name] !== "function"),
        ];
        if (missing.length > 0) {
          throw new Error(`@umbraco-cms/mcp-dev collections loaded incompletely (missing: ${missing.join(", ")}).`);
        }
        loaded = mod;
        return mod;
      });
      return loading;
    },
    get(): T {
      if (!loaded) {
        throw new Error("@umbraco-cms/mcp-dev collections are not loaded: await loadCmsCollections() first (it may have failed; see the earlier error).");
      }
      return loaded;
    },
  };
}

const loader = createCmsCollectionsLoader<CmsCollectionsModule>(() => import("@umbraco-cms/mcp-dev/collections"));

export const loadCmsCollections = (): Promise<CmsCollectionsModule> => loader.load();

/**
 * The collections module, once loadCmsCollections() has resolved. For
 * synchronous readers (the chained server's consent config), which only run
 * inside request handlers after the worker's fetch entry has loaded it.
 */
export const getLoadedCmsCollections = (): CmsCollectionsModule => loader.get();

/**
 * True for requests whose handlers read the chained server's config
 * synchronously, so mcp-dev must be loaded first. Mirrors
 * @umbraco-cms/mcp-hosted's createDefaultHandler:
 * - `/info` always reads it.
 * - With consent tool selection on, the default handler builds the consent
 *   config at the start of every request it serves (before routing), which
 *   reads it too. That's every request except the MCP endpoints (`/mcp`,
 *   `/at/{alias}/mcp`), which go to the Durable Object, whose init() loads it.
 * With consent selection off (the editor's setting), only `/info` needs it.
 */
export function needsCmsCollections(pathname: string, consentToolSelection: boolean): boolean {
  if (/\/info$/.test(pathname)) return true;
  if (!consentToolSelection) return false;
  // Only the MCP endpoints themselves are skipped: exactly `/mcp` and
  // `/at/{alias}/mcp`. A tenant alias or site id that is literally "mcp"
  // (/at/mcp/authorize, /authorize/mcp) must still load it. Over-loading (e.g.
  // an MCP request to /at/{alias}/) only costs the one-off load in this isolate.
  return !/^(?:\/at\/[^/]+)?\/mcp\/?$/.test(pathname);
}
