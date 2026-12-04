/**
 * Entity Key Schema Tests (#360)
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
 * never `z.string().uuid()`. This suite walks every tool's input and output
 * schema (registered collections plus the built-but-unregistered ones) and
 * fails if any such field would reject a valid non-RFC Umbraco key. It
 * doesn't require a key-bearing field to be GUID-typed in the first place —
 * today every output key field is a plain, untyped `z.string()`.
 */

import { describe, it, expect } from "@jest/globals";
import { z } from "zod";
import { collections } from "../collections.js";
import contentReportingCollection from "../umbraco-api/tools/content-reporting/index.js";
import mediaHealthCollection from "../umbraco-api/tools/media-health/index.js";

const NON_RFC_UMBRACO_KEYS = [
  "000005e3-0000-0000-0000-000000000000",
  "42d9a83d-5d30-5407-d6d2-be57b1161476",
];

type JsonNode = Record<string, unknown>;

/** Collect every JSON Schema node declaring `format: "uuid"`, with its path. */
function findUuidNodes(node: unknown, path: string, out: Array<{ path: string; pattern?: string }>) {
  if (Array.isArray(node)) {
    node.forEach((child, i) => findUuidNodes(child, `${path}[${i}]`, out));
    return;
  }
  if (!node || typeof node !== "object") return;
  const obj = node as JsonNode;
  if (obj.format === "uuid") {
    out.push({ path, pattern: typeof obj.pattern === "string" ? obj.pattern : undefined });
  }
  for (const [key, child] of Object.entries(obj)) {
    findUuidNodes(child, `${path}.${key}`, out);
  }
}

function toObjectSchema(schema: unknown): z.ZodType | undefined {
  if (!schema) return undefined;
  if (schema instanceof z.ZodType) return schema;
  return z.object(schema as z.ZodRawShape);
}

const allCollections = [...collections, contentReportingCollection, mediaHealthCollection];
const allTools = allCollections.flatMap((c) =>
  c.tools({}).map((tool) => ({ collection: c.metadata.name, tool })),
);

describe("Umbraco entity key schemas", () => {
  it("finds tools to check", () => {
    expect(allTools.length).toBeGreaterThan(50);
  });

  it("accepts non-RFC 4122 Umbraco GUIDs in every GUID-typed field", () => {
    const offenders: string[] = [];
    let guidFieldCount = 0;

    for (const { collection, tool } of allTools) {
      for (const [kind, schema] of [
        ["input", tool.inputSchema],
        ["output", tool.outputSchema],
      ] as const) {
        const objectSchema = toObjectSchema(schema);
        if (!objectSchema) continue;

        const json = z.toJSONSchema(objectSchema, { unrepresentable: "any", io: "input" });
        const nodes: Array<{ path: string; pattern?: string }> = [];
        findUuidNodes(json, "", nodes);

        for (const { path, pattern } of nodes) {
          guidFieldCount++;
          if (!pattern) continue;
          const re = new RegExp(pattern);
          for (const key of NON_RFC_UMBRACO_KEYS) {
            if (!re.test(key)) {
              offenders.push(`${collection}/${tool.name} ${kind}${path} rejects ${key} — use z.guid()`);
            }
          }
        }
      }
    }

    // Sanity check that the walk actually saw the ID fields.
    expect(guidFieldCount).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });

  it("still rejects malformed identifiers", () => {
    const getPage = allTools.find(({ tool }) => tool.name === "get-page")!.tool;
    const schema = toObjectSchema(getPage.inputSchema)!;

    for (const key of NON_RFC_UMBRACO_KEYS) {
      expect(schema.safeParse({ id: key }).success).toBe(true);
    }
    for (const bad of ["not-a-guid", "42d9a83d5d305407d6d2be57b1161476", "42d9a83d-5d30-5407-d6d2-be57b116147"]) {
      expect(schema.safeParse({ id: bad }).success).toBe(false);
    }
  });
});
