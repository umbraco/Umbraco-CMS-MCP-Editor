/**
 * Unit tests for validate-document.ts.
 *
 * The helper relies on chainCms surfacing the inner ProblemDetails directly
 * under structuredContent (single-layer shape, post chainCms-unwrap fix). These
 * tests stub mcpClientManager.callTool with the canonical shapes and pin the
 * parser's behaviour: real property-level errors come through, the JSON-path
 * keys get resolved back to property aliases via the request payload, a 401/403
 * (Update-permission-only, no Create access needed) is reported as "validation
 * unavailable" rather than a document error, and unparseable responses degrade
 * to a `__document__`-keyed entry rather than throwing.
 */

import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import type { GetDocumentByIdOutput } from "@umbraco-cms/mcp-dev/tool-types";
import { validateDocumentState, describeValidationOutcome } from "../validate-document.js";
import { mcpClientManager } from "../../../mcp-client.js";

const FAKE_DOC = {
  id: "00000000-0000-0000-0000-000000000001",
  documentType: { id: "00000000-0000-0000-0000-000000000002", icon: "icon-document" },
  template: { id: "00000000-0000-0000-0000-000000000003" },
  values: [
    { alias: "pageTitle", value: "", culture: null, segment: null, editorAlias: "Umbraco.TextBox" },
    { alias: "metaDescription", value: "ok", culture: null, segment: null, editorAlias: "Umbraco.TextBox" },
  ],
  variants: [
    {
      culture: null,
      segment: null,
      name: "Test Page",
      createDate: "2026-01-01T00:00:00Z",
      updateDate: "2026-01-01T00:00:00Z",
      state: "Draft" as const,
      publishDate: null,
      scheduledPublishDate: null,
      scheduledUnpublishDate: null,
      id: "00000000-0000-0000-0000-000000000004",
      flags: [],
    },
  ],
  flags: [],
  isTrashed: false,
};

// A hand-built fixture: it has the fields validateDocumentState reads, not every
// field of the chained get-document-by-id output (and a variant `segment` that
// output doesn't declare), so it's asserted rather than annotated.
const FAKE_DOC_INPUT = FAKE_DOC as unknown as GetDocumentByIdOutput;

