import { z } from "zod";
import { withStandardDecorators, createToolResult, createToolResultError, ToolDefinition } from "@umbraco-cms/mcp-server-sdk";
import { chainCms } from "../../../cms-chain.js";
import { enrichBlockNotFoundError } from "../../helpers/block-inspector.js";
import { describeBlockOrder, describeMove, movedBlockOrderSchema, movePositionSchema, toMoveTarget } from "../../helpers/block-move.js";
import { fetchPreviewUrl, previewUrlSchema } from "../../helpers/preview-url.js";
import { validateDocumentState, validationResultSchema } from "../../helpers/validate-document.js";

const inputSchema = {
  id: z.guid().describe("The ID of the page containing the block"),
  propertyAlias: z.string().describe("The document property alias containing the blocks (e.g. 'mainContent'). Use inspect-blocks to find this."),
  contentKey: z.guid().describe("The contentKey of the block to move. Use inspect-blocks to find this."),
  position: movePositionSchema.describe("Where to move the block: 'first' or 'last' in its container, or 'before'/'after' the block given by relativeToContentKey"),
  relativeToContentKey: z.guid().optional().describe("Required for 'before'/'after': the contentKey of the block to move next to. Must be in the same container (the property root, or the same Block Grid area). Ignored for 'first'/'last'."),
  culture: z.string().nullable().optional().describe("Culture code if the document property is variant"),
  segment: z.string().nullable().optional().describe("Segment if the document property is variant"),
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
  previewUrl: previewUrlSchema,
  validation: validationResultSchema,
});

const tool: ToolDefinition<typeof inputSchema, typeof outputSchema> = {
  name: "move-block",
  description: "Reorder a block within a BlockList, BlockGrid, or Rich Text property on a content page — e.g. \"move the testimonials section above the call to action\". Use inspect-blocks first to find the propertyAlias and the contentKeys. A block moves within its own container only: moving a block between Block Grid areas, or into or out of an area, isn't supported. Moving a block to where it already is succeeds with moved: false. Returns the container's new order with each block's element type and a short label, so you can confirm the move in plain words. Content pages only — for a block on a Library element use move-element-block. Changes are saved but NOT published.",
  inputSchema,
  outputSchema,
  slices: ["update", "move"],
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  handler: async ({ id, propertyAlias, contentKey, position, relativeToContentKey, culture, segment }) => {
    const target = toMoveTarget(position, relativeToContentKey);
    if (!target) {
      return createToolResultError(`relativeToContentKey is required when position is '${position}'. Use inspect-blocks to find the contentKey of the block to move next to.`);
    }

    const docResult = await chainCms("get-document-by-id", { id });
    if (!docResult.ok) return docResult.errorResult;
    const pageName = docResult.data.variants?.[0]?.name ?? "Unknown";
    const values = docResult.data.values ?? [];

    const moveResult = await chainCms("move-document-block", {
      documentId: id,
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
    const validation = await validateDocumentState(id);
    const baseMessage = describeMove(moved, position, `"${pageName}"`);
    const message = validation.valid
      ? baseMessage
      : `${baseMessage} — note: ${validation.errors.length} validation error(s) must be resolved before this page can be published`;

    return createToolResult({
      message,
      id,
      name: pageName,
      propertyAlias,
      contentKey,
      moved,
      blockOrder: await describeBlockOrder(values, propertyAlias, culture, segment, blockOrder),
      parentContentKey,
      areaKey,
      previewUrl: await fetchPreviewUrl(id),
      validation,
    });
  },
};

export default withStandardDecorators(tool);
