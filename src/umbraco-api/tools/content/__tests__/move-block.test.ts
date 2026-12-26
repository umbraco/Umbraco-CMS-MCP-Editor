/**
 * move-block Integration Tests
 *
 * Tests for the move-block PUT tool in the content collection.
 * Runs against a real Umbraco instance via the chained @umbraco-cms/mcp-dev MCP server.
 *
 * Each editor gets its own deterministic page with several blocks, built on the
 * provisioned block donors from `block-fixture.ts` (the fixtures are only used
 * for their doc type / element type; their own single-block pages are cleaned
 * up with them).
 *
 * Prerequisites:
 * - Running Umbraco instance with API user configured (see CLAUDE.md)
 * - Valid credentials in .env file
 */

import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  createSnapshotResult,
  extractChainedResult,
  ContentBuilder,
  ContentTestHelper,
} from "./setup.js";
import { getResultText } from "@umbraco-cms/mcp-server-sdk/testing";
import { mcpClientManager } from "../../../mcp-client.js";
import { callTool, type ToolArgs } from "../../../../testing/call-tool-with-validation.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { CmsTools } from "@umbraco-cms/mcp-dev/tool-types";
import { getToolOutput } from "../../../../testing/tool-output.js";
import moveBlockTool from "../put/move-block.js";
import inspectBlocksTool from "../get/inspect-blocks.js";
import {
  createBlockGridFixture,
  createBlockListFixture,
  createRteFixture,
  type BlockGridFixture,
  type BlockListFixture,
  type RteFixture,
} from "./helpers/block-fixture.js";

const KEY_A = "a1a1a1a1-0000-4000-8000-00000000000a";
const KEY_B = "b2b2b2b2-0000-4000-8000-00000000000b";
const KEY_C = "c3c3c3c3-0000-4000-8000-00000000000c";
const GRID_ROOT_KEY = "d4d4d4d4-0000-4000-8000-00000000000d";
const GRID_PARENT_KEY = "e5e5e5e5-0000-4000-8000-00000000000e";
const GRID_AREA_KEY = "f6f6f6f6-0000-4000-8000-00000000000f";
const UNKNOWN_KEY = "99999999-9999-4999-8999-999999999999";
const B_SETTINGS_KEY = "88888888-8888-4888-8888-888888888888";

const LABELS: Record<string, string> = {
  [KEY_A]: "Hero section",
  [KEY_B]: "Testimonials section",
  [KEY_C]: "Call to action",
  [GRID_ROOT_KEY]: "Grid root block",
  [GRID_PARENT_KEY]: "Grid parent block",
};

function blockEntry(key: string, elementTypeId: string, propertyAlias: string) {
  return {
    key,
    contentTypeKey: elementTypeId,
    values: [{ editorAlias: "Umbraco.TextBox", alias: propertyAlias, value: LABELS[key], culture: null, segment: null }],
  };
}

function expose(keys: string[]) {
  return keys.map((contentKey) => ({ contentKey, culture: null, segment: null }));
}

/** The stored layout of a BlockList / BlockGrid value, as these tests read it back. */
interface StoredLayoutItem {
  contentKey: string;
  settingsKey?: string;
  areas: Array<{ key: string; items: StoredLayoutItem[] }>;
}
type StoredBlockValue = { layout: Record<string, StoredLayoutItem[]> };
type StoredRteValue = { markup: string };

/** A move-block error result's ProblemDetails body. */
interface MoveProblem {
  title?: string;
  detail?: string;
  availableBlocks: Array<{ key: string; contentTypeKey: string }>;
}

type Extra = Parameters<typeof moveBlockTool.handler>[1];

async function getPropValue<T extends StoredBlockValue | StoredRteValue>(pageId: string, propertyAlias: string): Promise<T> {
  const doc: CmsTools["get-document-by-id"]["output"] = extractChainedResult(
    await mcpClientManager.callTool("cms", "get-document-by-id", { id: pageId }),
  );
  return ((doc.values ?? []).find((v) => v.alias === propertyAlias)?.value ?? null) as T;
}

async function move(extra: Extra, args: ToolArgs<Parameters<typeof moveBlockTool.handler>[0]>) {
  return callTool(moveBlockTool, args, extra);
}

