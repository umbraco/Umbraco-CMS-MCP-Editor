import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  ContentTestHelper,
  extractChainedResult,
  NON_EXISTENT_UUID,
} from "./setup.js";
import { getResultText } from "@umbraco-cms/mcp-server-sdk/testing";
import { mcpClientManager } from "../../../mcp-client.js";
import addBlocklistBlockTool from "../post/add-blocklist-block.js";
import { createBlockListFixture, type BlockListFixture } from "./helpers/block-fixture.js";
import { ContentBuilder } from "./helpers/content-builder.js";
import { createBlockSnapshotResult } from "./helpers/block-snapshot.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";
import { initContentTestState } from "./setup.js";
import { createPresetFixture, SLIDER_PRESET, type PresetFixture } from "./helpers/preset-fixture.js";
import { getToolOutput } from "../../../../testing/tool-output.js";
import inspectBlocksTool from "../get/inspect-blocks.js";
import type { CmsTools } from "@umbraco-cms/mcp-dev/tool-types";
import type { BlockListOrGridValue } from "../../helpers/block-builder.js";

async function getBlockListLayout(pageId: string, propertyAlias: string): Promise<Array<{ contentKey: string; settingsKey?: string | null }>> {
  const docResult = await mcpClientManager.callTool("cms", "get-document-by-id", { id: pageId });
  const doc: CmsTools["get-document-by-id"]["output"] = extractChainedResult(docResult);
  const prop = (doc.values ?? []).find((v) => v.alias === propertyAlias);
  const value = prop?.value as BlockListOrGridValue | undefined;
  return value?.layout?.["Umbraco.BlockList"] ?? [];
}

