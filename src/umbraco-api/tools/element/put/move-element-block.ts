import { z } from "zod";
import { withStandardDecorators, createToolResult, createToolResultError, ToolDefinition } from "@umbraco-cms/mcp-server-sdk";
import { chainCms } from "../../../cms-chain.js";
import { enrichBlockNotFoundError } from "../../helpers/block-inspector.js";
import { describeBlockOrder, describeMove, movedBlockOrderSchema, movePositionSchema, toMoveTarget } from "../../helpers/block-move.js";

const inputSchema = {
  id: z.guid().describe("The ID of the Library element containing the block"),
  propertyAlias: z.string().describe("The element property alias containing the blocks (e.g. 'mainContent'). Use inspect-element-blocks to find this."),
  contentKey: z.guid().describe("The contentKey of the block to move. Use inspect-element-blocks to find this."),
  position: movePositionSchema.describe("Where to move the block: 'first' or 'last' in its container, or 'before'/'after' the block given by relativeToContentKey"),
  relativeToContentKey: z.guid().optional().describe("Required for 'before'/'after': the contentKey of the block to move next to. Must be in the same container (the property root, or the same Block Grid area). Ignored for 'first'/'last'."),
  culture: z.string().nullable().optional().describe("Culture code if the element property is variant"),
  segment: z.string().nullable().optional().describe("Segment if the element property is variant"),
};

const outputSchema = z.object({
  message: z.string(),
  id: z.string(),
  name: z.string(),
  propertyAlias: z.string(),
  contentKey: z.string(),
  moved: z.boolean().describe("False when the block was already at the requested position and nothing was saved"),
  blockOrder: movedBlockOrderSchema.describe("The blocks of the moved block's container, in their new order"),
  parentContentKey: z.string().nullable().describe("Block Grid only: the block owning the area the block was moved within; null at the property root"),
  areaKey: z.string().nullable().describe("Block Grid only: the area the block was moved within; null at the property root"),
});

const tool: ToolDefinition<typeof inputSchema, typeof outputSchema> = {
  name: "move-element-block",
  description: "Reorder a block within a BlockList, BlockGrid, or Rich Text property on a Library element. Use inspect-element-blocks first to find the propertyAlias and the contentKeys. A block moves within its own container only: moving a block between Block Grid areas, or into or out of an area, isn't supported. Moving a block to where it already is succeeds with moved: false. Returns the container's new order with each block's element type and a short label, so you can confirm the move in plain words. For blocks on a content page use move-block instead. Changes are saved but NOT published — publish separately with publish-element. Elements are the document-like reusable content items in the Library section (Umbraco 18).",
  inputSchema,
  outputSchema,
  slices: ["update", "move"],
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  handler: async ({ id, propertyAlias, contentKey, position, relativeToContentKey, culture, segment }) => {
    const target = toMoveTarget(position, relativeToContentKey);
    if (!target) {
      return createToolResultError(`relativeToContentKey is required when position is '${position}'. Use inspect-element-blocks to find the contentKey of the block to move next to.`);
    }

    const elResult = await chainCms("get-element-by-id", { id });
    if (!elResult.ok) return elResult.errorResult;
    const elementName = elResult.data.variants?.[0]?.name ?? "Unknown";
    const values = elResult.data.values ?? [];

    const moveResult = await chainCms("move-element-block", {
      elementId: id,
      propertyAlias,
      culture: culture ?? null,
      segment: segment ?? null,
      contentKey,
      target,
    });
    if (!moveResult.ok) {
      return enrichBlockNotFoundError(moveResult.errorResult, values, { propertyAlias });
    }

    const { moved, blockOrder, parentContentKey, areaKey } = moveResult.data;
    return createToolResult({
      message: describeMove(moved, position, `element "${elementName}"`),
      id,
      name: elementName,
      propertyAlias,
      contentKey,
      moved,
      blockOrder: await describeBlockOrder(values, propertyAlias, culture, segment, blockOrder),
      parentContentKey,
      areaKey,
    });
  },
};

export default withStandardDecorators(tool);
