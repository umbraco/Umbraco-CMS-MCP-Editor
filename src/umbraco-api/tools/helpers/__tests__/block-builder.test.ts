/**
 * Unit tests for toNewBlockProperties's chained-404 handling
 * (Umbraco-CMS-MCP-Editor#200).
 *
 * A non-404 error from the chained `get-document-type-by-id` call (e.g. a
 * permissions failure or a real server error) isn't practically provokable
 * against a real Umbraco instance, so — following the same
 * jest.spyOn(mcpClientManager, "callTool") pattern as cms-chain.test.ts and
 * resolve-document-type-properties.test.ts — this stubs it directly instead
 * of running against a live CMS.
 */

import { describe, it, expect, jest, afterEach } from "@jest/globals";
import { toNewBlockProperties } from "../block-builder.js";
import { mcpClientManager } from "../../../mcp-client.js";

describe("toNewBlockProperties", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("returns a friendly 404 naming contentTypeKey when the content element type is stale", async () => {
    jest.spyOn(mcpClientManager, "callTool").mockImplementation(async () => ({
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify({ type: "Error", title: "Not Found", status: 404, detail: "The specified document type was not found" }) }],
    }));

    const result = await toNewBlockProperties(
      "stale-content-type-key",
      [{ alias: "someAlias", value: "x" }],
      undefined,
      undefined,
      null,
      null,
    );

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    const text = JSON.stringify(result.errorResult);
    expect(text).toContain("404");
    expect(text).toContain("Element type not found");
    expect(text).toContain("contentTypeKey");
    expect(text).toContain("stale-content-type-key");
    expect(text).not.toContain("settingsTypeKey");
  });

  it("returns a friendly 404 naming settingsTypeKey (not contentTypeKey) when only the settings element type is stale", async () => {
    jest.spyOn(mcpClientManager, "callTool").mockImplementation(async (_server: unknown, _toolName: unknown, args?: unknown) => {
      const id = (args as { id: string }).id;
      if (id === "good-content-type-key") {
        return { isError: false, structuredContent: { properties: [] }, content: [] };
      }
      return {
        isError: true,
        content: [{ type: "text" as const, text: JSON.stringify({ type: "Error", title: "Not Found", status: 404, detail: "The specified document type was not found" }) }],
      };
    });

    const result = await toNewBlockProperties(
      "good-content-type-key",
      [{ alias: "someAlias", value: "x" }],
      "stale-settings-type-key",
      [{ alias: "someSettingAlias", value: "y" }],
      null,
      null,
    );

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    const text = JSON.stringify(result.errorResult);
    expect(text).toContain("settingsTypeKey");
    expect(text).toContain("stale-settings-type-key");
    expect(text).not.toContain("contentTypeKey");
  });

  it("passes a non-404 error through unchanged, rather than the friendly 404", async () => {
    jest.spyOn(mcpClientManager, "callTool").mockImplementation(async () => ({
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify({ type: "Error", title: "Internal Server Error", status: 500, detail: "The server encountered an unexpected error" }) }],
    }));

    const result = await toNewBlockProperties(
      "some-content-type-key",
      [{ alias: "someAlias", value: "x" }],
      undefined,
      undefined,
      null,
      null,
    );

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    const text = JSON.stringify(result.errorResult);
    expect(text).toContain("500");
    expect(text).toContain("Internal Server Error");
    expect(text).not.toContain("Element type not found");
  });

  describe("settings presets (#303)", () => {
    const ok = (structuredContent: unknown) => ({ isError: false, content: [], structuredContent });

    // Element types: "content" has a title; "settings" (the configured settings
    // type) and "other" (an unrelated type) each have a True/False toggle.
    function stubCms() {
      return jest.spyOn(mcpClientManager, "callTool").mockImplementation(async (_server: unknown, toolName: unknown, args?: unknown) => {
        const a = args as { id: string | string[] };
        if (toolName === "get-document-type-by-id") {
          const properties: Record<string, unknown[]> = {
            "host-doc-type": [{ alias: "blocks", dataType: { id: "dt-blocks" } }],
            "content-type": [{ alias: "title", dataType: { id: "dt-textbox" } }],
            "settings-type": [{ alias: "settingsToggle", dataType: { id: "dt-toggle" } }],
            "other-type": [{ alias: "otherToggle", dataType: { id: "dt-toggle" } }],
          };
          return ok({ id: a.id, properties: properties[a.id as string] ?? [], compositions: [] });
        }
        if (toolName === "get-data-type-batch") {
          const all = [
            { id: "dt-blocks", editorAlias: "Umbraco.BlockList", values: [{ alias: "blocks", value: [{ contentElementTypeKey: "content-type", settingsElementTypeKey: "settings-type" }] }] },
            { id: "dt-toggle", editorAlias: "Umbraco.TrueFalse", values: [{ alias: "default", value: true }] },
            { id: "dt-textbox", editorAlias: "Umbraco.TextBox", values: [] },
          ];
          return ok({ total: all.length, items: all.filter((d) => (a.id as string[]).includes(d.id)) });
        }
        throw new Error(`unexpected tool ${String(toolName)}`);
      });
    }

    const host = { documentTypeId: "host-doc-type", propertyAlias: "blocks" };

    it("applies presets to settings when settingsTypeKey is the block's configured settings type", async () => {
      stubCms();
      const result = await toNewBlockProperties("content-type", [{ alias: "title", value: "x" }], "settings-type", [], null, null, host);
      if (!result.ok) throw new Error("expected success");
      expect(result.settings?.properties).toEqual([{ alias: "settingsToggle", value: true, culture: null, segment: null }]);
    });

    it("applies no presets to settings when settingsTypeKey isn't the configured settings type", async () => {
      stubCms();
      const result = await toNewBlockProperties(
        "content-type",
        [{ alias: "title", value: "x" }],
        "other-type",
        [{ alias: "otherToggle", value: false }],
        null,
        null,
        host,
      );
      if (!result.ok) throw new Error("expected success");
      // Only what the caller supplied — nothing pulled in from "other-type".
      expect(result.settings?.properties).toEqual([{ alias: "otherToggle", value: false, culture: null, segment: null }]);
    });

    it("applies no presets to settings without a host to check against", async () => {
      stubCms();
      const result = await toNewBlockProperties("content-type", [{ alias: "title", value: "x" }], "settings-type", [], null, null);
      if (!result.ok) throw new Error("expected success");
      expect(result.settings?.properties).toEqual([]);
    });
  });
});
