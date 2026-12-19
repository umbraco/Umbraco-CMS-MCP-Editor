/**
 * Unit tests for the shared block-inspector helper.
 *
 * These tests are pure — they do not hit the CMS, so they run without a live
 * Umbraco instance. They pin the value shapes that inspect-blocks (documents)
 * and inspect-element-blocks (Library elements) both depend on.
 */

import { describe, it, expect } from "@jest/globals";
import { createToolResultError } from "@umbraco-cms/mcp-server-sdk";
import {
  blockPropertyAliasSchema,
  classifyBlockUpdateResults,
  collectBlockProperties,
  collectLibraryBlocks,
  enrichBlockNotFoundError,
  extractBlocks,
  findSettingsKey,
  inDisplayOrder,
  isBlockListOrGridValue,
  isRteWithBlocks,
  layoutBlockOrder,
  rteMarkupBlockOrder,
} from "../block-inspector.js";

const CONTENT_KEY = "aaaaaaaa-1111-4111-8111-111111111111";
const SETTINGS_KEY = "bbbbbbbb-2222-4222-8222-222222222222";
const ELEMENT_TYPE_KEY = "cccccccc-3333-4333-8333-333333333333";
const OTHER_KEY = "dddddddd-4444-4444-8444-444444444444";

function blockEntry(key = CONTENT_KEY) {
  return {
    key,
    contentTypeKey: ELEMENT_TYPE_KEY,
    values: [{ alias: "title", value: "Hello", editorAlias: "Umbraco.TextBox" }],
  };
}

function blockListValue(layoutEntry: Record<string, unknown> = { contentKey: CONTENT_KEY }) {
  return {
    contentData: [blockEntry()],
    settingsData: [],
    layout: { "Umbraco.BlockList": [layoutEntry] },
    expose: [{ contentKey: CONTENT_KEY, culture: null, segment: null }],
  };
}

describe("block-inspector shape predicates", () => {
  it("recognises a BlockList/BlockGrid value by its contentData array", () => {
    expect(isBlockListOrGridValue(blockListValue())).toBe(true);
    expect(isBlockListOrGridValue({ markup: "<p>x</p>" })).toBe(false);
    expect(isBlockListOrGridValue(null)).toBe(false);
    expect(isBlockListOrGridValue("plain string")).toBe(false);
    expect(isBlockListOrGridValue([])).toBe(false);
  });

  it("recognises an RTE-with-blocks value by markup plus nested contentData", () => {
    expect(isRteWithBlocks({ markup: "<p>x</p>", blocks: blockListValue() })).toBe(true);
    // Markup with no blocks is a plain RTE, not a block-bearing property.
    expect(isRteWithBlocks({ markup: "<p>x</p>", blocks: null })).toBe(false);
    expect(isRteWithBlocks(blockListValue())).toBe(false);
  });
});

describe("extractBlocks", () => {
  it("flattens contentData into contentKey / contentTypeKey / properties", () => {
    expect(extractBlocks([blockEntry()])).toEqual([
      {
        contentKey: CONTENT_KEY,
        contentTypeKey: ELEMENT_TYPE_KEY,
        properties: [{ alias: "title", value: "Hello" }],
      },
    ]);
  });

  it("tolerates a malformed block entry rather than throwing", () => {
    expect(extractBlocks([{}])).toEqual([
      { contentKey: "", contentTypeKey: "", properties: [] },
    ]);
  });
});

describe("findSettingsKey", () => {
  it("returns the settings key paired with a block in a flat layout", () => {
    const value = blockListValue({ contentKey: CONTENT_KEY, settingsKey: SETTINGS_KEY });
    expect(findSettingsKey(value, CONTENT_KEY)).toBe(SETTINGS_KEY);
  });

  it("returns undefined when the block has no settings entry", () => {
    expect(findSettingsKey(blockListValue(), CONTENT_KEY)).toBeUndefined();
    expect(findSettingsKey(blockListValue({ contentKey: CONTENT_KEY, settingsKey: "" }), CONTENT_KEY)).toBeUndefined();
  });

  it("returns undefined for an unknown block key or a value with no layout", () => {
    expect(findSettingsKey(blockListValue(), "unknown-key")).toBeUndefined();
    expect(findSettingsKey({ contentData: [] }, CONTENT_KEY)).toBeUndefined();
    expect(findSettingsKey(null, CONTENT_KEY)).toBeUndefined();
  });

  it("finds a block nested inside a BlockGrid area", () => {
    const value = {
      contentData: [blockEntry()],
      layout: {
        "Umbraco.BlockGrid": [
          {
            contentKey: "dddddddd-4444-4444-8444-444444444444",
            areas: [
              { key: "area-1", items: [{ contentKey: CONTENT_KEY, settingsKey: SETTINGS_KEY }] },
            ],
          },
        ],
      },
    };
    expect(findSettingsKey(value, CONTENT_KEY)).toBe(SETTINGS_KEY);
  });
});

