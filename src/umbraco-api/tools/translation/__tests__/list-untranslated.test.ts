import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  initTranslationTestState,
} from "./setup.js";
import listUntranslatedTool from "../get/list-untranslated.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";
import { getToolOutput } from "../../../../testing/tool-output.js";
import { VariantDoctypeFixture } from "./helpers/variant-doctype-fixture.js";
import { ContentTestHelper } from "../../content/__tests__/helpers/content-test-helper.js";

describe("list-untranslated", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();
  let defaultCulture: string;
  let secondaryCulture: string;

  // A root-level page that exists only in the default culture, so it must be
  // reported as missing the secondary culture.
  const variantDocTypeFixture = new VariantDoctypeFixture();
  let untranslatedPageId: string | undefined;

  beforeAll(async () => {
    const state = await initTranslationTestState(extra);
    defaultCulture = state.defaultCulture;
    secondaryCulture = state.secondaryCulture;

    await variantDocTypeFixture.create();
    untranslatedPageId = await variantDocTypeFixture.createPage(
      `_test-list-untranslated-${Date.now()}`,
      defaultCulture,
    );
  }, 120000);

  afterAll(async () => {
    if (untranslatedPageId) await ContentTestHelper.cleanupById(untranslatedPageId);
    await variantDocTypeFixture.cleanup();
  }, 60000);

  /**
   * Find our page in the tool's results, following nextCursor. Every
   * root page that lacks the culture is listed (20 per page by default), so on
   * a site with leftover root pages ours can be past the first page.
   */
  async function findUntranslated(culture: string) {
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const result = await callTool(listUntranslatedTool, { culture, cursor }, extra);
      expect(result.isError).toBeFalsy();
      const data = getToolOutput(listUntranslatedTool, result);
      const hit = data.items.find((item) => item.id === untranslatedPageId);
      if (hit) return hit;
      // nextCursor is added by the cursor-pagination decorator, not the tool's own schema.
      const { nextCursor } = data as { nextCursor?: string | null };
      if (!nextCursor) return undefined;
      cursor = nextCursor;
    }
    return undefined;
  }

  it("should list a page that is missing the requested culture", async () => {
    expect(secondaryCulture).toBeTruthy();

    const ours = await findUntranslated(secondaryCulture);
    expect(ours).toBeDefined();
    expect(ours!.availableCultures).toEqual([defaultCulture]);
    expect(ours!.availableCultures).not.toContain(secondaryCulture);
  }, 60000);

  it("should not list the page for a culture it already has", async () => {
    expect(await findUntranslated(defaultCulture)).toBeUndefined();
  }, 60000);
});
