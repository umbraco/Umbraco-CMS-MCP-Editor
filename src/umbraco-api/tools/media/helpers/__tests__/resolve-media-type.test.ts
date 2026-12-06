/**
 * Unit tests for resolveMediaTypeAliases/resolveMediaTypeAlias's batched lookup
 * and its best-effort failure handling.
 *
 * The failure path (a `get-media-type-by-id` lookup that errors, or succeeds
 * with no alias) can't be forced against a real Umbraco instance, so it's
 * tested here against a stubbed mcpClientManager, following the same
 * jest.spyOn(mcpClientManager, "callTool") pattern as
 * resolve-document-type-properties.test.ts.
 */

import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import { resolveMediaTypeAlias, resolveMediaTypeAliases } from "../resolve-media-type.js";
import { mcpClientManager } from "../../../../mcp-client.js";

function asCallToolResult(alias: string | undefined) {
  return { isError: false, structuredContent: { alias }, content: [] };
}

function asErrorResult(detail = "The specified media type was not found") {
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify({ type: "Error", title: "Not Found", status: 404, detail }) }],
  };
}

describe("resolveMediaTypeAliases", () => {
  let spy: ReturnType<typeof jest.spyOn>;
  let aliasesById: Map<string, string | undefined>;
  let failingIds: Set<string>;
  let warnSpy: ReturnType<typeof jest.spyOn>;

  beforeEach(() => {
    aliasesById = new Map();
    failingIds = new Set();
    spy = jest.spyOn(mcpClientManager, "callTool").mockImplementation(async (_server: unknown, toolName: unknown, args?: unknown) => {
      if (toolName !== "get-media-type-by-id") throw new Error(`unexpected tool call: ${String(toolName)}`);
      const id = (args as { id: string }).id;
      if (failingIds.has(id)) return asErrorResult();
      return asCallToolResult(aliasesById.get(id));
    });
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    spy.mockRestore();
    warnSpy.mockRestore();
  });

  it("resolves a single id to its alias", async () => {
    aliasesById.set("image-type", "Image");

    const result = await resolveMediaTypeAliases(["image-type"]);

    expect(result.get("image-type")).toBe("Image");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("deduplicates repeated ids into a single lookup", async () => {
    aliasesById.set("image-type", "Image");

    const result = await resolveMediaTypeAliases(["image-type", "image-type", "image-type"]);

    expect(result.get("image-type")).toBe("Image");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("resolves correctly for several distinct ids, not just one", async () => {
    aliasesById.set("image-type", "Image");
    aliasesById.set("folder-type", "Folder");

    const result = await resolveMediaTypeAliases(["image-type", "folder-type", "image-type"]);

    expect(result.get("image-type")).toBe("Image");
    expect(result.get("folder-type")).toBe("Folder");
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("falls back to an empty alias and logs a warning when the lookup fails", async () => {
    failingIds.add("deleted-type");

    const result = await resolveMediaTypeAliases(["deleted-type"]);

    expect(result.get("deleted-type")).toBe("");
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain("deleted-type");
  });

  it("falls back to an empty alias and logs a warning when the lookup succeeds with no alias", async () => {
    aliasesById.set("odd-type", undefined);

    const result = await resolveMediaTypeAliases(["odd-type"]);

    expect(result.get("odd-type")).toBe("");
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain("odd-type");
  });

  it("a failed lookup for one id doesn't affect resolution of the others", async () => {
    aliasesById.set("image-type", "Image");
    failingIds.add("deleted-type");

    const result = await resolveMediaTypeAliases(["image-type", "deleted-type"]);

    expect(result.get("image-type")).toBe("Image");
    expect(result.get("deleted-type")).toBe("");
  });
});

describe("resolveMediaTypeAlias", () => {
  let spy: ReturnType<typeof jest.spyOn>;

  afterEach(() => {
    spy.mockRestore();
    jest.restoreAllMocks();
  });

  it("returns the string unchanged when given a plain alias string", async () => {
    spy = jest.spyOn(mcpClientManager, "callTool");

    const result = await resolveMediaTypeAlias("Image");

    expect(result).toBe("Image");
    expect(spy).not.toHaveBeenCalled();
  });

  it("returns an empty string when there's no id to resolve", async () => {
    spy = jest.spyOn(mcpClientManager, "callTool");

    const result = await resolveMediaTypeAlias(undefined);

    expect(result).toBe("");
    expect(spy).not.toHaveBeenCalled();
  });

  it("resolves a media type reference via its id", async () => {
    spy = jest.spyOn(mcpClientManager, "callTool").mockImplementation(async () => asCallToolResult("Folder"));

    const result = await resolveMediaTypeAlias({ id: "folder-type" });

    expect(result).toBe("Folder");
  });
});