describe("collectBlockProperties", () => {
  it("returns only block-bearing properties, with the settings key attached", () => {
    const result = collectBlockProperties([
      { alias: "title", editorAlias: "Umbraco.TextBox", value: "not a block" },
      {
        alias: "mainContent",
        editorAlias: "Umbraco.BlockList",
        value: blockListValue({ contentKey: CONTENT_KEY, settingsKey: SETTINGS_KEY }),
      },
    ]);

    expect(result).toEqual([
      {
        propertyAlias: "mainContent",
        editorAlias: "Umbraco.BlockList",
        blocks: [
          {
            contentKey: CONTENT_KEY,
            contentTypeKey: ELEMENT_TYPE_KEY,
            settingsKey: SETTINGS_KEY,
            properties: [{ alias: "title", value: "Hello" }],
          },
        ],
      },
    ]);
  });

  it("omits settingsKey entirely when the block has no settings", () => {
    const [property] = collectBlockProperties([
      { alias: "mainContent", editorAlias: "Umbraco.BlockList", value: blockListValue() },
    ]);
    expect(property.blocks[0]).not.toHaveProperty("settingsKey");
  });

  it("reports RTE-with-blocks as Umbraco.RichText and reads the nested container", () => {
    const result = collectBlockProperties([
      {
        alias: "body",
        value: {
          markup: `<umb-rte-block data-content-key="${CONTENT_KEY}"></umb-rte-block>`,
          blocks: blockListValue({ contentKey: CONTENT_KEY, settingsKey: SETTINGS_KEY }),
        },
      },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].editorAlias).toBe("Umbraco.RichText");
    expect(result[0].blocks[0].contentKey).toBe(CONTENT_KEY);
    expect(result[0].blocks[0].settingsKey).toBe(SETTINGS_KEY);
  });

  it("returns the paired settings entry's values as settings (#457)", () => {
    const value = {
      ...blockListValue({ contentKey: CONTENT_KEY, settingsKey: SETTINGS_KEY }),
      settingsData: [
        { key: SETTINGS_KEY, contentTypeKey: ELEMENT_TYPE_KEY, values: [{ alias: "hide", value: true }, { alias: "theme", value: "dark" }] },
      ],
    };
    const [property] = collectBlockProperties([{ alias: "mainContent", editorAlias: "Umbraco.BlockList", value }]);
    expect(property.blocks[0].settingsKey).toBe(SETTINGS_KEY);
    expect(property.blocks[0].settings).toEqual([{ alias: "hide", value: true }, { alias: "theme", value: "dark" }]);
  });

  it("returns settings for a BlockGrid block inside an area", () => {
    const value = {
      contentData: [blockEntry(), blockEntry(OTHER_KEY)],
      settingsData: [{ key: SETTINGS_KEY, contentTypeKey: ELEMENT_TYPE_KEY, values: [{ alias: "hide", value: false }] }],
      layout: {
        "Umbraco.BlockGrid": [
          { contentKey: CONTENT_KEY, areas: [{ key: "area-1", items: [{ contentKey: OTHER_KEY, settingsKey: SETTINGS_KEY }] }] },
        ],
      },
    };
    const [property] = collectBlockProperties([{ alias: "grid", editorAlias: "Umbraco.BlockGrid", value }]);
    const nested = property.blocks.find((b) => b.contentKey === OTHER_KEY);
    expect(nested?.settings).toEqual([{ alias: "hide", value: false }]);
    expect(property.blocks.find((b) => b.contentKey === CONTENT_KEY)).not.toHaveProperty("settings");
  });

  it("keeps settingsKey but omits settings when the settings entry is missing", () => {
    const [property] = collectBlockProperties([
      { alias: "mainContent", editorAlias: "Umbraco.BlockList", value: blockListValue({ contentKey: CONTENT_KEY, settingsKey: SETTINGS_KEY }) },
    ]);
    expect(property.blocks[0].settingsKey).toBe(SETTINGS_KEY);
    expect(property.blocks[0]).not.toHaveProperty("settings");
  });

  it("narrows to a single property when propertyAlias is supplied", () => {
    const values = [
      { alias: "mainContent", editorAlias: "Umbraco.BlockList", value: blockListValue() },
      { alias: "sidebar", editorAlias: "Umbraco.BlockList", value: blockListValue() },
    ];
    expect(collectBlockProperties(values, "sidebar")).toHaveLength(1);
    expect(collectBlockProperties(values, "sidebar")[0].propertyAlias).toBe("sidebar");
    expect(collectBlockProperties(values, "nope")).toEqual([]);
  });
});