describe("validateDocumentState", () => {
  let spy: ReturnType<typeof jest.spyOn>;

  beforeEach(() => {
    spy = jest.spyOn(mcpClientManager, "callTool");
  });

  afterEach(() => {
    spy.mockRestore();
  });

  it("returns valid:true when validate-document-update succeeds", async () => {
    spy.mockImplementation(async (_server: string, toolName: string) => {
      if (toolName === "validate-document-update") {
        return { isError: false, structuredContent: {}, content: [] };
      }
      throw new Error(`unexpected tool call: ${toolName}`);
    });

    const result = await validateDocumentState(FAKE_DOC.id, FAKE_DOC_INPUT);

    expect(result.valid).toBe(true);
    expect(result.available).toBeUndefined();
    expect(result.errors).toEqual([]);
  });

  it("does not look up the document's parent — update validation doesn't need one", async () => {
    spy.mockImplementation(async (_server: string, toolName: string) => {
      if (toolName === "validate-document-update") {
        return { isError: false, structuredContent: {}, content: [] };
      }
      throw new Error(`unexpected tool call: ${toolName}`);
    });

    await validateDocumentState(FAKE_DOC.id, FAKE_DOC_INPUT);

    expect(spy).not.toHaveBeenCalledWith(expect.anything(), "get-document-ancestors", expect.anything());
    expect(spy).not.toHaveBeenCalledWith(expect.anything(), "get-item-document", expect.anything());
  });

  it("calls validate-document-update with id + data (no documentType/parent)", async () => {
    let capturedArgs: unknown;
    spy.mockImplementation(async (_server: string, toolName: string, args?: unknown) => {
      if (toolName === "validate-document-update") {
        capturedArgs = args;
        return { isError: false, structuredContent: {}, content: [] };
      }
      throw new Error(`unexpected tool call: ${toolName}`);
    });

    await validateDocumentState(FAKE_DOC.id, FAKE_DOC_INPUT);

    expect(capturedArgs).toEqual({
      id: FAKE_DOC.id,
      data: {
        template: { id: FAKE_DOC.template.id },
        values: [
          { alias: "pageTitle", value: "", culture: null, segment: null },
          { alias: "metaDescription", value: "ok", culture: null, segment: null },
        ],
        variants: [{ name: "Test Page", culture: null, segment: null }],
      },
    });
  });

  it("resolves JSON-path error keys back to property aliases via the request payload", async () => {
    const problemDetails = {
      type: "Error",
      title: "Validation failed",
      status: 400,
      detail: "One or more properties did not pass validation",
      // ASP.NET Core's ValidationProblemDetails shape, keyed by JSON path into the request body.
      errors: {
        "$.values[0].value": ["The Page Title is required"],
        "$.values[1].value.length": ["Must be at most 160 characters"],
      },
    };
    // Post-chainCms-unwrap: ProblemDetails sits directly under structuredContent.
    spy.mockImplementation(async (_server: string, toolName: string) => {
      if (toolName === "validate-document-update") {
        return {
          isError: true,
          structuredContent: problemDetails,
          content: [{ type: "text", text: JSON.stringify(problemDetails) }],
        };
      }
      throw new Error(`unexpected tool call: ${toolName}`);
    });

    const result = await validateDocumentState(FAKE_DOC.id, FAKE_DOC_INPUT);

    expect(result.valid).toBe(false);
    // The parser maps $.values[0] back to "pageTitle" (index 0 in the values array)
    // and $.values[1].value.length back to "metaDescription.length".
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          propertyAlias: "pageTitle",
          message: "The Page Title is required",
        }),
        expect.objectContaining({
          propertyAlias: "metaDescription.length",
          message: "Must be at most 160 characters",
        }),
      ]),
    );
    // No __document__ fallback when the parser can resolve at least one alias.
    expect(result.errors.find((e) => e.propertyAlias === "__document__")).toBeUndefined();
    // A real validation failure must never also read as "couldn't check".
    expect(result.available).toBeUndefined();
  });

  it("falls back to __document__ when the ProblemDetails has no errors map", async () => {
    const problemDetails = {
      type: "Error",
      title: "Document not found",
      status: 404,
      detail: "The document could not be found",
    };
    spy.mockImplementation(async (_server: string, toolName: string) => {
      if (toolName === "validate-document-update") {
        return {
          isError: true,
          structuredContent: problemDetails,
          content: [{ type: "text", text: JSON.stringify(problemDetails) }],
        };
      }
      throw new Error(`unexpected tool call: ${toolName}`);
    });

    const result = await validateDocumentState(FAKE_DOC.id, FAKE_DOC_INPUT);

    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].propertyAlias).toBe("__document__");
    expect(result.errors[0].message).toBe("The document could not be found");
    // A real validation failure must never also read as "couldn't check".
    expect(result.available).toBeUndefined();
  });

  it.each([401, 403])(
    "reports 'validation unavailable' instead of a document error on a %d from validate-document-update",
    async (status) => {
      const problemDetails = {
        type: "Error",
        title: status === 401 ? "Unauthorized" : "Forbidden",
        status,
        detail: "You do not have permission to perform this action",
      };
      spy.mockImplementation(async (_server: string, toolName: string) => {
        if (toolName === "validate-document-update") {
          return {
            isError: true,
            structuredContent: problemDetails,
            content: [{ type: "text", text: JSON.stringify(problemDetails) }],
          };
        }
        throw new Error(`unexpected tool call: ${toolName}`);
      });

      const result = await validateDocumentState(FAKE_DOC.id, FAKE_DOC_INPUT);

      // Not reported as a failed validation — the save is NOT flagged as broken.
      expect(result.valid).toBe(true);
      expect(result.available).toBe(false);
      expect(result.errors).toEqual([]);
    },
  );
});

describe("describeValidationOutcome", () => {
  const BASE = `Updated 2 field(s) on "Test Page" (saved, not published)`;

  it("returns the base message unchanged when validation passed", () => {
    expect(describeValidationOutcome(BASE, { valid: true, errors: [] })).toBe(BASE);
  });

  it("appends the error count when validation failed", () => {
    const message = describeValidationOutcome(BASE, {
      valid: false,
      errors: [{ propertyAlias: "pageTitle", message: "Required" }],
    });
    expect(message).toBe(`${BASE} — but 1 validation error(s) must be resolved before this page can be published`);
  });

  it("reports 'could not be run' — not a pass — when available is false, even though valid is true", () => {
    const message = describeValidationOutcome(BASE, { valid: true, available: false, errors: [] });
    expect(message).toContain(BASE);
    expect(message).toContain("validation could not be run");
    expect(message).not.toBe(BASE);
  });
});
