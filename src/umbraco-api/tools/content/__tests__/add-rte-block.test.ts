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
import addRteBlockTool from "../post/add-rte-block.js";
import inspectBlocksTool from "../get/inspect-blocks.js";
import { createRteFixture, createSettingsBlockHostFixture, getBlockSettingsEntry, type RteFixture } from "./helpers/block-fixture.js";
import { ContentBuilder } from "./helpers/content-builder.js";
import { createBlockSnapshotResult } from "./helpers/block-snapshot.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";
import { getToolOutput } from "../../../../testing/tool-output.js";
import type { CmsTools } from "@umbraco-cms/mcp-dev/tool-types";
import type { RteWithBlocksValue } from "../../helpers/block-builder.js";

async function getRteValue(pageId: string, propertyAlias: string): Promise<Partial<RteWithBlocksValue> | undefined> {
  const docResult = await mcpClientManager.callTool("cms", "get-document-by-id", { id: pageId });
  const doc: CmsTools["get-document-by-id"]["output"] = extractChainedResult(docResult);
  return (doc.values ?? []).find((v) => v.alias === propertyAlias)?.value as Partial<RteWithBlocksValue> | undefined;
}

describe("add-rte-block", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();
  let fixture: RteFixture | null = null;

  beforeAll(async () => {
    fixture = await createRteFixture(extra, "_Test add-rte-block fixture");
  }, 120000);

  afterAll(async () => {
    if (fixture) await fixture.cleanup();
  }, 60000);


  it("appends a new block tag to the rich text markup and registers the block content", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addRteBlockTool, 
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_appended rte block" }],
        position: undefined,
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(result.isError).toBeFalsy();
    const data = getToolOutput(addRteBlockTool, result);
    expect(data.contentKey).toMatch(/^[0-9a-f-]{36}$/i);
    expect(createBlockSnapshotResult(result, f.pageId)).toMatchSnapshot();

    // Block content registered
    const inspect = await inspectBlocksTool.handler({ id: f.pageId, propertyAlias: f.propertyAlias }, extra);
    const prop = getToolOutput(inspectBlocksTool, inspect).blockProperties.find((p) => p.propertyAlias === f.propertyAlias);
    expect(prop!.blocks.length).toBeGreaterThanOrEqual(2);

    // Markup carries the tag, after the seeded one
    const value = await getRteValue(f.pageId, f.propertyAlias);
    expect(value?.markup).toContain(`data-content-key="${data.contentKey}"`);
    expect(value!.markup!.indexOf(f.seededBlockKey)).toBeLessThan(value!.markup!.indexOf(data.contentKey));
  }, 60000);

  it("prepends a new block tag at the start of the markup", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addRteBlockTool, 
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_prepended rte block" }],
        position: { mode: "prepend", anchorContentKey: undefined },
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(result.isError).toBeFalsy();
    const data = getToolOutput(addRteBlockTool, result);

    const value = await getRteValue(f.pageId, f.propertyAlias);
    expect(value!.markup!.startsWith(`<umb-rte-block data-content-key="${data.contentKey}"`)).toBe(true);
  }, 60000);

  it("inserts before/after an anchor block by contentKey", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const beforeResult = await callTool(addRteBlockTool, 
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_before-anchor rte block" }],
        position: { mode: "before", anchorContentKey: f.seededBlockKey },
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(beforeResult.isError).toBeFalsy();
    const beforeData = getToolOutput(addRteBlockTool, beforeResult);

    const afterResult = await callTool(addRteBlockTool, 
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_after-anchor rte block" }],
        position: { mode: "after", anchorContentKey: f.seededBlockKey },
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(afterResult.isError).toBeFalsy();
    const afterData = getToolOutput(addRteBlockTool, afterResult);

    const value = await getRteValue(f.pageId, f.propertyAlias);
    const markup = value!.markup!;
    const beforeIdx = markup.indexOf(`data-content-key="${beforeData.contentKey}"`);
    const seededIdx = markup.indexOf(`data-content-key="${f.seededBlockKey}"`);
    const afterIdx = markup.indexOf(`data-content-key="${afterData.contentKey}"`);
    expect(beforeIdx).toBeGreaterThanOrEqual(0);
    expect(afterIdx).toBeGreaterThan(seededIdx);
    expect(beforeIdx).toBeLessThan(seededIdx);
  }, 60000);

  it("rejects 'after' against an unknown anchor", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addRteBlockTool, 
      {
        id: f.pageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_unknown-anchor" }],
        position: { mode: "after", anchorContentKey: "00000000-0000-0000-0000-000000000099" },
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      },
      extra,
    );
    expect(result.isError).toBe(true);
  }, 30000);

  it("returns a friendly 404 for a stale/unknown contentTypeKey, naming it and pointing at inspect-blocks", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addRteBlockTool, {
      id: f.pageId,
      propertyAlias: f.propertyAlias,
      contentTypeKey: NON_EXISTENT_UUID,
      values: [{ alias: f.blockPropertyAlias, value: "_unknown-element-type" }],
      position: undefined,
      settingsTypeKey: undefined,
      settingsValues: undefined,
      culture: undefined,
      segment: undefined,
    }, extra);

    expect(result.isError).toBe(true);
    const problemDetails = JSON.parse(getResultText(result)) as { status?: unknown; title?: unknown; detail?: unknown };
    expect(problemDetails).toMatchObject({
      status: 404,
      title: "Element type not found",
    });
    expect(String(problemDetails.detail)).toContain(NON_EXISTENT_UUID);
    expect(String(problemDetails.detail)).toContain("inspect-blocks");
  }, 30000);

  it("rejects when targeted property is not a Rich Text with blocks", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addRteBlockTool, 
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

  it("adds first block to an RTE property that has no value yet (regression: empty property)", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    // Create a fresh page using the same doctype but WITHOUT seeding any RTE value.
    const freshPage = await new ContentBuilder()
      .withName("_Test add-rte-block empty-property regression")
      .withDocumentType(f.donorDocTypeId)
      .create();
    const freshPageId = freshPage.getId();

    try {
      const result = await callTool(addRteBlockTool, {
        id: freshPageId,
        propertyAlias: f.propertyAlias,
        contentTypeKey: f.elementTypeId,
        values: [{ alias: f.blockPropertyAlias, value: "_first block on empty rte" }],
        position: undefined,
        settingsTypeKey: undefined,
        settingsValues: undefined,
        culture: undefined,
        segment: undefined,
      }, extra);

      expect(result.isError).toBeFalsy();
      const data = getToolOutput(addRteBlockTool, result);
      expect(data.contentKey).toMatch(/^[0-9a-f-]{36}$/i);
      expect(data.id).toBe(freshPageId);

      // Verify the block tag landed in the markup
      const value = await getRteValue(freshPageId, f.propertyAlias);
      expect(value?.markup).toContain(`data-content-key="${data.contentKey}"`);
    } finally {
      await ContentTestHelper.cleanupById(freshPageId);
    }
  }, 60000);

  it("adds a block with values omitted (#440)", async () => {
    expect(fixture).not.toBeNull();
    const f = fixture!;

    const result = await callTool(addRteBlockTool, {
      id: f.pageId,
      propertyAlias: f.propertyAlias,
      contentTypeKey: f.elementTypeId,
    }, extra);

    expect(result.isError).toBeFalsy();
    const data = getToolOutput(addRteBlockTool, result);
    const value = await getRteValue(f.pageId, f.propertyAlias);
    expect(value?.markup).toContain(`data-content-key="${data.contentKey}"`);
  }, 60000);

  it.each([
    ["settingsValues: []", []],
    ["settingsValues omitted", undefined],
  ])("creates the block's settings empty when settingsTypeKey is given with %s", async (_label, settingsValues) => {
    const host = await createSettingsBlockHostFixture("_Test add-rte-block empty settings");
    expect(host).not.toBeNull();
    const h = host!;

    try {
      const result = await callTool(addRteBlockTool, {
        id: h.pageId,
        propertyAlias: h.rtePropertyAlias,
        contentTypeKey: h.elementTypeId,
        values: [{ alias: h.blockPropertyAlias, value: "_empty-settings content" }],
        settingsTypeKey: h.elementTypeId,
        settingsValues,
      }, extra);
      expect(result.isError).toBeFalsy();
      const contentKey = getToolOutput(addRteBlockTool, result).contentKey;

      // The back office creates a settings entry even when no setting is filled in.
      const { settingsKey, settings } = await getBlockSettingsEntry(h.pageId, h.rtePropertyAlias, contentKey);
      expect(typeof settingsKey).toBe("string");
      expect(settings).toBeDefined();
      expect(settings!.contentTypeKey).toBe(h.elementTypeId);
      expect(settings!.values ?? []).toEqual([]);
    } finally {
      await h.cleanup();
    }
  }, 120000);
});