describe("display order (#407)", () => {
  const KEY_A = "a1a1a1a1-0000-4000-8000-00000000000a";
  const KEY_B = "b2b2b2b2-0000-4000-8000-00000000000b";
  const KEY_C = "c3c3c3c3-0000-4000-8000-00000000000c";
  const KEY_P = "d4d4d4d4-0000-4000-8000-00000000000d";

  const keysOf = (blocks: Array<{ contentKey: string }>) => blocks.map((b) => b.contentKey);

  it("orders BlockList blocks by layout, not contentData (after a move-block)", () => {
    // The exact shape from the issue: move-block put C first in layout only.
    const [property] = collectBlockProperties([{
      alias: "mainContent",
      editorAlias: "Umbraco.BlockList",
      value: {
        contentData: [blockEntry(KEY_A), blockEntry(KEY_B), blockEntry(KEY_C)],
        settingsData: [],
        layout: { "Umbraco.BlockList": [{ contentKey: KEY_C }, { contentKey: KEY_A, settingsKey: SETTINGS_KEY }, { contentKey: KEY_B }] },
        expose: [],
      },
    }]);
    expect(keysOf(property.blocks)).toEqual([KEY_C, KEY_A, KEY_B]);
    expect(property.blocks[1].settingsKey).toBe(SETTINGS_KEY);
    expect(property.blocks.some((b) => b.orphaned)).toBe(false);
  });

  it("walks BlockGrid layout depth-first: each block, then the blocks in its areas", () => {
    const value = {
      contentData: [blockEntry(KEY_A), blockEntry(KEY_B), blockEntry(KEY_C), blockEntry(KEY_P)],
      settingsData: [],
      layout: {
        "Umbraco.BlockGrid": [
          { contentKey: KEY_P, areas: [{ key: "area-1", items: [{ contentKey: KEY_B, areas: [] }, { contentKey: KEY_A, areas: [] }] }] },
          { contentKey: KEY_C, areas: [] },
        ],
      },
      expose: [],
    };
    expect(layoutBlockOrder(value)).toEqual([KEY_P, KEY_B, KEY_A, KEY_C]);
    const [property] = collectBlockProperties([{ alias: "grid", editorAlias: "Umbraco.BlockGrid", value }]);
    expect(keysOf(property.blocks)).toEqual([KEY_P, KEY_B, KEY_A, KEY_C]);
  });

  it("orders RTE blocks by their position in the markup", () => {
    const markup = `<umb-rte-block data-content-key="${KEY_B}"><!--Umbraco-Block--></umb-rte-block>`
      + `<p>text <umb-rte-block-inline data-content-key='${KEY_A}'></umb-rte-block-inline></p>`;
    expect(rteMarkupBlockOrder(markup)).toEqual([KEY_B, KEY_A]);
    const [property] = collectBlockProperties([{
      alias: "body",
      value: {
        markup,
        blocks: {
          contentData: [blockEntry(KEY_A), blockEntry(KEY_B)],
          settingsData: [],
          // The RTE layout can disagree with the markup; the markup is what renders.
          layout: { "Umbraco.RichText": [{ contentKey: KEY_A }, { contentKey: KEY_B }] },
          expose: [],
        },
      },
    }]);
    expect(keysOf(property.blocks)).toEqual([KEY_B, KEY_A]);
  });

  it("lists contentData entries with no layout entry last, marked orphaned, instead of dropping them", () => {
    const [property] = collectBlockProperties([{
      alias: "mainContent",
      editorAlias: "Umbraco.BlockList",
      value: {
        contentData: [blockEntry(KEY_A), blockEntry(KEY_B), blockEntry(KEY_C)],
        settingsData: [],
        layout: { "Umbraco.BlockList": [{ contentKey: KEY_C }, { contentKey: KEY_A }] },
        expose: [],
      },
    }]);
    expect(keysOf(property.blocks)).toEqual([KEY_C, KEY_A, KEY_B]);
    expect(property.blocks[0]).not.toHaveProperty("orphaned");
    expect(property.blocks[2].orphaned).toBe(true);
  });

  it("skips layout keys with no content and duplicate layout keys", () => {
    const blocks = [blockEntry(KEY_A), blockEntry(KEY_B)].map((b) => ({
      contentKey: b.key, contentTypeKey: b.contentTypeKey, properties: [],
    }));
    expect(keysOf(inDisplayOrder(blocks, [KEY_B, "missing", KEY_B, KEY_A]))).toEqual([KEY_B, KEY_A]);
  });

  it("keeps contentData order when the value has no layout at all", () => {
    const blocks = [{ contentKey: KEY_B, contentTypeKey: "", properties: [] }, { contentKey: KEY_A, contentTypeKey: "", properties: [] }];
    expect(layoutBlockOrder({ contentData: [] })).toBeNull();
    expect(inDisplayOrder(blocks, null)).toBe(blocks);
  });

  it("gives BlockGrid area blocks their parentContentKey and areaKey, and root blocks neither", () => {
    const value = {
      contentData: [blockEntry(KEY_A), blockEntry(KEY_B), blockEntry(KEY_C), blockEntry(KEY_P)],
      settingsData: [],
      layout: {
        "Umbraco.BlockGrid": [
          { contentKey: KEY_P, areas: [
            { key: "area-1", items: [{ contentKey: KEY_B, areas: [{ key: "area-2", items: [{ contentKey: KEY_A }] }] }] },
          ] },
          { contentKey: KEY_C, areas: [] },
        ],
      },
      expose: [],
    };
    const [property] = collectBlockProperties([{ alias: "grid", editorAlias: "Umbraco.BlockGrid", value }]);
    const place = (b: { contentKey: string; parentContentKey?: string; areaKey?: string }) =>
      [b.contentKey, b.parentContentKey, b.areaKey];
    expect(property.blocks.map(place)).toEqual([
      [KEY_P, undefined, undefined],
      [KEY_B, KEY_P, "area-1"],
      [KEY_A, KEY_B, "area-2"],
      [KEY_C, undefined, undefined],
    ]);
    expect(property.blocks[0]).not.toHaveProperty("parentContentKey");
    expect(property.blocks[0]).not.toHaveProperty("areaKey");
  });

  it("walks a BlockGrid nested MAX_BLOCK_WALK_DEPTH (20) levels deep in full — areas + items count as one level", () => {
    // Each level is one block holding the next in one area: 20 levels below the root block.
    const keys = Array.from({ length: 21 }, (_, i) => `0000${String(i).padStart(4, "0")}-0000-4000-8000-000000000000`);
    let entry: Record<string, unknown> = { contentKey: keys[20], areas: [] };
    for (let i = 19; i >= 0; i--) entry = { contentKey: keys[i], areas: [{ key: `area-${i}`, items: [entry] }] };
    const value = {
      contentData: keys.map((k) => blockEntry(k)),
      settingsData: [],
      layout: { "Umbraco.BlockGrid": [entry] },
      expose: [],
    };
    const [property] = collectBlockProperties([{ alias: "grid", editorAlias: "Umbraco.BlockGrid", value }]);
    expect(keysOf(property.blocks)).toEqual(keys);
    expect(property.blocks.some((b) => b.orphaned)).toBe(false);
  });

  it("still caps a layout nested through bare arrays", () => {
    let nested: unknown = [{ contentKey: KEY_A }];
    for (let i = 0; i < 50; i++) nested = [nested];
    expect(layoutBlockOrder({ layout: { "Umbraco.BlockGrid": nested } })).toEqual([]);
  });

  it("marks earlier copies of a repeated contentData key duplicate, keeping the last (as Umbraco renders it)", () => {
    const first = { ...blockEntry(KEY_A), values: [{ alias: "title", value: "old" }] };
    const last = { ...blockEntry(KEY_A), values: [{ alias: "title", value: "new" }] };
    const [property] = collectBlockProperties([{
      alias: "mainContent",
      editorAlias: "Umbraco.BlockList",
      value: {
        contentData: [first, blockEntry(KEY_B), last],
        settingsData: [],
        layout: { "Umbraco.BlockList": [{ contentKey: KEY_A, settingsKey: SETTINGS_KEY }, { contentKey: KEY_B }] },
        expose: [],
      },
    }]);
    expect(keysOf(property.blocks)).toEqual([KEY_A, KEY_B, KEY_A]);
    expect(property.blocks[0].properties[0].value).toBe("new");
    expect(property.blocks[0].settingsKey).toBe(SETTINGS_KEY);
    expect(property.blocks[2]).toMatchObject({ duplicate: true, properties: [{ alias: "title", value: "old" }] });
    expect(property.blocks[2]).not.toHaveProperty("orphaned");
    expect(property.blocks[2]).not.toHaveProperty("settingsKey");
  });

  it("marks every RTE block orphaned when the markup places none of them (they don't render)", () => {
    const [property] = collectBlockProperties([{
      alias: "body",
      value: {
        markup: "<p>No blocks left in the text.</p>",
        blocks: {
          contentData: [blockEntry(KEY_A), blockEntry(KEY_B)],
          settingsData: [],
          layout: { "Umbraco.RichText": [{ contentKey: KEY_A }, { contentKey: KEY_B }] },
          expose: [],
        },
      },
    }]);
    expect(keysOf(property.blocks)).toEqual([KEY_A, KEY_B]);
    expect(property.blocks.every((b) => b.orphaned === true)).toBe(true);
  });

  it("orders local blocks around a Library-linked entry without listing or orphaning it (v19)", () => {
    // A Library entry has no contentData — its contentKey is the Element id.
    const ELEMENT_ID = "e1e1e1e1-0000-4000-8000-0000000000e1";
    const [property] = collectBlockProperties([{
      alias: "mainContent",
      editorAlias: "Umbraco.BlockList",
      value: {
        contentData: [blockEntry(KEY_A), blockEntry(KEY_B)],
        settingsData: [],
        layout: { "Umbraco.BlockList": [
          { contentKey: KEY_B },
          { contentKey: ELEMENT_ID, key: "layout-1", isExternalContent: true },
          { contentKey: KEY_A },
        ] },
        expose: [],
      },
    }]);
    expect(keysOf(property.blocks)).toEqual([KEY_B, KEY_A]);
    expect(property.blocks.some((b) => b.orphaned || b.duplicate)).toBe(false);
    expect(property.libraryBlocks).toEqual([{ elementId: ELEMENT_ID, layoutKey: "layout-1" }]);
  });
});

