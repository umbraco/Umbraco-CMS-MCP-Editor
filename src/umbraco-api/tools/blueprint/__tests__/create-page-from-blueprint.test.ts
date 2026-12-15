import { describe, it, expect, beforeAll, afterAll, afterEach } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  createSnapshotResult,
  getStructuredContent,
  extractChainedResult,
  BlueprintBuilder,
  NON_EXISTENT_UUID,
} from "./setup.js";
import { mcpClientManager } from "../../../mcp-client.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";
import createPageFromBlueprintTool from "../post/create-page-from-blueprint.js";
import { createBlockListFixture, type BlockListFixture } from "../../content/__tests__/helpers/block-fixture.js";
import { VariantPageFixture } from "../../content/__tests__/helpers/variant-page-fixture.js";
import { ContentTestHelper } from "../../content/__tests__/helpers/content-test-helper.js";

const SOURCE_PAGE_NAME = "_Test Blueprint Source";
const BLUEPRINT_NAME = "_Test Page From Blueprint";
const PAGE_NAME = "_Test Created From Blueprint";

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

async function getDocument(id: string): Promise<any> {
  const result = await mcpClientManager.callTool("cms", "get-document-by-id", { id });
  if (result.isError) throw new Error(`get-document-by-id failed: ${JSON.stringify(extractChainedResult(result))}`);
  return extractChainedResult(result);
}

/**
 * Make created-page data snapshot-stable. Each distinct UUID becomes `<uuid-N>`
 * in order of first appearance, so the snapshot still shows which layout entry
 * points at which content and settings entry, without depending on per-run
 * keys. `replacements` swaps instance-specific strings (cultures) for
 * placeholders.
 */
function normalize(value: unknown, replacements: Record<string, string> = {}): unknown {
  let json = JSON.stringify(value);
  for (const [from, to] of Object.entries(replacements)) json = json.split(from).join(to);
  const seen = new Map<string, string>();
  json = json.replace(UUID_PATTERN, (uuid) => {
    const key = uuid.toLowerCase();
    if (!seen.has(key)) seen.set(key, `<uuid-${seen.size + 1}>`);
    return seen.get(key)!;
  });
  return JSON.parse(json);
}

