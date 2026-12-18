import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
} from "./setup.js";
import { ContentBuilder } from "../../content/__tests__/helpers/content-builder.js";
import { ContentTestHelper } from "../../content/__tests__/helpers/content-test-helper.js";
import { initContentTestState } from "../../content/__tests__/setup.js";
import reportOrphanPagesTool from "../get/report-orphan-pages.js";
import { getToolOutput } from "../../../../testing/tool-output.js";

const TEST_PAGE_NAME = "_Test Report Orphan";

describe("report-orphan-pages", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();
  let createdId: string | undefined;

  beforeAll(async () => {
    const state = await initContentTestState(extra);
    const doc = await new ContentBuilder()
      .withName(TEST_PAGE_NAME)
      .withDocumentType(state.testDocumentTypeId)
      .withParent(state.testPageId)
      .create();
    createdId = doc.getId();
  }, 60000);

  afterAll(async () => {
    if (createdId) await ContentTestHelper.cleanupById(createdId);
  }, 120000);

  it("should return orphan pages report with scanned pages", async () => {
    const result = await reportOrphanPagesTool.handler(
      { parentId: undefined },
      extra,
    );

    expect(result.isError).toBeFalsy();
    const data = getToolOutput(reportOrphanPagesTool, result);
    expect(data).toBeDefined();
    expect(Array.isArray(data.items)).toBe(true);
    expect(data.scannedPages).toBeGreaterThan(0);
    expect(typeof data.total).toBe("number");
  }, 300000);
});
