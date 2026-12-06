/**
 * Unit tests for toNewBlockProperties's settings presets (#303).
 *
 * Whether settings get presets depends on the host property's block editor
 * configuration, so the chained CMS calls are stubbed with the same
 * jest.spyOn(mcpClientManager, "callTool") pattern as cms-chain.test.ts.
 */

import { describe, it, expect, jest, afterEach } from "@jest/globals";
import { toNewBlockProperties } from "../block-builder.js";
import { mcpClientManager } from "../../../mcp-client.js";

describe("toNewBlockProperties", () => {
  afterEach(() => {
    jest.restoreAllMocks();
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