function orderOf(result: CallToolResult): string[] {
  return getToolOutput(moveBlockTool, result).blockOrder.map((b) => b.contentKey);
}

/** The block order inspect-blocks reports for one property — what an agent
 * reads back to check its move (#407). */
async function inspectedOrder(extra: Extra, pageId: string, propertyAlias: string): Promise<string[]> {
  return (await inspectedBlocks(extra, pageId, propertyAlias)).map((b) => b.contentKey);
}

async function inspectedBlocks(extra: Extra, pageId: string, propertyAlias: string) {
  const result = await callTool(inspectBlocksTool, { id: pageId, propertyAlias }, extra);
  expect(result.isError).toBeFalsy();
  const [property] = getToolOutput(inspectBlocksTool, result).blockProperties;
  return property.blocks;
}

function problemOf(result: CallToolResult): MoveProblem {
  return JSON.parse(getResultText(result));
}

describe("move-block", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();
  let listFixture: BlockListFixture | null = null;
  let gridFixture: BlockGridFixture | null = null;
  let rteFixture: RteFixture | null = null;
  const pageIds: string[] = [];
  let listPageId: string;
  let gridPageId: string;
  let rtePageId: string;

  beforeAll(async () => {
    listFixture = await createBlockListFixture(extra, "_Test move-block BlockList fixture", { seedSettings: true });
    gridFixture = await createBlockGridFixture(extra, "_Test move-block BlockGrid fixture");
    rteFixture = await createRteFixture(extra, "_Test move-block RTE fixture");
    if (!listFixture || !gridFixture || !rteFixture) return;

    // BlockList: A, B (with settings), C
    const l = listFixture;
    const listPage = await new ContentBuilder()
      .withName("_Test move-block BlockList page")
      .withDocumentType(l.donorDocTypeId)
      .withValue(l.propertyAlias, {
        contentData: [KEY_A, KEY_B, KEY_C].map((k) => blockEntry(k, l.elementTypeId, l.blockPropertyAlias)),
        settingsData: [{
          key: B_SETTINGS_KEY,
          contentTypeKey: l.settings!.settingsElementTypeId,
          values: [{ alias: l.settings!.settingsPropertyAlias, value: "_settings of B", culture: null, segment: null }],
        }],
        layout: {
          "Umbraco.BlockList": [
            { contentKey: KEY_A },
            { contentKey: KEY_B, settingsKey: B_SETTINGS_KEY },
            { contentKey: KEY_C },
          ],
        },
        expose: expose([KEY_A, KEY_B, KEY_C]),
      })
      .create();
    listPageId = listPage.getId();
    pageIds.push(listPageId);

    // BlockGrid: root block R, then parent P whose area holds A, B
    const g = gridFixture;
    const gridKeys = [GRID_ROOT_KEY, GRID_PARENT_KEY, KEY_A, KEY_B];
    const gridPage = await new ContentBuilder()
      .withName("_Test move-block BlockGrid page")
      .withDocumentType(g.donorDocTypeId)
      .withValue(g.propertyAlias, {
        contentData: gridKeys.map((k) => blockEntry(k, g.elementTypeId, g.blockPropertyAlias)),
        settingsData: [],
        layout: {
          "Umbraco.BlockGrid": [
            { contentKey: GRID_ROOT_KEY, columnSpan: 12, rowSpan: 1, areas: [] },
            {
              contentKey: GRID_PARENT_KEY,
              columnSpan: 12,
              rowSpan: 1,
              areas: [{
                key: GRID_AREA_KEY,
                items: [
                  { contentKey: KEY_A, columnSpan: 12, rowSpan: 1, areas: [] },
                  { contentKey: KEY_B, columnSpan: 12, rowSpan: 1, areas: [] },
                ],
              }],
            },
          ],
        },
        expose: expose(gridKeys),
      })
      .create();
    gridPageId = gridPage.getId();
    pageIds.push(gridPageId);

    // RTE: intro paragraph, then blocks A, B
    const r = rteFixture;
    const rtePage = await new ContentBuilder()
      .withName("_Test move-block RTE page")
      .withDocumentType(r.donorDocTypeId)
      .withValue(r.propertyAlias, {
        markup: `<p>intro paragraph</p><umb-rte-block data-content-key="${KEY_A}"></umb-rte-block><umb-rte-block data-content-key="${KEY_B}"></umb-rte-block>`,
        blocks: {
          contentData: [KEY_A, KEY_B].map((k) => blockEntry(k, r.elementTypeId, r.blockPropertyAlias)),
          settingsData: [],
          layout: { "Umbraco.RichText": [{ contentKey: KEY_A }, { contentKey: KEY_B }] },
          expose: expose([KEY_A, KEY_B]),
        },
      })
      .create();
    rtePageId = rtePage.getId();
    pageIds.push(rtePageId);
  }, 180000);

  afterAll(async () => {
    for (const id of pageIds) await ContentTestHelper.cleanupById(id);
    if (listFixture) await listFixture.cleanup();
    if (gridFixture) await gridFixture.cleanup();
    if (rteFixture) await rteFixture.cleanup();
  }, 60000);

  describe("BlockList", () => {
    // These steps share one page and run in order; each asserts the full order.

    it("moves a block before another, reporting the new order with element type and label", async () => {
      expect(listPageId).toBeTruthy();
      const result = await move(extra, {
        id: listPageId,
        propertyAlias: listFixture!.propertyAlias,
        contentKey: KEY_C,
        position: "before",
        relativeToContentKey: KEY_B,
      });
      expect(result.isError).toBeFalsy();
      const data = getToolOutput(moveBlockTool, result);
      expect(data.moved).toBe(true);
      expect(data.blockOrder).toEqual([
        { contentKey: KEY_A, elementType: "_Audit block element", label: "Hero section" },
        { contentKey: KEY_C, elementType: "_Audit block element", label: "Call to action" },
        { contentKey: KEY_B, elementType: "_Audit block element", label: "Testimonials section" },
      ]);
      expect(createSnapshotResult(result, listPageId)).toMatchSnapshot();

      // Persisted, with B's settings still paired to it.
      const value = await getPropValue<StoredBlockValue>(listPageId, listFixture!.propertyAlias);
      const layout = value.layout["Umbraco.BlockList"];
      expect(layout.map((e) => e.contentKey)).toEqual([KEY_A, KEY_C, KEY_B]);
      expect(layout[2].settingsKey).toBe(B_SETTINGS_KEY);

      // inspect-blocks reads the same order back — not contentData's A, B, C (#407).
      expect(await inspectedOrder(extra, listPageId, listFixture!.propertyAlias)).toEqual([KEY_A, KEY_C, KEY_B]);
    }, 60000);

    it("moves a block after another", async () => {
      const result = await move(extra, {
        id: listPageId,
        propertyAlias: listFixture!.propertyAlias,
        contentKey: KEY_A,
        position: "after",
        relativeToContentKey: KEY_B,
      });
      expect(result.isError).toBeFalsy();
      expect(orderOf(result)).toEqual([KEY_C, KEY_B, KEY_A]);
    }, 60000);

    it("moves a block first", async () => {
      const result = await move(extra, { id: listPageId, propertyAlias: listFixture!.propertyAlias, contentKey: KEY_A, position: "first" });
      expect(result.isError).toBeFalsy();
      expect(orderOf(result)).toEqual([KEY_A, KEY_C, KEY_B]);
      expect(await inspectedOrder(extra, listPageId, listFixture!.propertyAlias)).toEqual([KEY_A, KEY_C, KEY_B]);
    }, 60000);

    it("moves a block last", async () => {
      const result = await move(extra, { id: listPageId, propertyAlias: listFixture!.propertyAlias, contentKey: KEY_C, position: "last" });
      expect(result.isError).toBeFalsy();
      expect(orderOf(result)).toEqual([KEY_A, KEY_B, KEY_C]);
    }, 60000);

    it("succeeds with moved: false when the block is already in place", async () => {
      const result = await move(extra, { id: listPageId, propertyAlias: listFixture!.propertyAlias, contentKey: KEY_C, position: "last" });
      expect(result.isError).toBeFalsy();
      const data = getToolOutput(moveBlockTool, result);
      expect(data.moved).toBe(false);
      expect(data.message).toContain("nothing changed");
      expect(orderOf(result)).toEqual([KEY_A, KEY_B, KEY_C]);
    }, 60000);

    it("returns the property's actual blocks for an unknown contentKey", async () => {
      const result = await move(extra, { id: listPageId, propertyAlias: listFixture!.propertyAlias, contentKey: UNKNOWN_KEY, position: "first" });
      expect(result.isError).toBe(true);
      const problem = problemOf(result);
      expect(problem.availableBlocks).toEqual([
        { key: KEY_A, contentTypeKey: listFixture!.elementTypeId },
        { key: KEY_B, contentTypeKey: listFixture!.elementTypeId },
        { key: KEY_C, contentTypeKey: listFixture!.elementTypeId },
      ]);
    }, 60000);

    it("returns the container's blocks for an unknown relativeToContentKey", async () => {
      const result = await move(extra, {
        id: listPageId,
        propertyAlias: listFixture!.propertyAlias,
        contentKey: KEY_A,
        position: "before",
        relativeToContentKey: UNKNOWN_KEY,
      });
      expect(result.isError).toBe(true);
      expect(problemOf(result).availableBlocks.map((b) => b.key)).toEqual([KEY_A, KEY_B, KEY_C]);
    }, 60000);

    it("rejects before/after without relativeToContentKey before calling the CMS", async () => {
      const result = await move(extra, { id: listPageId, propertyAlias: listFixture!.propertyAlias, contentKey: KEY_A, position: "after" });
      expect(result.isError).toBe(true);
      expect(getResultText(result)).toContain("relativeToContentKey is required");
    }, 60000);
  });

  describe("BlockGrid", () => {
    it("moves a block within its area and reports the area", async () => {
      expect(gridPageId).toBeTruthy();
      const result = await move(extra, {
        id: gridPageId,
        propertyAlias: gridFixture!.propertyAlias,
        contentKey: KEY_B,
        position: "before",
        relativeToContentKey: KEY_A,
      });
      expect(result.isError).toBeFalsy();
      const data = getToolOutput(moveBlockTool, result);
      expect(data.moved).toBe(true);
      expect(orderOf(result)).toEqual([KEY_B, KEY_A]);
      expect(data.blockOrder[0].label).toBe("Testimonials section");
      expect(data.parentContentKey).toBe(GRID_PARENT_KEY);
      expect(data.areaKey).toBe(GRID_AREA_KEY);

      const value = await getPropValue<StoredBlockValue>(gridPageId, gridFixture!.propertyAlias);
      const parent = value.layout["Umbraco.BlockGrid"].find((e) => e.contentKey === GRID_PARENT_KEY);
      expect(parent!.areas[0].items.map((i) => i.contentKey)).toEqual([KEY_B, KEY_A]);
      // Depth-first: root block, parent block, then the parent's area items.
      const inspected = await inspectedBlocks(extra, gridPageId, gridFixture!.propertyAlias);
      expect(inspected.map((b) => b.contentKey)).toEqual([GRID_ROOT_KEY, GRID_PARENT_KEY, KEY_B, KEY_A]);
      // Area blocks carry their place in the grid; root blocks carry neither field.
      expect(inspected.map((b) => [b.parentContentKey ?? null, b.areaKey ?? null])).toEqual([
        [null, null],
        [null, null],
        [GRID_PARENT_KEY, GRID_AREA_KEY],
        [GRID_PARENT_KEY, GRID_AREA_KEY],
      ]);
    }, 60000);

    it("overrides the CMS error's detail when moving a block next to one in another area", async () => {
      const result = await move(extra, {
        id: gridPageId,
        propertyAlias: gridFixture!.propertyAlias,
        contentKey: GRID_ROOT_KEY,
        position: "before",
        relativeToContentKey: KEY_A,
      });
      expect(result.isError).toBe(true);
      const problem = problemOf(result);
      expect(problem.title).toBe("Target in a different container");
      // mcp-dev 18.3.3 reworded this detail to tell the caller to retry with
      // target.parentContentKey/areaKey (it added cross-container moves at its
      // own level, umbraco/Umbraco-CMS-MCP-Dev#795) — advice move-block can't
      // act on, since it has no such inputs. enrichBlockNotFoundError
      // overrides this one error's detail rather than passing it through
      // verbatim, so the advice matches what this tool actually supports (#475).
      expect(problem.detail).not.toContain("parentContentKey");
      expect(problem.detail).toContain("This tool only moves a block within its own container");
      // The blocks the root block *can* be moved next to.
      expect(problem.availableBlocks.map((b) => b.key)).toEqual([GRID_ROOT_KEY, GRID_PARENT_KEY]);
    }, 60000);

    it("moves a block after another within its area", async () => {
      // Order is B, A after the first test.
      const result = await move(extra, {
        id: gridPageId,
        propertyAlias: gridFixture!.propertyAlias,
        contentKey: KEY_B,
        position: "after",
        relativeToContentKey: KEY_A,
      });
      expect(result.isError).toBeFalsy();
      const data = getToolOutput(moveBlockTool, result);
      expect(data.moved).toBe(true);
      expect(orderOf(result)).toEqual([KEY_A, KEY_B]);
      expect(data.areaKey).toBe(GRID_AREA_KEY);

      const value = await getPropValue<StoredBlockValue>(gridPageId, gridFixture!.propertyAlias);
      const parent = value.layout["Umbraco.BlockGrid"].find((e) => e.contentKey === GRID_PARENT_KEY);
      expect(parent!.areas[0].items.map((i) => i.contentKey)).toEqual([KEY_A, KEY_B]);
    }, 60000);

    it("moves a root-level block last among the root blocks, leaving the area alone", async () => {
      const result = await move(extra, { id: gridPageId, propertyAlias: gridFixture!.propertyAlias, contentKey: GRID_ROOT_KEY, position: "last" });
      expect(result.isError).toBeFalsy();
      expect(orderOf(result)).toEqual([GRID_PARENT_KEY, GRID_ROOT_KEY]);

      const value = await getPropValue<StoredBlockValue>(gridPageId, gridFixture!.propertyAlias);
      const root = value.layout["Umbraco.BlockGrid"];
      expect(root.map((e) => e.contentKey)).toEqual([GRID_PARENT_KEY, GRID_ROOT_KEY]);
      expect(root[0].areas[0].items.map((i) => i.contentKey)).toEqual([KEY_A, KEY_B]);
    }, 60000);
  });

  describe("RTE", () => {
    it("moves a block first in the markup", async () => {
      expect(rtePageId).toBeTruthy();
      const result = await move(extra, { id: rtePageId, propertyAlias: rteFixture!.propertyAlias, contentKey: KEY_B, position: "first" });
      expect(result.isError).toBeFalsy();
      const data = getToolOutput(moveBlockTool, result);
      expect(data.moved).toBe(true);
      expect(orderOf(result)).toEqual([KEY_B, KEY_A]);
      expect(data.blockOrder.map((b) => b.label)).toEqual(["Testimonials section", "Hero section"]);

      const value = await getPropValue<StoredRteValue>(rtePageId, rteFixture!.propertyAlias);
      expect(value.markup.indexOf(KEY_B)).toBeLessThan(value.markup.indexOf("intro paragraph"));
      expect(await inspectedOrder(extra, rtePageId, rteFixture!.propertyAlias)).toEqual([KEY_B, KEY_A]);
    }, 60000);

    it("moves a block after another in the markup", async () => {
      // Order is B, A after the first test.
      const result = await move(extra, {
        id: rtePageId,
        propertyAlias: rteFixture!.propertyAlias,
        contentKey: KEY_B,
        position: "after",
        relativeToContentKey: KEY_A,
      });
      expect(result.isError).toBeFalsy();
      expect(getToolOutput(moveBlockTool, result).moved).toBe(true);
      expect(orderOf(result)).toEqual([KEY_A, KEY_B]);

      const value = await getPropValue<StoredRteValue>(rtePageId, rteFixture!.propertyAlias);
      expect(value.markup.indexOf(KEY_A)).toBeLessThan(value.markup.indexOf(KEY_B));
    }, 60000);
  });
});