describe("add-blocklist-block", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();
  let fixture: BlockListFixture | null = null;
  let settingsFixture: BlockListFixture | null = null;
  let nestedFixture: BlockListFixture | null = null;
  const adHocPages: string[] = [];

  beforeAll(async () => {
    fixture = await createBlockListFixture(extra, "_Test add-blocklist-block fixture");
    settingsFixture = await createBlockListFixture(extra, "_Test add-blocklist-block settings fixture", { seedSettings: true });
    nestedFixture = await createBlockListFixture(extra, "_Test add-blocklist-block nested fixture", { seedNested: true });
  }, 120000);

  afterAll(async () => {
    if (fixture) await fixture.cleanup();
    if (settingsFixture) await settingsFixture.cleanup();
    if (nestedFixture) await nestedFixture.cleanup();
    while (adHocPages.length > 0) {
      const id = adHocPages.pop()!;
      await ContentTestHelper.cleanupById(id);
    }
  }, 60000);


  it("appends a new block to an existing BlockList by default", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addBlocklistBlockTool, 
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_appended block value" }],
        position: undefined,
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(result.isError).toBeFalsy();

    const data = getToolOutput(addBlocklistBlockTool, result);
    expect(data.contentKey).toMatch(/^[0-9a-f-]{36}$/i);
    expect(data.id).toBe(f.pageId);
    expect(createBlockSnapshotResult(result, f.pageId)).toMatchSnapshot();

    const layout = await getBlockListLayout(f.pageId, f.propertyAlias);
    expect(layout.length).toBeGreaterThanOrEqual(2);
    // append → new block goes at the end of the layout
    expect(layout[layout.length - 1].contentKey).toBe(data.contentKey);
  }, 60000);

  it("prepends a new block when position.mode = 'prepend'", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addBlocklistBlockTool, 
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_prepended block value" }],
        position: { mode: "prepend", anchorContentKey: undefined },
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(result.isError).toBeFalsy();

    const data = getToolOutput(addBlocklistBlockTool, result);
    const layout = await getBlockListLayout(f.pageId, f.propertyAlias);
    expect(layout[0].contentKey).toBe(data.contentKey);
  }, 60000);

  it("inserts before/after an anchor block by contentKey", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const beforeResult = await callTool(addBlocklistBlockTool, 
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_before-anchor block value" }],
        position: { mode: "before", anchorContentKey: f.seededBlockKey },
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(beforeResult.isError).toBeFalsy();
    const beforeData = getToolOutput(addBlocklistBlockTool, beforeResult);

    const afterResult = await callTool(addBlocklistBlockTool, 
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_after-anchor block value" }],
        position: { mode: "after", anchorContentKey: f.seededBlockKey },
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(afterResult.isError).toBeFalsy();
    const afterData = getToolOutput(addBlocklistBlockTool, afterResult);

    const layout = await getBlockListLayout(f.pageId, f.propertyAlias);
    const keys = layout.map(item => item.contentKey);
    const seededIndex = keys.indexOf(f.seededBlockKey);
    expect(seededIndex).toBeGreaterThan(0);
    expect(keys[seededIndex - 1]).toBe(beforeData.contentKey);
    expect(keys[seededIndex + 1]).toBe(afterData.contentKey);
  }, 60000);

  it("rejects 'before' without anchorContentKey", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addBlocklistBlockTool, 
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_no-anchor" }],
        position: { mode: "before", anchorContentKey: undefined },
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain("anchorContentKey");
  }, 30000);

  it("rejects when settingsValues is provided without settingsTypeKey", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addBlocklistBlockTool, 
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_orphan settings" }],
        position: undefined,
        settingsTypeKey: undefined,
        settingsValues: [{ alias: "anything", value: "x" }],
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain("settingsTypeKey");
  }, 30000);

  it("rejects when targeted property is not a BlockList", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addBlocklistBlockTool, 
      {
        id: f.pageId,
        propertyAlias: "nonExistentPropertyAlias_zzz",
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_irrelevant" }],
        position: undefined,
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(result.isError).toBe(true);
  }, 30000);

  it("creates a block with both content and settings when settingsTypeKey is provided", async () => {
    expect(settingsFixture?.settings).toBeTruthy();
    const f = settingsFixture!;
    const settings = f.settings!;

    const result = await callTool(addBlocklistBlockTool,
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_with-settings content" }],
        position: undefined,
        settingsTypeKey: settings.settingsElementTypeId,
        settingsValues: [{ alias: settings.settingsPropertyAlias, value: "_with-settings settings" }],
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(result.isError).toBeFalsy();
    const data = getToolOutput(addBlocklistBlockTool, result);

    const layout = await getBlockListLayout(f.pageId, f.propertyAlias);
    const newEntry = layout.find(item => item.contentKey === data.contentKey);
    expect(newEntry).toBeDefined();
    expect(typeof newEntry!.settingsKey).toBe("string");
    expect(newEntry!.settingsKey).toMatch(/^[0-9a-f-]{36}$/i);
  }, 60000);

  it.each([
    ["settingsValues: []", []],
    ["settingsValues omitted", undefined],
  ])("creates the block's settings empty when settingsTypeKey is given with %s", async (_label, settingsValues) => {
    expect(settingsFixture?.settings).toBeTruthy();
    const f = settingsFixture!;
    const settings = f.settings!;

    const result = await callTool(addBlocklistBlockTool,
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_empty-settings content" }],
        position: undefined,
        settingsTypeKey: settings.settingsElementTypeId,
        settingsValues,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(result.isError).toBeFalsy();
    const data = getToolOutput(addBlocklistBlockTool, result);

    // The back office creates a settings entry even when no setting is filled in.
    const doc: CmsTools["get-document-by-id"]["output"] = extractChainedResult(await mcpClientManager.callTool("cms", "get-document-by-id", { id: f.pageId }));
    const value = (doc.values ?? []).find((v) => v.alias === f.propertyAlias)?.value as BlockListOrGridValue | undefined;
    const entry = (value?.layout?.["Umbraco.BlockList"] ?? []).find((l) => l.contentKey === data.contentKey);
    expect(typeof entry?.settingsKey).toBe("string");
    const settingsEntry = (value?.settingsData ?? []).find((s) => s.key === entry!.settingsKey);
    expect(settingsEntry).toBeDefined();
    expect(settingsEntry!.contentTypeKey).toBe(settings.settingsElementTypeId);
    expect(settingsEntry!.values ?? []).toEqual([]);
  }, 60000);

  it("returns a friendly 404 naming settingsTypeKey (not contentTypeKey) when only the settings element type is stale", async () => {
    expect(settingsFixture?.settings).toBeTruthy();
    const f = settingsFixture!;
    const settings = f.settings!;

    const result = await callTool(addBlocklistBlockTool,
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_valid-content-stale-settings" }],
        position: undefined,
        settingsTypeKey: NON_EXISTENT_UUID,
        settingsValues: [{ alias: settings.settingsPropertyAlias, value: "_irrelevant" }],
        culture: undefined,
        segment: undefined,
      },
      extra,
    );

    expect(result.isError).toBe(true);
    const problemDetails = JSON.parse(getResultText(result)) as { status?: unknown; title?: unknown; detail?: unknown };
    expect(problemDetails).toMatchObject({
      status: 404,
      title: "Element type not found",
    });
    expect(String(problemDetails.detail)).toContain("settingsTypeKey");
    expect(String(problemDetails.detail)).not.toContain("contentTypeKey");
    expect(String(problemDetails.detail)).toContain(NON_EXISTENT_UUID);
    expect(String(problemDetails.detail)).toContain("inspect-blocks");
  }, 30000);

  it("adds first block to a BlockList property that has no value yet (regression: empty property)", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    // Resolve the parent to use when creating the page — the donor doctype may not
    // be allowed at root, so use the same content root as the fixture.
    const state = await initContentTestState(extra);

    // Create a fresh page using the same doctype but WITHOUT seeding any block value.
    const freshPage = await new ContentBuilder()
      .withName("_Test add-blocklist-block empty-property regression")
      .withDocumentType(f.donorDocTypeId)
      .withParent(state.testPageId)
      .create();
    const freshPageId = freshPage.getId();

    try {
      const result = await callTool(addBlocklistBlockTool, {
        id: freshPageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_first block on empty property" }],
        position: undefined,
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      }, extra);

      expect(result.isError).toBeFalsy();
      const data = getToolOutput(addBlocklistBlockTool, result);
      expect(data.contentKey).toMatch(/^[0-9a-f-]{36}$/i);
      expect(data.id).toBe(freshPageId);

      // Verify the block actually landed
      const layout = await getBlockListLayout(freshPageId, f.propertyAlias);
      expect(layout.length).toBe(1);
      expect(layout[0].contentKey).toBe(data.contentKey);
    } finally {
      await ContentTestHelper.cleanupById(freshPageId);
    }
  }, 60000);

  it("gives a copied block's nested blocks fresh keys (#457)", async () => {
    expect(nestedFixture).not.toBeNull();
    const f = nestedFixture!;

    // Copy the seeded block the way an agent would: read it with inspect-blocks
    // and pass its property values, nested BlockList included, back unchanged.
    const inspected = getToolOutput(inspectBlocksTool, await callTool(inspectBlocksTool, { id: f.pageId, propertyAlias: f.propertyAlias }, extra));
    const original = inspected.blockProperties[0].blocks.find((b) => b.contentKey === f.seededBlockKey);
    expect(original).toBeDefined();

    const result = await callTool(addBlocklistBlockTool,
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: original!.contentTypeKey,
        values: original!.properties,
        position: undefined,
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(result.isError).toBeFalsy();
    const copyKey = getToolOutput(addBlocklistBlockTool, result).contentKey;

    const doc: CmsTools["get-document-by-id"]["output"] = extractChainedResult(await mcpClientManager.callTool("cms", "get-document-by-id", { id: f.pageId }));
    const value = (doc.values ?? []).find((v) => v.alias === f.propertyAlias)?.value as BlockListOrGridValue | undefined;
    const nestedOf = (contentKey: string) => {
      const entry = (value?.contentData ?? []).find((c) => c.key === contentKey);
      return entry?.values?.find((v) => v.alias === "nestedBlocks")?.value as BlockListOrGridValue | undefined;
    };

    const originalNested = nestedOf(f.seededBlockKey);
    const copyNested = nestedOf(copyKey);
    expect(originalNested?.contentData[0].key).toBe(f.seededNestedBlockKey);
    expect(copyNested?.contentData).toHaveLength(1);
    const copyNestedKey = copyNested!.contentData[0].key;
    expect(copyNestedKey).not.toBe(f.seededNestedBlockKey);
    // The copy's nested layout and expose point at its own new key, and its content came across.
    expect(copyNested?.layout?.["Umbraco.BlockList"]?.[0].contentKey).toBe(copyNestedKey);
    expect(copyNested?.expose?.[0].contentKey).toBe(copyNestedKey);
    expect(copyNested?.contentData[0].values?.find((v) => v.alias === f.blockPropertyAlias)?.value).toBe("_seeded nested block value");
  }, 60000);

  it("adds a block with values omitted (#440)", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addBlocklistBlockTool, {
      id: f.pageId,
      propertyAlias: f.propertyAlias,
      contentTypeKey: f.elementTypeId,
    }, extra);

    expect(result.isError).toBeFalsy();
    const data = getToolOutput(addBlocklistBlockTool, result);
    const layout = await getBlockListLayout(f.pageId, f.propertyAlias);
    expect(layout[layout.length - 1].contentKey).toBe(data.contentKey);
  }, 60000);

  describe("property value presets (#303)", () => {
    let presets: PresetFixture | null = null;

    beforeAll(async () => {
      presets = await createPresetFixture();
    }, 120000);

    afterAll(async () => {
      if (presets) await presets.cleanup();
    }, 60000);

    async function addBlock(pageId: string, values: Array<{ alias: string; value: unknown }>) {
      const p = presets!;
      const result = await callTool(addBlocklistBlockTool,
        {
          id: pageId,
          propertyAlias: p.blocksAlias,
          contentTypeKey: p.elementTypeId,
          values,
          position: undefined,
          settingsTypeKey: undefined,
          settingsValues: undefined,
          culture: undefined,
          segment: undefined,
        },
        extra,
      );
      expect(result.isError).toBeFalsy();
      return getToolOutput(addBlocklistBlockTool, result).contentKey as string;
    }

    async function blockValues(pageId: string, contentKey: string): Promise<Record<string, unknown>> {
      const p = presets!;
      const docResult = await mcpClientManager.callTool("cms", "get-document-by-id", { id: pageId });
      const doc: CmsTools["get-document-by-id"]["output"] = extractChainedResult(docResult);
      const value = (doc.values ?? []).find((v) => v.alias === p.blocksAlias)?.value as BlockListOrGridValue | undefined;
      const block = (value?.contentData ?? []).find((c) => c.key === contentKey);
      expect(block).toBeDefined();
      return Object.fromEntries((block!.values ?? []).map((v) => [v.alias, v.value]));
    }

    it("applies the Slider and True/False presets to properties left out of values", async () => {
      const p = presets!;
      const pageId = await p.createPage("_Test add-blocklist-block presets omitted");

      const contentKey = await addBlock(pageId, [{ alias: p.titleAlias, value: "_preset block" }]);

      const values = await blockValues(pageId, contentKey);
      expect(values[p.titleAlias]).toBe("_preset block");
      expect(values[p.sliderAlias]).toEqual(SLIDER_PRESET);
      expect(values[p.toggleAlias]).toBe(true);
    }, 60000);

    it("applies presets to settings when settingsTypeKey is the block's configured settings type", async () => {
      const p = presets!;
      const pageId = await p.createPage("_Test add-blocklist-block presets settings");

      const result = await callTool(addBlocklistBlockTool,
        {
          id: pageId,
          propertyAlias: p.blocksAlias,
          contentTypeKey: p.elementTypeId,
          values: [{ alias: p.titleAlias, value: "_settings block" }],
          position: undefined,
          settingsTypeKey: p.elementTypeId,
          settingsValues: [{ alias: p.titleAlias, value: "_settings title" }],
          culture: undefined,
          segment: undefined,
        },
        extra,
      );
      expect(result.isError).toBeFalsy();
      const contentKey = getToolOutput(addBlocklistBlockTool, result).contentKey as string;

      const doc: CmsTools["get-document-by-id"]["output"] = extractChainedResult(await mcpClientManager.callTool("cms", "get-document-by-id", { id: pageId }));
      const value = (doc.values ?? []).find((v) => v.alias === p.blocksAlias)?.value as BlockListOrGridValue | undefined;
      const layoutEntry = (value?.layout?.["Umbraco.BlockList"] ?? []).find((l) => l.contentKey === contentKey);
      const settings = (value?.settingsData ?? []).find((s) => s.key === layoutEntry?.settingsKey);
      expect(settings).toBeDefined();
      const settingsValues = Object.fromEntries((settings!.values ?? []).map((v) => [v.alias, v.value]));
      expect(settingsValues[p.titleAlias]).toBe("_settings title");
      expect(settingsValues[p.sliderAlias]).toEqual(SLIDER_PRESET);
      expect(settingsValues[p.toggleAlias]).toBe(true);
    }, 60000);

    it("leaves explicitly supplied values untouched, including 0 and false", async () => {
      const p = presets!;
      const pageId = await p.createPage("_Test add-blocklist-block presets explicit");

      const contentKey = await addBlock(pageId, [
        { alias: p.titleAlias, value: "_explicit block" },
        { alias: p.sliderAlias, value: { from: 0, to: 0 } },
        { alias: p.toggleAlias, value: false },
      ]);

      const values = await blockValues(pageId, contentKey);
      expect(values[p.sliderAlias]).toEqual({ from: 0, to: 0 });
      expect(values[p.toggleAlias]).toBe(false);
    }, 60000);
  });
});
