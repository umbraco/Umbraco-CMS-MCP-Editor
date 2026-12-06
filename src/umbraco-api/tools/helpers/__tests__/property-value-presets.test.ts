/**
 * Unit tests for the property value preset rules (Umbraco-CMS-MCP-Editor#303).
 *
 * The rules are pure functions of a data type's configuration, mirrored from
 * the backoffice's `*-property-value-preset.ts` files — so they're tested here
 * directly, with cases taken from the backoffice's own
 * `number-property-value-preset.test.ts` where it has them. fetchPresetValues's
 * chained call is stubbed with the same jest.spyOn(mcpClientManager, "callTool")
 * pattern as block-builder.test.ts.
 */

import { describe, it, expect, jest, afterEach } from "@jest/globals";
import { fetchPresetValues, presetValueFor, type DataTypeConfig } from "../property-value-presets.js";
import { mcpClientManager } from "../../../mcp-client.js";

const config = (values: Record<string, unknown>): DataTypeConfig =>
  Object.entries(values).map(([alias, value]) => ({ alias, value }));

describe("presetValueFor", () => {
  describe("Umbraco.Slider", () => {
    it("uses initVal1 for both ends when range is disabled (the #303 report's config)", () => {
      expect(
        presetValueFor("Umbraco.Slider", config({ enableRange: false, minVal: 0, maxVal: 10, step: 1, initVal1: 4, initVal2: 0 })),
      ).toEqual({ from: 4, to: 4 });
    });

    it("uses initVal1/initVal2 when range is enabled", () => {
      expect(presetValueFor("Umbraco.Slider", config({ enableRange: true, initVal1: 2, initVal2: 7 }))).toEqual({ from: 2, to: 7 });
    });

    it("falls back to 0 when initial values are unset or not numeric", () => {
      expect(presetValueFor("Umbraco.Slider", [])).toEqual({ from: 0, to: 0 });
      expect(presetValueFor("Umbraco.Slider", config({ enableRange: true, initVal1: "x" }))).toEqual({ from: 0, to: 0 });
    });

    it("parses string config values", () => {
      expect(presetValueFor("Umbraco.Slider", config({ initVal1: "3" }))).toEqual({ from: 3, to: 3 });
    });
  });

  describe("Umbraco.Integer", () => {
    it.each([
      [{ min: 0 }, undefined],
      [{}, undefined],
      [{ min: 5 }, 5],
      [{ min: -5 }, undefined],
      [{ max: 0 }, undefined],
      [{ max: 10 }, undefined],
      [{ max: -5 }, -5],
      [{ min: 5, max: 10 }, 5],
      [{ min: -10, max: -5 }, -5],
      [{ min: -10, max: 10 }, undefined],
      [{ min: 2.6 }, 3],
      [{ max: -2.4 }, -2],
      [{ min: "5" }, 5],
      [{ min: "" }, undefined],
      [{ min: null }, undefined],
      [{ min: "abc" }, undefined],
    ])("config %j → %p", (cfg, expected) => {
      expect(presetValueFor("Umbraco.Integer", config(cfg))).toBe(expected);
    });
  });

  describe("Umbraco.Decimal", () => {
    it("uses the same min/max rule without rounding", () => {
      expect(presetValueFor("Umbraco.Decimal", config({ min: 2.6 }))).toBe(2.6);
      expect(presetValueFor("Umbraco.Decimal", config({ max: -2.4 }))).toBe(-2.4);
      expect(presetValueFor("Umbraco.Decimal", config({ min: -1, max: 1 }))).toBeUndefined();
    });
  });

  describe("Umbraco.TrueFalse", () => {
    it("uses the configured default", () => {
      expect(presetValueFor("Umbraco.TrueFalse", config({ default: true }))).toBe(true);
    });

    it("falls back to false", () => {
      expect(presetValueFor("Umbraco.TrueFalse", [])).toBe(false);
    });
  });

  describe("Umbraco.MarkdownEditor", () => {
    it("uses the configured defaultValue, or stays unset", () => {
      expect(presetValueFor("Umbraco.MarkdownEditor", config({ defaultValue: "# Hello" }))).toBe("# Hello");
      expect(presetValueFor("Umbraco.MarkdownEditor", [])).toBeUndefined();
    });
  });

  it("leaves an editor without a core preset unset", () => {
    expect(presetValueFor("Umbraco.TextBox", config({ maxChars: 10 }))).toBeUndefined();
    expect(presetValueFor("My.Package.Editor", config({ default: 1 }))).toBeUndefined();
  });
});

