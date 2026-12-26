/**
 * move-element-block Integration Tests
 *
 * Tests for the move-element-block PUT tool in the element collection.
 * Runs against a real Umbraco instance via the chained @umbraco-cms/mcp-dev MCP server.
 *
 * The element fixture seeds a BlockList with two blocks: the first with a
 * paired settings entry, the second without. A second element adds BlockGrid
 * and RTE properties: move-element-block chains to its own CMS tool, so
 * move-block's grid/RTE tests don't cover this path.
 *
 * Prerequisites:
 * - Running Umbraco instance with API user configured (see CLAUDE.md)
 * - Valid credentials in .env file
 */

import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  getResultText,
  createSnapshotResult,
  createElementBlockFixture,
  extractChainedResult,
  type ElementBlockFixture,
} from "./setup.js";
import moveElementBlockTool from "../put/move-element-block.js";
import inspectElementBlocksTool from "../get/inspect-element-blocks.js";
import { mcpClientManager } from "../../../mcp-client.js";
import { callTool, type ToolArgs } from "../../../../testing/call-tool-with-validation.js";
import type { CmsTools } from "@umbraco-cms/mcp-dev/tool-types";
import { getToolOutput } from "../../../../testing/tool-output.js";

const TEST_ELEMENT_NAME = "_Test Move Element Block";
const UNKNOWN_KEY = "99999999-9999-4999-8999-999999999999";

/** The stored layout of a BlockList / BlockGrid value, as these tests read it back. */
interface StoredLayoutItem {
  contentKey: string;
  settingsKey?: string;
  areas: Array<{ key: string; items: StoredLayoutItem[] }>;
}
type StoredBlockValue = { layout: Record<string, StoredLayoutItem[]> };
type StoredRteValue = { markup: string };

/** A move-element-block error result's ProblemDetails body. */
interface MoveProblem {
  title?: string;
  detail?: string;
  availableBlocks: Array<{ key: string; contentTypeKey: string }>;
}

type MoveArgs = Omit<ToolArgs<Parameters<typeof moveElementBlockTool.handler>[0]>, "id" | "propertyAlias">;

async function readLayout(fixture: ElementBlockFixture): Promise<StoredLayoutItem[]> {
  const element: CmsTools["get-element-by-id"]["output"] = extractChainedResult(
    await mcpClientManager.callTool("cms", "get-element-by-id", { id: fixture.elementId }),
  );
  const propValue = (element.values ?? []).find((v) => v.alias === fixture.propertyAlias)?.value as
    | Partial<StoredBlockValue>
    | undefined;
  return propValue?.layout?.["Umbraco.BlockList"] ?? [];
}