describe("enrichBlockNotFoundError", () => {
  const SETTINGS_TYPE_KEY = "dddddddd-5555-4555-8555-555555555555";
  const NESTED_CONTENT_KEY = "eeeeeeee-6666-4666-8666-666666666666";
  const NESTED_TYPE_KEY = "ffffffff-7777-4777-8777-777777777777";

  const values = [{ alias: "mainContent", value: blockListValue({ contentKey: CONTENT_KEY }) }];

  function blocksNotFoundError(availableBlocks: unknown[]) {
    return createToolResultError({
      type: "Error",
      title: "Blocks not found",
      status: 404,
      availableBlocks,
    });
  }

  it("returns the error unchanged when it isn't the \"Blocks not found\" shape", () => {
    // No `availableBlocks` array at all — e.g. a plain "Property not found" error.
    const errorResult = createToolResultError({ type: "Error", title: "Property not found", status: 404 });
    expect(enrichBlockNotFoundError(errorResult, values)).toBe(errorResult);
  });

  it("sets contentTypeKey to null when an availableBlocks entry's key matches no known block", () => {
    const errorResult = blocksNotFoundError([{ key: "unknown-key", type: "content", path: "x" }]);
    const result = enrichBlockNotFoundError(errorResult, values);
    const problem = JSON.parse(result.content[0].text as string);
    expect(problem.availableBlocks).toEqual([
      { key: "unknown-key", type: "content", path: "x", contentTypeKey: null },
    ]);
  });

  it("passes a malformed availableBlocks entry through unchanged", () => {
    // Not an object, or an object missing a string `key` — the function's own
    // `typeof (b as {key}).key === "string"` guard should leave these as-is.
    const malformed = ["a string entry", 42, null, { type: "content" }, { key: 123 }];
    const errorResult = blocksNotFoundError(malformed);
    const result = enrichBlockNotFoundError(errorResult, values);
    const problem = JSON.parse(result.content[0].text as string);
    expect(problem.availableBlocks).toEqual(malformed);
  });

  it("merges the matching block's contentTypeKey on the happy path", () => {
    const errorResult = blocksNotFoundError([{ key: CONTENT_KEY, type: "content", path: "mainContent" }]);
    const result = enrichBlockNotFoundError(errorResult, values, { propertyAlias: "mainContent" });
    const problem = JSON.parse(result.content[0].text as string);
    expect(problem.availableBlocks).toEqual([
      { key: CONTENT_KEY, type: "content", path: "mainContent", contentTypeKey: ELEMENT_TYPE_KEY },
    ]);
  });

  it.each(["availableContentKeys", "blocksInSameContainer"])(
    "builds availableBlocks from a move tool's bare %s key list, keeping the original field",
    (field) => {
      const errorResult = createToolResultError({
        type: "Error",
        title: "Block not found",
        status: 400,
        [field]: [CONTENT_KEY, "unknown-key"],
      });
      const result = enrichBlockNotFoundError(errorResult, values, { propertyAlias: "mainContent" });
      const problem = JSON.parse(result.content[0].text as string);
      expect(problem.availableBlocks).toEqual([
        { key: CONTENT_KEY, contentTypeKey: ELEMENT_TYPE_KEY },
        { key: "unknown-key", contentTypeKey: null },
      ]);
      expect(problem[field]).toEqual([CONTENT_KEY, "unknown-key"]);
    },
  );

  it("resolves a settings entry's contentTypeKey from settingsData", () => {
    const withSettings = [{
      alias: "mainContent",
      value: {
        contentData: [blockEntry()],
        settingsData: [{ key: SETTINGS_KEY, contentTypeKey: SETTINGS_TYPE_KEY, values: [] }],
        layout: { "Umbraco.BlockList": [{ contentKey: CONTENT_KEY, settingsKey: SETTINGS_KEY }] },
        expose: [{ contentKey: CONTENT_KEY, culture: null, segment: null }],
      },
    }];
    const errorResult = blocksNotFoundError([{ key: SETTINGS_KEY, type: "settings", path: "mainContent" }]);
    const result = enrichBlockNotFoundError(errorResult, withSettings, { propertyAlias: "mainContent" });
    const problem = JSON.parse(result.content[0].text as string);
    expect(problem.availableBlocks).toEqual([
      { key: SETTINGS_KEY, type: "settings", path: "mainContent", contentTypeKey: SETTINGS_TYPE_KEY },
    ]);
  });

  it("resolves a block-in-block's contentTypeKey by walking nested block values", () => {
    const withNestedBlock = [{
      alias: "mainContent",
      value: {
        contentData: [{
          key: CONTENT_KEY,
          contentTypeKey: ELEMENT_TYPE_KEY,
          values: [{
            alias: "innerBlocks",
            value: {
              contentData: [{ key: NESTED_CONTENT_KEY, contentTypeKey: NESTED_TYPE_KEY, values: [] }],
              settingsData: [],
              layout: { "Umbraco.BlockList": [{ contentKey: NESTED_CONTENT_KEY }] },
              expose: [],
            },
          }],
        }],
        settingsData: [],
        layout: { "Umbraco.BlockList": [{ contentKey: CONTENT_KEY }] },
        expose: [{ contentKey: CONTENT_KEY, culture: null, segment: null }],
      },
    }];
    const errorResult = blocksNotFoundError([{ key: NESTED_CONTENT_KEY, type: "content", path: "mainContent" }]);
    const result = enrichBlockNotFoundError(errorResult, withNestedBlock, { propertyAlias: "mainContent" });
    const problem = JSON.parse(result.content[0].text as string);
    expect(problem.availableBlocks).toEqual([
      { key: NESTED_CONTENT_KEY, type: "content", path: "mainContent", contentTypeKey: NESTED_TYPE_KEY },
    ]);
  });

  it("caps the enriched list and notes how many entries were omitted", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ key: `k${i}`, type: "content", path: "x" }));
    const errorResult = blocksNotFoundError(many);
    const result = enrichBlockNotFoundError(errorResult, values);
    const problem = JSON.parse(result.content[0].text as string);
    expect(problem.availableBlocks).toHaveLength(50);
    expect(problem.availableBlocksNote).toContain("50 of 60");
  });

  it("passes through an optional note", () => {
    const errorResult = blocksNotFoundError([{ key: CONTENT_KEY, type: "content", path: "mainContent" }]);
    const result = enrichBlockNotFoundError(errorResult, values, { propertyAlias: "mainContent", note: "test note" });
    const problem = JSON.parse(result.content[0].text as string);
    expect(problem.note).toBe("test note");
  });

  it("stops recursing past the block-in-block depth cap rather than walking indefinitely", () => {
    // Builds a block nested inside a block nested inside a block, 26 levels
    // deep — well past MAX_BLOCK_WALK_DEPTH (20) — to pin that the walk bails
    // out rather than resolving arbitrarily deep nesting (or, on a malicious
    // document, spending unbounded CPU on it).
    function buildChain(level: number): unknown {
      const inner = level < 25 ? buildChain(level + 1) : null;
      return {
        contentData: [{
          key: `chain-${level}`,
          contentTypeKey: `type-${level}`,
          values: inner ? [{ alias: "innerBlocks", value: inner }] : [],
        }],
        settingsData: [],
        layout: { "Umbraco.BlockList": [{ contentKey: `chain-${level}` }] },
        expose: [],
      };
    }
    const chainValues = [{ alias: "mainContent", value: buildChain(0) }];
    const errorResult = blocksNotFoundError([
      { key: "chain-20", type: "content", path: "mainContent" },
      { key: "chain-21", type: "content", path: "mainContent" },
    ]);
    const result = enrichBlockNotFoundError(errorResult, chainValues, { propertyAlias: "mainContent" });
    const problem = JSON.parse(result.content[0].text as string) as {
      availableBlocks: Array<{ key: string; contentTypeKey: string | null }>;
    };
    const byKey = Object.fromEntries(problem.availableBlocks.map((b) => [b.key, b.contentTypeKey]));
    expect(byKey["chain-20"]).toBe("type-20");
    expect(byKey["chain-21"]).toBeNull();
  });
});

