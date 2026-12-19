/**
 * Shared pieces of `move-block`. The block reordering itself lives in the
 * chained CMS tool (`move-document-block`); this only maps the editor tool's
 * flat input onto its `target` union and turns the returned key order into
 * something an editor can read back.
 *
 * v17 line: no Library elements, so there is no `move-element-block`, and
 * block-inspector here has no `extractBlocks` — the small block mapper it
 * provides on the v18 line is inlined below.
 */

import type { BlockDataEntry } from "./block-builder.js";
import { z } from "zod";
import type { MoveDocumentBlockInput } from "@umbraco-cms/mcp-dev/tool-types";
import { chainCms } from "../../cms-chain.js";
import { isBlockListOrGridValue, isRteWithBlocks } from "./block-builder.js";
import type { WalkableValue } from "./block-inspector.js";
import { describeChainError } from "./preview-url.js";

export const movePositionSchema = z.enum(["first", "last", "before", "after"]);
export type MovePosition = z.infer<typeof movePositionSchema>;

/** One block in the container's new order. */
export const movedBlockOrderSchema = z.array(z.object({
  contentKey: z.string(),
  elementType: z.string().describe(
    "The block's element type name; its element type ID when the name lookup fails; or \"Unknown\" when the block's own type can't be determined (it wasn't found in the property's block data)",
  ),
  label: z.string().nullable().describe("The block's first text property value, shortened; null when it has none"),
}));

/**
 * Map the flat `position` / `relativeToContentKey` input onto the chained
 * tool's `target` union. Returns null when before/after is missing its
 * relative key. A relative key passed with first/last is ignored.
 */
export function toMoveTarget(
  position: MovePosition,
  relativeToContentKey: string | undefined,
): MoveDocumentBlockInput["target"] | null {
  if (position === "first" || position === "last") return { position };
  if (!relativeToContentKey) return null;
  return { position, relativeToContentKey };
}

/** A block's key, element type, and property values, as read from contentData. */
export interface InspectedBlock {
  contentKey: string;
  contentTypeKey: string;
  properties: { alias: string; value: unknown }[];
}

function extractBlocks(contentData: unknown[]): InspectedBlock[] {
  return (contentData as (BlockDataEntry | null | undefined)[]).map((block) => ({
    contentKey: block?.key ?? "",
    contentTypeKey: block?.contentTypeKey ?? "",
    properties: Array.isArray(block?.values)
      ? block.values.map((v) => ({ alias: v?.alias ?? "", value: v?.value }))
      : [],
  }));
}

interface VariantValue extends WalkableValue {
  culture?: string | null;
  segment?: string | null;
}

const LABEL_MAX_LENGTH = 60;

/** First non-empty string property value, HTML stripped, whitespace collapsed, shortened. */
export function blockLabel(block: InspectedBlock | undefined): string | null {
  for (const v of block?.properties ?? []) {
    if (typeof v?.value !== "string") continue;
    const text = v.value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    if (!text) continue;
    return text.length > LABEL_MAX_LENGTH ? `${text.slice(0, LABEL_MAX_LENGTH - 1)}…` : text;
  }
  return null;
}

/**
 * Describe the chained tool's `blockOrder` (bare contentKeys) using each
 * block's element type name and a short label, read from the entity's
 * already-fetched property value — moving a block doesn't change its data,
 * only the layout/markup. Element type names come from one batch lookup over
 * the distinct types; a type with no name (or a failed lookup) falls back to
 * its ID rather than failing a move that has already been saved.
 */
export async function describeBlockOrder(
  values: ReadonlyArray<VariantValue>,
  propertyAlias: string,
  culture: string | null | undefined,
  segment: string | null | undefined,
  blockOrder: ReadonlyArray<string>,
): Promise<z.infer<typeof movedBlockOrderSchema>> {
  const raw = values.find(
    (v) => v.alias === propertyAlias && (v.culture ?? null) === (culture ?? null) && (v.segment ?? null) === (segment ?? null),
  )?.value;
  const container = isRteWithBlocks(raw) ? (raw as { blocks: unknown }).blocks : raw;
  const contentData = isBlockListOrGridValue(container)
    ? (container as { contentData: unknown[] }).contentData
    : [];
  // extractBlocks defaults a missing key/type to "". A block with no key can't
  // be one of blockOrder's keys, so it is left out of the lookup, and an empty
  // type is treated as unknown rather than looked up.
  const byKey = new Map(extractBlocks(contentData).filter((b) => b.contentKey).map((b) => [b.contentKey, b]));

  const typeKeys = [...new Set(blockOrder
    .map((k) => byKey.get(k)?.contentTypeKey)
    .filter((t): t is string => typeof t === "string" && t.length > 0))];
  const typeNames = new Map<string, string>();
  if (typeKeys.length > 0) {
    const result = await chainCms("get-document-types-by-id-array", { id: typeKeys });
    if (result.ok) {
      for (const item of result.data.items ?? []) {
        if (item.name) typeNames.set(item.id, item.name);
      }
    } else {
      console.warn(`describeBlockOrder: get-document-types-by-id-array failed — showing raw type IDs instead of names: ${describeChainError(result.errorResult)}`);
    }
  }

  return blockOrder.map((contentKey) => {
    const block = byKey.get(contentKey);
    const typeKey = block?.contentTypeKey || undefined;
    if (!typeKey) {
      console.warn(`describeBlockOrder: block ${contentKey} ${block ? "has no element type" : "not found"} in property '${propertyAlias}' — reporting its element type as "Unknown"`);
    }
    return {
      contentKey,
      elementType: typeKey ? (typeNames.get(typeKey) ?? typeKey) : "Unknown",
      label: blockLabel(block),
    };
  });
}

/** The editor-facing sentence for a move result. */
export function describeMove(moved: boolean, position: MovePosition, entityLabel: string): string {
  const where = { first: "the start", last: "the end", before: "before the given block", after: "after the given block" }[position];
  return moved
    ? `Moved block ${position === "first" || position === "last" ? `to ${where}` : where} on ${entityLabel} (saved, not published)`
    : `Block was already ${position === "first" || position === "last" ? `at ${where}` : where} on ${entityLabel} — nothing changed`;
}
