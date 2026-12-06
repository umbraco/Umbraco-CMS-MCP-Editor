/**
 * move-element-block Integration Tests
 *
 * Tests for the move-element-block PUT tool in the element collection.
 * Runs against a real Umbraco instance via the chained @umbraco-cms/mcp-dev MCP server.
 *
 * The element fixture seeds a BlockList with two blocks: the first with a
 * paired settings entry, the second without. The per-editor reordering logic
 * (BlockGrid areas, RTE markup) is shared with move-block in the chained CMS
 * tool, and is covered by move-block's own tests.
 *
 * Prerequisites:
 * - Running Umbraco instance with API user configured (see CLAUDE.md)
 * - Valid credentials in .env file
 */

import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  getStructuredContent,
  createSnapshotResult,
  createElementBlockFixture,
  extractChainedResult,
  type ElementBlockFixture,
} from "./setup.js";
import moveElementBlockTool from "../put/move-element-block.js";
import { mcpClientManager } from "../../../mcp-client.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";

const TEST_ELEMENT_NAME = "_Test Move Element Block";
const UNKNOWN_KEY = "99999999-9999-4999-8999-999999999999";

async function readLayout(fixture: ElementBlockFixture): Promise<any[]> {
  const element = extractChainedResult(
    await mcpClientManager.callTool("cms", "get-element-by-id", { id: fixture.elementId }),
  ) as any;
  const propValue = (element.values ?? []).find((v: any) => v.alias === fixture.propertyAlias)?.value;
  return propValue?.layout?.["Umbraco.BlockList"] ?? [];
}

describe("move-element-block", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();
  let fixture: ElementBlockFixture;

  function move(args: Record<string, unknown>) {
    return callTool(moveElementBlockTool, {
      id: fixture.elementId,
      propertyAlias: fixture.propertyAlias,
      culture: undefined,
      segment: undefined,
      relativeToContentKey: undefined,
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
    const data = getStructuredContent(result) as any;
    expect(data.moved).toBe(true);
    expect(data.blockOrder.map((b: any) => b.contentKey)).toEqual([fixture.seededBlockNoSettingsKey, fixture.seededBlockKey]);
    expect(data.blockOrder.map((b: any) => b.label)).toEqual([
      "_seeded element block value (no settings)",
      "_seeded element block value",
    ]);
    // The fixture's element type name carries a random suffix.
    expect(data.blockOrder[0].elementType).toMatch(/^_Test Block Element /);
    expect(createSnapshotResult({
      ...result,
      structuredContent: { ...data, blockOrder: data.blockOrder.map((b: any) => ({ ...b, elementType: "<element-type>" })) },
    }, fixture.elementId)).toMatchSnapshot();

    const layout = await readLayout(fixture);
    expect(layout.map((e: any) => e.contentKey)).toEqual([fixture.seededBlockNoSettingsKey, fixture.seededBlockKey]);
    expect(layout[1].settingsKey).toBe(fixture.seededSettingsKey);
  }, 60000);

  it("moves a block before another", async () => {
    const result = await move({
      contentKey: fixture.seededBlockKey,
      position: "before",
      relativeToContentKey: fixture.seededBlockNoSettingsKey,
    });
    expect(result.isError).toBeFalsy();
    const data = getStructuredContent(result) as any;
    expect(data.blockOrder.map((b: any) => b.contentKey)).toEqual([fixture.seededBlockKey, fixture.seededBlockNoSettingsKey]);
  }, 60000);

  it("succeeds with moved: false when the block is already in place", async () => {
    const result = await move({
      contentKey: fixture.seededBlockNoSettingsKey,
      position: "after",
      relativeToContentKey: fixture.seededBlockKey,
    });
    expect(result.isError).toBeFalsy();
    const data = getStructuredContent(result) as any;
    expect(data.moved).toBe(false);
    expect(data.message).toContain("nothing changed");
  }, 60000);

  it("returns the property's actual blocks for an unknown contentKey", async () => {
    const result = await move({ contentKey: UNKNOWN_KEY, position: "last" });
    expect(result.isError).toBe(true);
    const problem = JSON.parse(result.content[0].text);
    expect(problem.availableBlocks).toEqual([
      { key: fixture.seededBlockKey, contentTypeKey: fixture.blockElementTypeId },
      { key: fixture.seededBlockNoSettingsKey, contentTypeKey: fixture.blockElementTypeId },
    ]);
  }, 60000);

  it("rejects before/after without relativeToContentKey", async () => {
    const result = await move({ contentKey: fixture.seededBlockKey, position: "before" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("relativeToContentKey is required");
  }, 60000);
});