describe("classifyBlockUpdateResults", () => {
  it("classifies a fully successful result as clean", () => {
    const result = classifyBlockUpdateResults(
      [{ success: true, message: "Updated 2 properties", updatedCount: 2 }],
      2,
    );
    expect(result.outcome).toBe("clean");
    expect(result.processedCount).toBe(2);
    expect(result.updatedEntryCount).toBe(1);
  });

  it("classifies a result with one valid and one invalid alias as partial, not clean", () => {
    // Upstream's `success: totalProcessed > 0 || errors.length === 0` means
    // this result still reads `success: true` despite the populated `errors`.
    const result = classifyBlockUpdateResults(
      [{ success: true, message: "Updated 1 properties", updatedCount: 1, errors: ["Property 'bad' does not exist on Element Type"] }],
      2,
    );
    expect(result.outcome).toBe("partial");
    expect(result.processedCount).toBe(1);
    expect(result.detail).toContain("does not exist on Element Type");
  });

  it("classifies success: true with no errors but nothing processed as failed, not a false clean success", () => {
    // The gap upstream's formula leaves open: totalProcessed === 0 and
    // errors.length === 0 still yields success: true (e.g. an alias that only
    // produced a warnings entry because the element type couldn't be resolved).
    const result = classifyBlockUpdateResults(
      [{ success: true, message: "No properties were processed", warnings: ["Property 'x' not found in block (could not validate against Element Type)"] }],
      1,
    );
    expect(result.outcome).toBe("failed");
    expect(result.processedCount).toBe(0);
    expect(result.detail).toContain("could not validate");
  });

  it("classifies an explicit success: false result as failed", () => {
    const result = classifyBlockUpdateResults(
      [{ success: false, message: "Block with contentKey 'x' not found" }],
      1,
    );
    expect(result.outcome).toBe("failed");
  });

  it("treats fewer result entries than requested as partial, even when every returned entry is clean", () => {
    // If the chained tool ever returns fewer results than blocks were asked
    // for, processedCount can't reach requestedCount, so this isn't silently
    // read as a full success.
    const result = classifyBlockUpdateResults(
      [{ success: true, message: "Updated 1 properties", updatedCount: 1 }],
      2,
      [],
      2, // expectedEntryCount: 2 blocks were requested, only 1 entry came back
    );
    expect(result.outcome).toBe("partial");
    expect(result.unresolvedBlockCount).toBe(1);
  });

  it("classifies an empty or missing results array as failed", () => {
    expect(classifyBlockUpdateResults([], 1).outcome).toBe("failed");
    expect(classifyBlockUpdateResults(undefined, 1).outcome).toBe("failed");
  });

  it("collects warnings across every result even on a clean outcome", () => {
    const result = classifyBlockUpdateResults(
      [{ success: true, message: "Updated 1 properties", updatedCount: 1, warnings: ["some warning"] }],
      1,
    );
    expect(result.outcome).toBe("clean");
    expect(result.warnings).toEqual(["some warning"]);
  });

  it("splits requested aliases into savedFields/failedFields by matching the quoted alias in errors", () => {
    const result = classifyBlockUpdateResults(
      [{ success: true, message: "Updated 1 properties", updatedCount: 1, errors: ["Property 'bad' does not exist on Element Type"] }],
      2,
      ["good", "bad"],
    );
    expect(result.savedFields).toEqual(["good"]);
    expect(result.failedFields).toEqual(["bad"]);
  });

  it("does not mistake a saved alias for a substring of a different, failed alias's quoted mention", () => {
    // The dangerous direction: the FAILING alias ("subtitle") textually
    // contains the SAVED alias ("title") as a substring. A naive
    // `failureText.includes(alias)` with no quote boundary would wrongly
    // match "title" inside "...'subtitle'..." and misreport it as failed.
    // Quote-anchoring (`'${alias}'`) avoids this because no quote character
    // sits directly before "title" within "subtitle".
    const result = classifyBlockUpdateResults(
      [{ success: true, message: "Updated 1 properties", updatedCount: 1, errors: ["Property 'subtitle' does not exist on Element Type"] }],
      2,
      ["title", "subtitle"],
    );
    expect(result.savedFields).toEqual(["title"]);
    expect(result.failedFields).toEqual(["subtitle"]);
  });

  it("zeroes out savedFields when a block-level entry never reached the per-property loop, even if another block resolved cleanly", () => {
    // Upstream's "Block with contentKey 'x' not found in contentData" entry
    // carries no updatedCount/addedCount/errors/warnings at all, so no
    // requested alias is ever named as failed for it — without
    // unresolvedBlockCount, every alias would default into savedFields even
    // though this block was never written to.
    const result = classifyBlockUpdateResults(
      [
        { success: true, message: "Updated 1 properties", updatedCount: 1 },
        { success: false, message: "Block with contentKey 'missing-key' not found in contentData" },
      ],
      2,
      ["title"],
      2,
    );
    expect(result.outcome).toBe("partial");
    expect(result.unresolvedBlockCount).toBe(1);
    expect(result.savedFields).toEqual([]);
    expect(result.detail).toContain("not found in contentData");
  });

  it("zeroes out savedFields when the chained tool returns fewer entries than blocks were requested, even with aliases passed", () => {
    // The entry that DID come back is fully clean (no errors/warnings), so
    // the alias-matching logic alone would put every requested alias in
    // savedFields. The missing second block's entry was never attempted, so
    // that would overclaim.
    const result = classifyBlockUpdateResults(
      [{ success: true, message: "Updated 1 properties", updatedCount: 1 }],
      2,
      ["title"],
      2,
    );
    expect(result.outcome).toBe("partial");
    expect(result.unresolvedBlockCount).toBe(1);
    expect(result.savedFields).toEqual([]);
  });

  it("returns empty savedFields/failedFields when no requestedAliases are passed", () => {
    const result = classifyBlockUpdateResults(
      [{ success: true, message: "Updated 1 properties", updatedCount: 1, errors: ["Property 'bad' does not exist on Element Type"] }],
      2,
    );
    expect(result.savedFields).toEqual([]);
    expect(result.failedFields).toEqual([]);
  });
});