describe("move-element-block", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();
  let fixture: ElementBlockFixture;

  function move(args: MoveArgs) {
    return callTool(moveElementBlockTool, {
      id: fixture.elementId,
      propertyAlias: fixture.propertyAlias,
      ...args,
    }, extra);
  }

  beforeAll(async () => {
    fixture = await createElementBlockFixture(TEST_ELEMENT_NAME);
  }, 120000);

  afterAll(async () => {
    await fixture?.cleanup();
  }, 60000);

  // These steps share one element and run in order; each asserts the full order.

  it("moves a block first, reporting the new order with labels, and keeps settings paired", async () => {
    const result = await move({ contentKey: fixture.seededBlockNoSettingsKey, position: "first" });
    expect(result.isError).toBeFalsy();
    const data = getToolOutput(moveElementBlockTool, result);
    expect(data.moved).toBe(true);
    expect(data.blockOrder.map((b) => b.contentKey)).toEqual([fixture.seededBlockNoSettingsKey, fixture.seededBlockKey]);
    expect(data.blockOrder.map((b) => b.label)).toEqual([
      "_seeded element block value (no settings)",
      "_seeded element block value",
    ]);
    // The fixture's element type name carries a random suffix.
    expect(data.blockOrder[0].elementType).toMatch(/^_Test Block Element /);
    expect(createSnapshotResult({
      ...result,
      structuredContent: { ...data, blockOrder: data.blockOrder.map((b) => ({ ...b, elementType: "<element-type>" })) },
    }, fixture.elementId)).toMatchSnapshot();

    const layout = await readLayout(fixture);
    expect(layout.map((e) => e.contentKey)).toEqual([fixture.seededBlockNoSettingsKey, fixture.seededBlockKey]);
    expect(layout[1].settingsKey).toBe(fixture.seededSettingsKey);

    // inspect-element-blocks reads the moved order back, not contentData order (#407).
    const inspected = await callTool(inspectElementBlocksTool, { id: fixture.elementId, propertyAlias: fixture.propertyAlias }, extra);
    expect(inspected.isError).toBeFalsy();
    const [property] = getToolOutput(inspectElementBlocksTool, inspected).blockProperties;
    expect(property.blocks.map((b) => b.contentKey)).toEqual([fixture.seededBlockNoSettingsKey, fixture.seededBlockKey]);
    expect(property.blocks[1].settingsKey).toBe(fixture.seededSettingsKey);
  }, 60000);

  it("moves a block before another", async () => {
    const result = await move({
      contentKey: fixture.seededBlockKey,
      position: "before",
      relativeToContentKey: fixture.seededBlockNoSettingsKey,
    });
    expect(result.isError).toBeFalsy();
    const data = getToolOutput(moveElementBlockTool, result);
    expect(data.blockOrder.map((b) => b.contentKey)).toEqual([fixture.seededBlockKey, fixture.seededBlockNoSettingsKey]);
  }, 60000);

  it("succeeds with moved: false when the block is already in place", async () => {
    const result = await move({
      contentKey: fixture.seededBlockNoSettingsKey,
      position: "after",
      relativeToContentKey: fixture.seededBlockKey,
    });
    expect(result.isError).toBeFalsy();
    const data = getToolOutput(moveElementBlockTool, result);
    expect(data.moved).toBe(false);
    expect(data.message).toContain("nothing changed");
  }, 60000);

  it("returns the property's actual blocks for an unknown contentKey", async () => {
    const result = await move({ contentKey: UNKNOWN_KEY, position: "last" });
    expect(result.isError).toBe(true);
    const problem = JSON.parse(getResultText(result)) as MoveProblem;
    expect(problem.availableBlocks).toEqual([
      { key: fixture.seededBlockKey, contentTypeKey: fixture.blockElementTypeId },
      { key: fixture.seededBlockNoSettingsKey, contentTypeKey: fixture.blockElementTypeId },
    ]);
  }, 60000);

  it("rejects before/after without relativeToContentKey", async () => {
    const result = await move({ contentKey: fixture.seededBlockKey, position: "before" });
    expect(result.isError).toBe(true);
    expect(getResultText(result)).toContain("relativeToContentKey is required");
  }, 60000);

  describe("BlockGrid and RTE", () => {
    // A second element with BlockGrid (`pageGrid`) and RTE (`body`) properties,
    // since move-element-block is a different chained tool from
    // move-document-block and move-block's grid/RTE tests don't reach it.
    const GRID_ROOT_KEY = "d4d4d4d4-0000-4000-8000-00000000000d";
    const GRID_PARENT_KEY = "e5e5e5e5-0000-4000-8000-00000000000e";
    const GRID_AREA_KEY = "f6f6f6f6-0000-4000-8000-00000000000f";
    const GRID_A = "a1a1a1a1-0000-4000-8000-00000000000a";
    const GRID_B = "b2b2b2b2-0000-4000-8000-00000000000b";
    const RTE_A = "a7a7a7a7-0000-4000-8000-0000000000a7";
    const RTE_B = "b8b8b8b8-0000-4000-8000-0000000000b8";
    const LABELS: Record<string, string> = {
      [GRID_ROOT_KEY]: "Grid root block",
      [GRID_PARENT_KEY]: "Grid parent block",
      [GRID_A]: "Grid block A",
      [GRID_B]: "Grid block B",
      [RTE_A]: "RTE block A",
      [RTE_B]: "RTE block B",
    };

    let gridFixture: ElementBlockFixture;

    const entry = (key: string, typeId: string) => ({
      key,
      contentTypeKey: typeId,
      values: [{ editorAlias: "Umbraco.TextBox", alias: "title", value: LABELS[key], culture: null, segment: null }],
    });
    const expose = (keys: string[]) => keys.map((contentKey) => ({ contentKey, culture: null, segment: null }));

    function moveIn(propertyAlias: string, args: MoveArgs) {
      return callTool(moveElementBlockTool, {
        id: gridFixture.elementId,
        propertyAlias,
        ...args,
      }, extra);
    }

    async function readValue<T extends StoredBlockValue | StoredRteValue>(propertyAlias: string): Promise<T> {
      const element: CmsTools["get-element-by-id"]["output"] = extractChainedResult(
        await mcpClientManager.callTool("cms", "get-element-by-id", { id: gridFixture.elementId }),
      );
      return (element.values ?? []).find((v) => v.alias === propertyAlias)?.value as T;
    }

    beforeAll(async () => {
      gridFixture = await createElementBlockFixture(`${TEST_ELEMENT_NAME} Grid`, {
        withGridAndRte: {
          seed: (typeId) => {
            const gridKeys = [GRID_ROOT_KEY, GRID_PARENT_KEY, GRID_A, GRID_B];
            return {
              grid: {
                contentData: gridKeys.map((k) => entry(k, typeId)),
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
                          { contentKey: GRID_A, columnSpan: 12, rowSpan: 1, areas: [] },
                          { contentKey: GRID_B, columnSpan: 12, rowSpan: 1, areas: [] },
                        ],
                      }],
                    },
                  ],
                },
                expose: expose(gridKeys),
              },
              rte: {
                markup: `<p>intro paragraph</p><umb-rte-block data-content-key="${RTE_A}"></umb-rte-block><umb-rte-block data-content-key="${RTE_B}"></umb-rte-block>`,
                blocks: {
                  contentData: [RTE_A, RTE_B].map((k) => entry(k, typeId)),
                  settingsData: [],
                  layout: { "Umbraco.RichText": [{ contentKey: RTE_A }, { contentKey: RTE_B }] },
                  expose: expose([RTE_A, RTE_B]),
                },
              },
            };
          },
        },
      });
    }, 120000);

    afterAll(async () => {
      await gridFixture?.cleanup();
    }, 60000);

    it("moves a grid block last within its area and reports the area", async () => {
      const result = await moveIn(gridFixture.gridPropertyAlias!, { contentKey: GRID_A, position: "last" });
      expect(result.isError).toBeFalsy();
      const data = getToolOutput(moveElementBlockTool, result);
      expect(data.moved).toBe(true);
      expect(data.blockOrder.map((b) => b.contentKey)).toEqual([GRID_B, GRID_A]);
      expect(data.blockOrder.map((b) => b.label)).toEqual(["Grid block B", "Grid block A"]);
      expect(data.blockOrder[0].elementType).toMatch(/^_Test Block Element /);
      expect(data.parentContentKey).toBe(GRID_PARENT_KEY);
      expect(data.areaKey).toBe(GRID_AREA_KEY);

      const value = await readValue<StoredBlockValue>(gridFixture.gridPropertyAlias!);
      const parent = value.layout["Umbraco.BlockGrid"].find((e) => e.contentKey === GRID_PARENT_KEY);
      expect(parent!.areas[0].items.map((i) => i.contentKey)).toEqual([GRID_B, GRID_A]);

      // inspect-element-blocks reads the moved grid order back, depth-first (#407).
      const inspected = await callTool(inspectElementBlocksTool, { id: gridFixture.elementId, propertyAlias: gridFixture.gridPropertyAlias }, extra);
      expect(inspected.isError).toBeFalsy();
      const [gridProperty] = getToolOutput(inspectElementBlocksTool, inspected).blockProperties;
      expect(gridProperty.blocks.map((b) => b.contentKey)).toEqual([GRID_ROOT_KEY, GRID_PARENT_KEY, GRID_B, GRID_A]);
    }, 60000);

    it("overrides the CMS error's detail when moving a grid block next to one in another area", async () => {
      const result = await moveIn(gridFixture.gridPropertyAlias!, {
        contentKey: GRID_ROOT_KEY,
        position: "after",
        relativeToContentKey: GRID_A,
      });
      expect(result.isError).toBe(true);
      const problem = JSON.parse(getResultText(result)) as MoveProblem;
      expect(problem.title).toBe("Target in a different container");
      // mcp-dev 19.0.1's own detail tells the caller to retry with
      // target.parentContentKey/areaKey — move-element-block has no such
      // inputs either, so enrichBlockNotFoundError overrides this one error's
      // detail the same way it does for move-block (#475).
      expect(problem.detail).not.toContain("parentContentKey");
      expect(problem.detail).toContain("This tool only moves a block within its own container");
      expect(problem.availableBlocks).toEqual([
        { key: GRID_ROOT_KEY, contentTypeKey: gridFixture.blockElementTypeId },
        { key: GRID_PARENT_KEY, contentTypeKey: gridFixture.blockElementTypeId },
      ]);
    }, 60000);

    it("moves an RTE block before another in the markup", async () => {
      const result = await moveIn(gridFixture.rtePropertyAlias!, {
        contentKey: RTE_B,
        position: "before",
        relativeToContentKey: RTE_A,
      });
      expect(result.isError).toBeFalsy();
      const data = getToolOutput(moveElementBlockTool, result);
      expect(data.moved).toBe(true);
      expect(data.blockOrder.map((b) => b.contentKey)).toEqual([RTE_B, RTE_A]);
      expect(data.blockOrder.map((b) => b.label)).toEqual(["RTE block B", "RTE block A"]);

      const value = await readValue<StoredRteValue>(gridFixture.rtePropertyAlias!);
      expect(value.markup.indexOf(RTE_B)).toBeLessThan(value.markup.indexOf(RTE_A));
      // Before RTE_A, which followed the intro paragraph — so still after it.
      expect(value.markup.indexOf("intro paragraph")).toBeLessThan(value.markup.indexOf(RTE_B));

      // inspect-element-blocks reads the moved RTE markup order back (#407).
      const inspected = await callTool(inspectElementBlocksTool, { id: gridFixture.elementId, propertyAlias: gridFixture.rtePropertyAlias }, extra);
      expect(inspected.isError).toBeFalsy();
      const [rteProperty] = getToolOutput(inspectElementBlocksTool, inspected).blockProperties;
      expect(rteProperty.blocks.map((b) => b.contentKey)).toEqual([RTE_B, RTE_A]);
    }, 60000);
  });
});