describe("create-page-from-blueprint", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();
  const createdPageIds: string[] = [];

  afterEach(async () => {
    while (createdPageIds.length) {
      await ContentTestHelper.cleanupById(createdPageIds.pop()!);
    }
  }, 30000);

  describe("blueprint with blocks and block settings", () => {
    let fixture: BlockListFixture;
    let blueprint: BlueprintBuilder;

    beforeAll(async () => {
      const created = await createBlockListFixture(extra, SOURCE_PAGE_NAME, { seedSettings: true });
      if (!created?.settings) throw new Error("Could not provision a BlockList page with block settings");
      fixture = created;
      blueprint = await new BlueprintBuilder().withName(BLUEPRINT_NAME).withSourcePage(fixture.pageId).create();
    }, 120000);

    afterAll(async () => {
      await blueprint?.delete();
      await fixture?.cleanup();
    }, 30000);

    it("creates a draft page carrying the blueprint's blocks and block settings", async () => {
      const result = await callTool(
        createPageFromBlueprintTool,
        { blueprintId: blueprint.getId(), name: PAGE_NAME },
        extra,
      );

      const data = getStructuredContent(result) as any;
      createdPageIds.push(data.id);

      const toolSnapshot = createSnapshotResult(result, data.id);
      toolSnapshot.structuredContent.blueprint.id = "<blueprint-id>";
      toolSnapshot.structuredContent.documentTypeId = "<document-type-id>";
      expect(toolSnapshot).toMatchSnapshot("tool result");

      const doc = await getDocument(data.id);
      expect(normalize({
        state: doc.variants[0].state,
        blocks: doc.values.find((v: any) => v.alias === fixture.propertyAlias),
      })).toMatchSnapshot("created page blocks");
    }, 60000);

    // Compares two pages against each other and the blueprint, which a
    // snapshot can't express (keys are normalized away), so this one asserts.
    it("gives each new page its own block keys", async () => {
      const first = getStructuredContent(
        await callTool(createPageFromBlueprintTool, { blueprintId: blueprint.getId(), name: PAGE_NAME }, extra),
      ) as any;
      createdPageIds.push(first.id);
      const second = getStructuredContent(
        await callTool(createPageFromBlueprintTool, { blueprintId: blueprint.getId(), name: PAGE_NAME }, extra),
      ) as any;
      createdPageIds.push(second.id);

      const keysOf = async (id: string) => {
        const value = (await getDocument(id)).values.find((v: any) => v.alias === fixture.propertyAlias)?.value;
        return [...value.contentData.map((b: any) => b.key), ...value.settingsData.map((b: any) => b.key)];
      };
      const firstKeys = await keysOf(first.id);
      const secondKeys = await keysOf(second.id);

      expect(firstKeys).toHaveLength(2);
      expect(firstKeys).not.toContain(fixture.seededBlockKey);
      expect(firstKeys).not.toContain(fixture.seededSettingsKey);
      expect(secondKeys.some((k: string) => firstKeys.includes(k))).toBe(false);
    }, 60000);

    it("rejects an override value whose alias is not on the blueprint's document type", async () => {
      const result = await callTool(
        createPageFromBlueprintTool,
        { blueprintId: blueprint.getId(), name: PAGE_NAME, values: [{ alias: "_notARealProperty", value: "x" }] },
        extra,
      );

      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("_notARealProperty");
    }, 30000);
  });

  describe("culture-variant blueprint", () => {
    const variantFixture = new VariantPageFixture();
    let propertyAlias: string;
    let defaultCulture: string;
    let secondaryCulture: string;
    let sourcePageId: string;
    let blueprint: BlueprintBuilder;
    let cultures: Record<string, string>;

    /** Snapshot the tool result and the created page's variants and values. */
    async function snapshotCreatedPage(result: any): Promise<void> {
      const data = getStructuredContent(result) as any;
      createdPageIds.push(data.id);

      const toolSnapshot = createSnapshotResult(result, data.id);
      toolSnapshot.structuredContent.blueprint.id = "<blueprint-id>";
      toolSnapshot.structuredContent.documentTypeId = "<document-type-id>";
      expect(normalize(toolSnapshot, cultures)).toMatchSnapshot("tool result");

      const doc = await getDocument(data.id);
      expect(normalize({
        variants: doc.variants.map((v: any) => ({ culture: v.culture, name: v.name, state: v.state })),
        values: doc.values
          .filter((v: any) => v.alias === propertyAlias)
          .map((v: any) => ({ alias: v.alias, culture: v.culture, value: v.value })),
      }, cultures)).toMatchSnapshot("created page");
    }

    beforeAll(async () => {
      const result = await variantFixture.create(extra);
      propertyAlias = result.propertyAlias;
      defaultCulture = result.defaultCulture;
      secondaryCulture = result.secondaryCulture;
      cultures = { [defaultCulture]: "<default-culture>", [secondaryCulture]: "<secondary-culture>" };

      const createResult = await mcpClientManager.callTool("cms", "create-document", {
        documentTypeId: result.documentTypeId,
        name: SOURCE_PAGE_NAME,
        cultures: [defaultCulture],
        values: [
          { alias: propertyAlias, value: "Blueprint title", culture: defaultCulture, segment: null, editorAlias: "Umbraco.TextBox" },
        ],
      });
      if (createResult.isError) throw new Error(`Failed to create variant source page: ${JSON.stringify(extractChainedResult(createResult))}`);
      sourcePageId = extractChainedResult(createResult).id;

      blueprint = await new BlueprintBuilder().withName(BLUEPRINT_NAME).withSourcePage(sourcePageId).create();
    }, 120000);

    afterAll(async () => {
      await blueprint?.delete();
      if (sourcePageId) await ContentTestHelper.cleanupById(sourcePageId);
      await variantFixture.cleanup();
    }, 60000);

    it("applies an override value on top of the blueprint's content", async () => {
      const result = await callTool(
        createPageFromBlueprintTool,
        { blueprintId: blueprint.getId(), name: PAGE_NAME, values: [{ alias: propertyAlias, value: "Overridden title" }] },
        extra,
      );

      await snapshotCreatedPage(result);
    }, 60000);

    it("uses the blueprint's content from its own culture when it has none in the requested culture", async () => {
      const result = await callTool(
        createPageFromBlueprintTool,
        { blueprintId: blueprint.getId(), name: PAGE_NAME, culture: secondaryCulture },
        extra,
      );

      await snapshotCreatedPage(result);
    }, 60000);
  });

  it("returns an error for a blueprint that does not exist", async () => {
    const result = await callTool(
      createPageFromBlueprintTool,
      { blueprintId: NON_EXISTENT_UUID, name: PAGE_NAME },
      extra,
    );

    expect(result.isError).toBe(true);
  }, 30000);
});