describe("blockPropertyAliasSchema", () => {
  it("accepts ordinary camelCase and underscore-prefixed aliases", () => {
    expect(blockPropertyAliasSchema.safeParse("title").success).toBe(true);
    expect(blockPropertyAliasSchema.safeParse("mainContent").success).toBe(true);
    expect(blockPropertyAliasSchema.safeParse("_notARealPropertyAliasOnThisElementType").success).toBe(true);
  });

  it("rejects a quote character, which would let a crafted alias forge a collision in classifyBlockUpdateResults' matching", () => {
    // e.g. alias `a', 'foo` would make upstream emit `Property 'a', 'foo' does
    // not exist...`, whose text contains the literal substring `'foo'` and so
    // would wrongly flag an unrelated, successfully-saved "foo" alias as failed.
    expect(blockPropertyAliasSchema.safeParse("a', 'foo").success).toBe(false);
    expect(blockPropertyAliasSchema.safeParse("has'quote").success).toBe(false);
  });

  it("rejects other characters a real Umbraco property alias can't contain", () => {
    expect(blockPropertyAliasSchema.safeParse("has space").success).toBe(false);
    expect(blockPropertyAliasSchema.safeParse("has.dot").success).toBe(false);
    expect(blockPropertyAliasSchema.safeParse("").success).toBe(false);
  });
});

