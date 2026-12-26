import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createCmsCollectionsLoader, loadCmsCollections, getLoadedCmsCollections, needsCmsCollections } from "../umbraco-api/cms-collections-loader.js";

// Cloudflare limits Worker startup to 1 s of CPU. Importing
// @umbraco-cms/mcp-dev's collections builds every mcp-dev tool's schemas, which
// pushed the v18 Editor worker to ~930 ms, so it is loaded on first request
// instead (cms-collections-loader.ts). A static import in worker.ts or
// cms-chained-server.ts would move that cost back into startup.
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
// Any static value import, side-effect import or re-export of mcp-dev.
// `import type` / `export type` are erased at build time and allowed.
const MCP_DEV = String.raw`["']@umbraco-cms\/mcp-dev(?:\/[^"']*)?["']`;
const staticMcpDevImport = new RegExp(
  String.raw`^\s*(?:import\s+(?!type\b)(?:[^;]*?\bfrom\s+)?|export\s+(?!type\b)[^;]*?\bfrom\s+)` + MCP_DEV,
  "m",
);

// Umbraco-MCP-Base's OAuthProvider now enforces PKCE S256 in its authorize
// handler; allowPlainPKCE: false keeps this Worker's own discovery metadata
// in step (otherwise it would still advertise "plain" as accepted). worker.ts
// constructs OAuthProvider at module scope with cloudflare:workers imports,
// so it can't safely be imported in Jest — assert on the source text instead,
// the same way the mcp-dev import guard above does.
describe("worker startup: OAuthProvider enforces PKCE S256 only", () => {
  it("sets allowPlainPKCE: false on the OAuthProvider construction", () => {
    expect(read("../worker.ts")).toMatch(/allowPlainPKCE:\s*false/);
  });

  it("sets clientRegistrationTTL: undefined on the OAuthProvider construction", () => {
    expect(read("../worker.ts")).toMatch(/clientRegistrationTTL:\s*undefined/);
  });
});

describe("worker startup: mcp-dev is not imported at module scope", () => {
  it.each(["../worker.ts", "../umbraco-api/cms-chained-server.ts"])("%s has no static mcp-dev value import", (file) => {
    expect(read(file)).not.toMatch(staticMcpDevImport);
  });

  it.each([
    ['import { collections } from "@umbraco-cms/mcp-dev/collections";', true],
    ['import "@umbraco-cms/mcp-dev/collections";', true],
    ['import * as cms from "@umbraco-cms/mcp-dev";', true],
    ['export { collections } from "@umbraco-cms/mcp-dev/collections";', true],
    ['export * from "@umbraco-cms/mcp-dev/collections";', true],
    ['import type { CmsTools } from "@umbraco-cms/mcp-dev/tool-types";', false],
    ['export type { CmsTools } from "@umbraco-cms/mcp-dev/tool-types";', false],
    ['const cms = await import("@umbraco-cms/mcp-dev/collections");', false],
  ])("the guard flags %s: %s", (source, flagged) => {
    expect(staticMcpDevImport.test(source)).toBe(flagged);
  });

  it("loads the collections once and caches them", async () => {
    const first = await loadCmsCollections();
    const second = await loadCmsCollections();
    expect(second).toBe(first);
    expect(getLoadedCmsCollections()).toBe(first);
    expect(first.collections.length).toBeGreaterThan(0);
    // Locks in the real module's shape for configureBase64MaxKb (#475): it
    // ships ahead of its own .d.ts (see the declare module in
    // cms-collections-loader.ts), so nothing else here calls the real
    // export — this is the one place that would catch a future mcp-dev
    // release dropping or renaming it.
    expect(typeof first.configureBase64MaxKb).toBe("function");
  });
});

const fakeCollections = (extra: Record<string, unknown> = {}) => ({
  collections: [], allModes: [], allModeNames: [], allSliceNames: [],
  configureBase64MaxKb: () => {}, ...extra,
});

describe("cms collections loader", () => {
  it("shares one in-flight load between concurrent callers", async () => {
    let calls = 0;
    const loader = createCmsCollectionsLoader(async () => { calls += 1; return fakeCollections(); });
    const [a, b] = await Promise.all([loader.load(), loader.load()]);
    expect(a).toBe(b);
    expect(calls).toBe(1);
  });

  it("keeps a failed load and rethrows it without importing again", async () => {
    let calls = 0;
    const loader = createCmsCollectionsLoader(async () => {
      calls += 1;
      throw new Error("boom");
    });
    await expect(loader.load()).rejects.toThrow("boom");
    await expect(loader.load()).rejects.toThrow("boom");
    expect(calls).toBe(1);
    expect(() => loader.get()).toThrow("not loaded");
  });

  it("rejects a half-initialised module (exports missing) instead of storing it", async () => {
    // What a bundled re-import returns after the module threw part-way through.
    const loader = createCmsCollectionsLoader(async () => fakeCollections({ allModes: undefined, allSliceNames: undefined }));
    await expect(loader.load()).rejects.toThrow("missing: allModes, allSliceNames");
    expect(() => loader.get()).toThrow("not loaded");
  });

  it("rejects a module missing configureBase64MaxKb instead of storing it", async () => {
    // What a future mcp-dev release would look like if it dropped or renamed
    // the export (#475) — must fail loudly here, not with an unguarded
    // TypeError the first time worker.ts's init() calls it.
    const loader = createCmsCollectionsLoader(async () => fakeCollections({ configureBase64MaxKb: undefined }));
    await expect(loader.load()).rejects.toThrow("missing: configureBase64MaxKb");
    expect(() => loader.get()).toThrow("not loaded");
  });
});

describe("needsCmsCollections", () => {
  it.each([
    // consent tool selection off (the editor's setting): only /info
    ["/info", false, true],
    ["/at/my-project.euwest01/info", false, true],
    ["/authorize", false, false],
    ["/callback", false, false],
    ["/", false, false],
    ["/mcp", false, false],
    // consent on: every default-handler request builds the consent config
    ["/authorize", true, true],
    ["/authorize/site-1", true, true],
    ["/callback", true, true],
    ["/callback/site-1", true, true],
    ["/logout-callback", true, true],
    ["/", true, true],
    ["/unknown", true, true],
    ["/at/my-project.euwest01/authorize", true, true],
    // a tenant alias / site id that is literally "mcp" still loads it
    ["/at/mcp/authorize", true, true],
    ["/authorize/mcp", true, true],
    // the MCP endpoints never: the Durable Object's init() loads it
    ["/mcp", true, false],
    ["/mcp/", true, false],
    ["/at/my-project.euwest01/mcp", true, false],
    ["/at/mcp/mcp", true, false],
  ])("%s (consent selection %s) -> %s", (path, consent, expected) => {
    expect(needsCmsCollections(path, consent)).toBe(expected);
  });
});
