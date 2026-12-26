import { describe, it, expect, afterEach } from "@jest/globals";
import {
  parseBase64MaxKib,
  configureUploadMediaBase64MaxKib,
  getUploadMediaBase64MaxKib,
} from "../post/base64-max-kb.js";
import { createUploadMediaTool } from "../post/upload-media.js";

// #475: upload-media's description must quote the same configured limit
// mcp-dev enforces on the chained create-media call, instead of a hardcoded
// 10 KiB. These mirror mcp-dev's own parseBase64MaxKb semantics (whole KiB
// above zero; anything else falls back to the 10 KiB default).
describe("base64-max-kb (#475)", () => {
  afterEach(() => {
    configureUploadMediaBase64MaxKib(undefined);
  });

  describe("parseBase64MaxKib", () => {
    it("parses a whole-number string", () => {
      expect(parseBase64MaxKib("5120")).toBe(5120);
    });

    it("parses a whole-number number", () => {
      expect(parseBase64MaxKib(5120)).toBe(5120);
    });

    it("rejects zero", () => {
      expect(parseBase64MaxKib("0")).toBeUndefined();
      expect(parseBase64MaxKib(0)).toBeUndefined();
    });

    it("rejects a negative number", () => {
      expect(parseBase64MaxKib(-5)).toBeUndefined();
    });

    it("rejects a fractional value", () => {
      expect(parseBase64MaxKib("5.5")).toBeUndefined();
      expect(parseBase64MaxKib(5.5)).toBeUndefined();
    });

    it("rejects a non-numeric string", () => {
      expect(parseBase64MaxKib("not-a-number")).toBeUndefined();
    });

    it("rejects blank/undefined", () => {
      expect(parseBase64MaxKib("")).toBeUndefined();
      expect(parseBase64MaxKib("   ")).toBeUndefined();
      expect(parseBase64MaxKib(undefined)).toBeUndefined();
    });
  });

  describe("configureUploadMediaBase64MaxKib / getUploadMediaBase64MaxKib", () => {
    it("defaults to 10 KiB", () => {
      expect(getUploadMediaBase64MaxKib()).toBe(10);
    });

    it("applies a valid configured value", () => {
      configureUploadMediaBase64MaxKib("5120");
      expect(getUploadMediaBase64MaxKib()).toBe(5120);
    });

    it("falls back to the 10 KiB default for an invalid value", () => {
      configureUploadMediaBase64MaxKib("not-a-number");
      expect(getUploadMediaBase64MaxKib()).toBe(10);
    });

    it("falls back to the 10 KiB default when unset", () => {
      configureUploadMediaBase64MaxKib("5120");
      configureUploadMediaBase64MaxKib(undefined);
      expect(getUploadMediaBase64MaxKib()).toBe(10);
    });
  });

  describe("createUploadMediaTool", () => {
    it("quotes the given limit in the tool, sourceType, and fileAsBase64 descriptions", () => {
      const tool = createUploadMediaTool(5120);
      const inputSchema = tool.inputSchema!;
      expect(tool.description).toContain("5120 KiB decoded");
      expect(inputSchema.sourceType.description).toContain("5120 KiB decoded");
      expect(inputSchema.fileAsBase64.description).toContain("≤5120 KiB");
    });
  });
});