describe("collectLibraryBlocks (Umbraco 19 Library-linked blocks)", () => {
  const ELEMENT_ID = "dddddddd-4444-4444-8444-444444444444";
  const LAYOUT_KEY = "eeeeeeee-5555-4555-8555-555555555555";

  it("returns BlockList layout entries flagged isExternalContent, keyed by Element id", () => {
    const container = {
      contentData: [blockEntry()],
      layout: { "Umbraco.BlockList": [
        { contentKey: CONTENT_KEY },
        { contentKey: ELEMENT_ID, key: LAYOUT_KEY, settingsKey: SETTINGS_KEY, isExternalContent: true },
      ] },
    };
    expect(collectLibraryBlocks(container)).toEqual([
      { elementId: ELEMENT_ID, layoutKey: LAYOUT_KEY, settingsKey: SETTINGS_KEY },
    ]);
  });

  it("finds Library blocks nested in BlockGrid areas", () => {
    const container = {
      contentData: [blockEntry()],
      layout: { "Umbraco.BlockGrid": [
        { contentKey: CONTENT_KEY, areas: [{ key: "area-1", items: [{ contentKey: ELEMENT_ID, isExternalContent: true }] }] },
      ] },
    };
    expect(collectLibraryBlocks(container)).toEqual([{ elementId: ELEMENT_ID }]);
  });

  it("surfaces them on the property via collectBlockProperties (and omits libraryBlocks when there are none)", () => {
    const [withLibrary, without] = collectBlockProperties([
      {
        alias: "body",
        editorAlias: "Umbraco.RichText",
        value: {
          markup: `<umb-rte-block data-content-key="${ELEMENT_ID}"></umb-rte-block>`,
          blocks: { contentData: [], layout: { "Umbraco.RichText": [{ contentKey: ELEMENT_ID, isExternalContent: true }] } },
        },
      },
      {
        alias: "rows",
        editorAlias: "Umbraco.BlockList",
        value: { contentData: [blockEntry()], layout: { "Umbraco.BlockList": [{ contentKey: CONTENT_KEY }] } },
      },
    ]);
    expect(withLibrary.blocks).toEqual([]);
    expect(withLibrary.libraryBlocks).toEqual([{ elementId: ELEMENT_ID }]);
    expect(without).not.toHaveProperty("libraryBlocks");
  });
});
