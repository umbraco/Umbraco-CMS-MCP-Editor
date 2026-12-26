/**
 * Entity Key Schema Tests (#360, #474)
 *
 * Umbraco keys are GUID-shaped (8-4-4-4-12 hex) but are NOT guaranteed to be
 * RFC 4122 UUIDs — sequential version IDs like
 * `000005e3-0000-0000-0000-000000000000`, or keys such as
 * `42d9a83d-5d30-5407-d6d2-be57b1161476`, have version/variant nibbles that
 * fail Zod's strict `z.string().uuid()` check. A tool that validates an
 * Umbraco key with `uuid()` rejects legitimate IDs (copied from a prior
 * list/get result) with `-32602` before the request ever reaches Umbraco.
 *
 * The rule: a field that IS typed `guid()`/`uuid()` must use `z.guid()`,
 * never `z.string().uuid()`. The schema walk that enforces this moved
 * upstream to `@umbraco-cms/mcp-server-sdk/testing`
 * (`expectToolSchemasAcceptUmbracoKeys` / `findUuidFieldsRejectingUmbracoKeys`)
 * so it stays in lockstep with the SDK's own tool codegen instead of drifting
 * as a local copy. This suite just calls that helper over every tool
 * collection — registered plus the built-but-unregistered ones — then keeps
 * one local test for the direction the helper doesn't cover: that a
 * malformed (non-GUID-shaped) identifier is still rejected.
 */

import { describe, it, expect } from "@jest/globals";
import { z } from "zod";
import {
  expectToolSchemasAcceptUmbracoKeys,
  NON_RFC_UMBRACO_KEYS,
} from "@umbraco-cms/mcp-server-sdk/testing";
import { collections } from "../collections.js";
import contentReportingCollection from "../umbraco-api/tools/content-reporting/index.js";
import mediaHealthCollection from "../umbraco-api/tools/media-health/index.js";

function toObjectSchema(schema: unknown): z.ZodType | undefined {
  if (!schema) return undefined;
  if (schema instanceof z.ZodType) return schema;
  return z.object(schema as z.ZodRawShape);
}

const allCollections = [...collections, contentReportingCollection, mediaHealthCollection];

describe("Umbraco entity key schemas", () => {
  it("accepts non-RFC 4122 Umbraco GUIDs in every GUID-typed field", () => {
    // Real count observed locally is ~148; floor set comfortably below that
    // so the test fails on a vacuous walk without being brittle to small,
    // legitimate field-count drift as tools are added or changed.
    const report = expectToolSchemasAcceptUmbracoKeys(allCollections, { minGuidFields: 120 });
    expect(report.offenders).toEqual([]);
  });

  it("still rejects malformed identifiers", () => {
    const allTools = allCollections.flatMap((c) => c.tools({}));
    const getPage = allTools.find((tool) => tool.name === "get-page")!;
    const schema = toObjectSchema(getPage.inputSchema)!;

    for (const key of NON_RFC_UMBRACO_KEYS) {
      expect(schema.safeParse({ id: key }).success).toBe(true);
    }
    for (const bad of ["not-a-guid", "42d9a83d5d305407d6d2be57b1161476", "42d9a83d-5d30-5407-d6d2-be57b116147"]) {
      expect(schema.safeParse({ id: bad }).success).toBe(false);
    }
  });
});
