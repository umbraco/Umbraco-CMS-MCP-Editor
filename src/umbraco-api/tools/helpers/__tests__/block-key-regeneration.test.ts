/**
 * Unit tests for withFreshNestedBlockKeys (#457).
 *
 * Pure — no CMS. A block value copied from inspect-blocks must come out with
 * every nested block key renewed and every reference to those keys rewritten,
 * while area keys and Library Element ids stay untouched.
 */

import { describe, it, expect } from "@jest/globals";
import { withFreshNestedBlockKeys } from "../block-key-regeneration.js";

const OUTER = "aaaaaaaa-1111-4111-8111-111111111111";
const OUTER_SETTINGS = "bbbbbbbb-2222-4222-8222-222222222222";
const INNER = "cccccccc-3333-4333-8333-333333333333";
const INNER_SETTINGS = "dddddddd-4444-4444-8444-444444444444";
const AREA = "eeeeeeee-5555-4555-8555-555555555555";
const ELEMENT_ID = "ffffffff-6666-4666-8666-666666666666";
const LIBRARY_LAYOUT_KEY = "12345678-7777-4777-8777-777777777777";
const TYPE = "99999999-8888-4888-8888-888888888888";

interface Entry { key: string; contentTypeKey: string; values?: Array<{ alias: string; value: unknown }> }
interface LayoutItem { contentKey: string; settingsKey?: string | null; key?: string; isExternalContent?: boolean; areas?: Array<{ key: string; items: LayoutItem[] }> }
interface Container {
  contentData: Entry[];
  settingsData: Entry[];
  layout: Record<string, LayoutItem[]>;
  expose: Array<{ contentKey: string; culture: null; segment: null }>;
}

function gridValue(): Container {
  return {
    contentData: [
      { key: OUTER, contentTypeKey: TYPE, values: [{ alias: "title", value: "Outer" }] },
      { key: INNER, contentTypeKey: TYPE, values: [{ alias: "title", value: "Inner" }] },
    ],
    settingsData: [
      { key: OUTER_SETTINGS, contentTypeKey: TYPE, values: [{ alias: "hide", value: true }] },
      { key: INNER_SETTINGS, contentTypeKey: TYPE, values: [] },
    ],
    layout: {
      "Umbraco.BlockGrid": [
        {
          contentKey: OUTER,
          settingsKey: OUTER_SETTINGS,
          areas: [{ key: AREA, items: [{ contentKey: INNER, settingsKey: INNER_SETTINGS }] }],
        },
        { contentKey: ELEMENT_ID, key: LIBRARY_LAYOUT_KEY, isExternalContent: true },
      ],
    },
    expose: [
      { contentKey: OUTER, culture: null, segment: null },
      { contentKey: INNER, culture: null, segment: null },
    ],
  };
}

const ORIGINAL_KEYS = [OUTER, OUTER_SETTINGS, INNER, INNER_SETTINGS];

describe("withFreshNestedBlockKeys", () => {
  it("returns non-block values unchanged", () => {
    expect(withFreshNestedBlockKeys("hello")).toBe("hello");
    expect(withFreshNestedBlockKeys(42)).toBe(42);
    expect(withFreshNestedBlockKeys(null)).toBeNull();
    const picker = [{ key: OUTER, mediaKey: INNER }];
    expect(withFreshNestedBlockKeys(picker)).toBe(picker);
  });

  it("renews every content and settings key and keeps the layout, areas and expose wired to them", () => {
    const original = gridValue();
    const renewed = withFreshNestedBlockKeys(original) as Container;

    const [outer, inner] = renewed.contentData;
    const [outerSettings, innerSettings] = renewed.settingsData;
    for (const key of [outer.key, inner.key, outerSettings.key, innerSettings.key]) {
      expect(ORIGINAL_KEYS).not.toContain(key);
    }
    expect(new Set([outer.key, inner.key, outerSettings.key, innerSettings.key]).size).toBe(4);

    const [outerLayout, libraryLayout] = renewed.layout["Umbraco.BlockGrid"];
    expect(outerLayout.contentKey).toBe(outer.key);
    expect(outerLayout.settingsKey).toBe(outerSettings.key);
    expect(outerLayout.areas?.[0].key).toBe(AREA);
    expect(outerLayout.areas?.[0].items[0]).toEqual({ contentKey: inner.key, settingsKey: innerSettings.key });

    expect(libraryLayout.contentKey).toBe(ELEMENT_ID);
    expect(libraryLayout.isExternalContent).toBe(true);
    expect(libraryLayout.key).not.toBe(LIBRARY_LAYOUT_KEY);

    expect(renewed.expose.map((e) => e.contentKey)).toEqual([outer.key, inner.key]);
    expect(outer.values).toEqual([{ alias: "title", value: "Outer" }]);
    expect(outerSettings.values).toEqual([{ alias: "hide", value: true }]);
  });

  it("does not mutate the input", () => {
    const original = gridValue();
    const snapshot = JSON.parse(JSON.stringify(original)) as Container;
    withFreshNestedBlockKeys(original);
    expect(original).toEqual(snapshot);
  });

  it("gives different keys on each call, so two copies of one block don't share keys", () => {
    const first = withFreshNestedBlockKeys(gridValue()) as Container;
    const second = withFreshNestedBlockKeys(gridValue()) as Container;
    expect(first.contentData[0].key).not.toBe(second.contentData[0].key);
  });

  it("recurses into blocks nested inside a block's own values", () => {
    const deep = {
      contentData: [{ key: OUTER, contentTypeKey: TYPE, values: [{ alias: "children", value: gridValue() }] }],
      settingsData: [],
      layout: { "Umbraco.BlockList": [{ contentKey: OUTER }] },
      expose: [{ contentKey: OUTER, culture: null, segment: null }],
    };
    const renewed = withFreshNestedBlockKeys(deep) as Container;
    const nested = renewed.contentData[0].values?.[0].value as Container;
    expect(renewed.contentData[0].key).not.toBe(OUTER);
    expect(ORIGINAL_KEYS).not.toContain(nested.contentData[0].key);
    expect(nested.layout["Umbraco.BlockGrid"][0].contentKey).toBe(nested.contentData[0].key);
  });

  it("rewrites the data-content-key attributes in Rich Text markup", () => {
    const rte = {
      markup: `<p>Intro</p><umb-rte-block data-content-key="${OUTER}"></umb-rte-block><umb-rte-block-inline data-content-key='${INNER}'></umb-rte-block-inline>`,
      blocks: {
        contentData: [
          { key: OUTER, contentTypeKey: TYPE, values: [] },
          { key: INNER, contentTypeKey: TYPE, values: [] },
        ],
        settingsData: [],
        layout: { "Umbraco.RichText": [{ contentKey: OUTER }, { contentKey: INNER }] },
      },
    };
    const renewed = withFreshNestedBlockKeys(rte) as typeof rte;
    const [outer, inner] = renewed.blocks.contentData;
    expect(renewed.markup).toBe(
      `<p>Intro</p><umb-rte-block data-content-key="${outer.key}"></umb-rte-block><umb-rte-block-inline data-content-key='${inner.key}'></umb-rte-block-inline>`,
    );
    expect(renewed.blocks.layout["Umbraco.RichText"].map((l) => l.contentKey)).toEqual([outer.key, inner.key]);
  });
});
