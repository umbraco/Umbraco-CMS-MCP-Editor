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

  it("should list a page that is missing the requested culture", async () => {
    expect(secondaryCulture).toBeTruthy();

    const result = await callTool(listUntranslatedTool, { culture: secondaryCulture }, extra);

    expect(result.isError).toBeFalsy();
    const data = getToolOutput(listUntranslatedTool, result);
    const ours = data.items.find((item) => item.id === untranslatedPageId);
    expect(ours).toBeDefined();
    expect(ours!.availableCultures).toEqual([defaultCulture]);
    expect(ours!.availableCultures).not.toContain(secondaryCulture);
  }, 60000);

  it("should not list the page for a culture it already has", async () => {
    const result = await callTool(listUntranslatedTool, { culture: defaultCulture }, extra);

    expect(result.isError).toBeFalsy();
    const data = getToolOutput(listUntranslatedTool, result);
    expect(data.items.find((item) => item.id === untranslatedPageId)).toBeUndefined();
  }, 60000);
});
