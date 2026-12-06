/**
 * Unit tests for the shared block-move helper.
 *
 * Pure — no CMS calls (the describeBlockOrder cases below never reach the
 * element-type lookup), so they run without a live Umbraco instance.
 */

import { describe, it, expect, jest, afterEach } from "@jest/globals";
import { blockLabel, describeBlockOrder } from "../block-move.js";

function block(...values: unknown[]) {
  return {
    contentKey: "aaaaaaaa-1111-4111-8111-111111111111",
    contentTypeKey: "cccccccc-3333-4333-8333-333333333333",
    properties: values.map((value, i) => ({ alias: `p${i}`, value })),
  };
}

describe("blockLabel", () => {
  it("strips HTML tags and collapses whitespace", () => {
    expect(blockLabel(block("<p>Hello <strong>bold</strong>\n   world</p>"))).toBe("Hello bold world");
  });

  it("truncates text longer than 60 characters with an ellipsis", () => {
    const label = blockLabel(block("x".repeat(80)));
    expect(label).toBe(`${"x".repeat(59)}…`);
    expect(label).toHaveLength(60);
  });

  it("keeps text of exactly 60 characters untouched", () => {
    expect(blockLabel(block("y".repeat(60)))).toBe("y".repeat(60));
  });

  it("skips non-string and markup-only values, taking the first with text", () => {
    expect(blockLabel(block(42, { nested: true }, "<p> </p>", "Real label"))).toBe("Real label");
  });

  it("returns null when the block has no text value, or is missing", () => {
    expect(blockLabel(block(1, null))).toBeNull();
    expect(blockLabel(undefined)).toBeNull();
  });
});

describe("describeBlockOrder", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("reports a block missing from the container as Unknown and logs a warning", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const result = await describeBlockOrder(
      [{ alias: "blocks", culture: null, segment: null, value: { contentData: [], layout: {} } }],
      "blocks",
      null,
      null,
      ["dddddddd-4444-4444-8444-444444444444"],
    );
    expect(result).toEqual([{ contentKey: "dddddddd-4444-4444-8444-444444444444", elementType: "Unknown", label: null }]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("not found in property 'blocks'"));
  });
});
