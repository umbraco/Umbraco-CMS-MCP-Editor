/**
 * search-elements Integration Tests
 *
 * Tests for the search-elements GET tool in the element collection.
 * Runs against a real Umbraco instance via the chained @umbraco-cms/mcp-dev MCP server.
 *
 * Prerequisites:
 * - Running Umbraco instance with API user configured (see CLAUDE.md)
 * - Valid credentials in .env file
 */

import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  ElementBuilder,
  ElementTestHelper,
} from "./setup.js";
import searchElementsTool from "../get/search-elements.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";
import { getToolOutput } from "../../../../testing/tool-output.js";
import { waitFor } from "../../../../testing/wait-for.js";

const TEST_ELEMENT_NAME = "_Test Search Elements Unique Xyzzy";

describe("search-elements", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();
  let element: ElementBuilder;

  beforeAll(async () => {
    element = await new ElementBuilder().withName(TEST_ELEMENT_NAME).create();
  }, 60000);

  afterAll(async () => {
    await ElementTestHelper.cleanup(element.getId());
    await element.cleanupElementType();
  }, 30000);

  it("should find the created element by name", async () => {
    // Indexing is async since Umbraco 19 — poll until the new element is searchable.
    const found = await waitFor(async () => {
      const result = await callTool(searchElementsTool, { query: TEST_ELEMENT_NAME }, extra);
      expect(result.isError).toBeFalsy();
      const data = getToolOutput(searchElementsTool, result);
      expect(Array.isArray(data.items)).toBe(true);
      return data.items.find((item) => item.id === element.getId());
    });
    expect(found).toMatchObject({ id: element.getId(), name: TEST_ELEMENT_NAME });
  }, 30000);

  it("should return an empty result for a query that matches nothing", async () => {
    const result = await callTool(
      searchElementsTool,
      { query: "_NoSuchElementNameShouldEverExist_9182736" },
      extra,
    );

    expect(result.isError).toBeFalsy();
    const data = getToolOutput(searchElementsTool, result);
    expect(data.items).toHaveLength(0);
  }, 30000);
});