describe("fetchPresetValues", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const properties = [
    { alias: "slider", dataType: { id: "dt-slider" } },
    { alias: "toggle", dataType: { id: "dt-toggle" } },
    { alias: "title", dataType: { id: "dt-textbox" } },
  ];

  function stubBatch() {
    return jest.spyOn(mcpClientManager, "callTool").mockImplementation(async () => ({
      isError: false,
      content: [],
      structuredContent: {
        total: 3,
        items: [
          { id: "dt-slider", editorAlias: "Umbraco.Slider", values: [{ alias: "initVal1", value: 4 }] },
          { id: "dt-toggle", editorAlias: "Umbraco.TrueFalse", values: [{ alias: "default", value: true }] },
          { id: "dt-textbox", editorAlias: "Umbraco.TextBox", values: [] },
        ],
      },
    }));
  }

  const invariant = { culture: null };

  it("returns presets only for omitted properties whose editor has one", async () => {
    stubBatch();
    const result = await fetchPresetValues(properties, new Set(["toggle"]), invariant);
    expect(result).toEqual([{ alias: "slider", value: { from: 4, to: 4 }, editorAlias: "Umbraco.Slider" }]);
  });

  it("never overrides a supplied property, even one supplied with 0 or false", async () => {
    stubBatch();
    // The caller's value isn't seen here at all — only its alias. Supplying the
    // alias is what keeps the preset away, whatever the value.
    const result = await fetchPresetValues(properties, new Set(["slider", "toggle"]), invariant);
    expect(result).toEqual([]);
  });

  it("fetches the omitted properties' data types in one batch call", async () => {
    const spy = stubBatch();
    await fetchPresetValues(properties, new Set(), invariant);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][1]).toBe("get-data-type-batch");
    expect(spy.mock.calls[0][2]).toEqual({ id: ["dt-slider", "dt-toggle", "dt-textbox"] });
  });

  it("makes no call when every property was supplied", async () => {
    const spy = stubBatch();
    const result = await fetchPresetValues(properties, new Set(["slider", "toggle", "title"]), invariant);
    expect(result).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("returns no presets, instead of failing, when the configuration can't be read", async () => {
    jest.spyOn(mcpClientManager, "callTool").mockImplementation(async () => ({
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify({ title: "Forbidden", status: 403 }) }],
    }));
    const result = await fetchPresetValues(properties, new Set(), invariant);
    expect(result).toEqual([]);
  });

  describe("culture-variant properties", () => {
    const variantProperties = [
      { alias: "slider", dataType: { id: "dt-slider" }, variesByCulture: true },
      { alias: "toggle", dataType: { id: "dt-toggle" } },
    ];

    it("get no preset when no culture is known — Umbraco rejects culture: null on them", async () => {
      const spy = stubBatch();
      const result = await fetchPresetValues(variantProperties, new Set(), invariant);
      expect(result).toEqual([{ alias: "toggle", value: true, editorAlias: "Umbraco.TrueFalse" }]);
      expect(spy.mock.calls[0][2]).toEqual({ id: ["dt-toggle"] });
    });

    it("get their preset when a culture is known", async () => {
      stubBatch();
      const result = await fetchPresetValues(variantProperties, new Set(), { culture: "en-US" });
      expect(result.map((p) => p.alias)).toEqual(["slider", "toggle"]);
    });
  });
});
