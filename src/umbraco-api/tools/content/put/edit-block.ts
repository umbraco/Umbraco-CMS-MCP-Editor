import { z } from "zod";
import { withStandardDecorators, createToolResult, createToolResultError, ToolDefinition } from "@umbraco-cms/mcp-server-sdk";
import { chainCms } from "../../../cms-chain.js";
import { blockPropertyAliasSchema, classifyBlockUpdateResults, enrichBlockNotFoundError, findSettingsKey, isRteWithBlocks } from "../../helpers/block-inspector.js";
import { findLayoutEntry, getBlockContainer } from "../../helpers/library-blocks.js";
import { fetchPreviewUrl, previewUrlSchema } from "../../helpers/preview-url.js";
import { validateDocumentState, validationResultSchema, describeValidationOutcome } from "../../helpers/validate-document.js";

const inputSchema = {
  id: z.guid().describe("The ID of the page containing the block"),
  propertyAlias: z.string().describe("The document property alias containing the blocks (e.g. 'mainContent'). Use inspect-blocks to find this."),
  contentKey: z.guid().describe("The unique key of the block to edit. Use inspect-blocks to find this."),
  values: z.array(z.object({
    alias: blockPropertyAliasSchema.describe("The property alias within the block"),
    value: z.any().describe("The new value for the property"),
  })).describe("Properties to update within the block"),
  blockType: z.enum(["content", "settings"]).optional().describe("Whether to update the block's content or its settings. Defaults to 'content'."),
  culture: z.string().nullable().optional().describe("Culture code if the document property is variant"),
  segment: z.string().nullable().optional().describe("Segment if the document property is variant"),
};

const outputSchema = z.object({
  message: z.string(),
  id: z.string(),
  name: z.string(),
  contentKey: z.string(),
  updatedFields: z.array(z.string()),
  previewUrl: previewUrlSchema,
  validation: validationResultSchema,
  warnings: z.array(z.string()).optional(),
});

const tool: ToolDefinition<typeof inputSchema, typeof outputSchema> = {
  name: "edit-block",
  description: "Update properties within a specific block (BlockList, BlockGrid, or Rich Text block). Use inspect-blocks first to find the propertyAlias and contentKey. A block inspect-blocks marks orphaned isn't displayed, so editing it won't change the rendered page. Pass blockType='settings' to edit a block's settings instead of its content. For non-block page properties, use edit-page instead. Content pages only — for a block on a Library element use inspect-element-blocks then edit-element-block, not this tool. For structured property values inside the block (media pickers, content pickers, image cropper, slider, color, date, etc.) call get-property-value-template with the editor alias first to see the expected JSON shape. Culture/segment applies to the document property level — use separate calls for mixed-variant blocks. Changes are saved but NOT published. The response includes a `validation` field — if `validation.valid` is false the changes were saved but the parent page cannot be published until the listed errors are resolved; if `validation.available` is false, validation itself could not be run (e.g. a permission/auth problem) and publishability is unconfirmed, not failed.",
  inputSchema,
  outputSchema,
  slices: ["update"],
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  handler: async ({ id, propertyAlias, contentKey, values, blockType, culture, segment }) => {
    const docResult = await chainCms("get-document-by-id", { id });
    if (!docResult.ok) return docResult.errorResult;
    const pageName = docResult.data.variants?.[0]?.name ?? "Unknown";
    const fieldNames = values.map((v) => v.alias);
    const resolvedBlockType = blockType ?? "content";

    // A block's settings live in a separate `settingsData` entry under its own
    // key, and update-block-property addresses blocks by that key — so for a
    // settings edit, translate the caller's contentKey (what inspect-blocks
    // reports) into the paired settingsKey.
    let targetKey = contentKey;
    const rawValue = (docResult.data.values ?? []).find(
      (v) => v.alias === propertyAlias && (v.culture ?? null) === (culture ?? null) && (v.segment ?? null) === (segment ?? null),
    )?.value;
    const container = isRteWithBlocks(rawValue) ? (rawValue as { blocks: unknown }).blocks : rawValue;

    // A Library-linked block's content lives on the Element, not the page —
    // only its settings are local. Point at the right tool instead of failing.
    const located = getBlockContainer(rawValue);
    const libraryEntry = located ? findLayoutEntry(located.container, contentKey) : undefined;
    if (resolvedBlockType === "content" && libraryEntry?.isExternalContent === true) {
      return createToolResultError(
        `Block ${contentKey} in property "${propertyAlias}" is linked to Library Element '${libraryEntry.contentKey}', so its content is shared and lives on the Element. Edit it with edit-element (the change shows on every page using it), or use disconnect-block-from-library first to give this page its own copy. Its settings are local to this page — pass blockType: "settings" to edit those.`,
      );
    }

    if (resolvedBlockType === "settings") {
      const settingsKey = findSettingsKey(container, contentKey);
      if (!settingsKey) {
        return createToolResultError(
          `Block ${contentKey} in property "${propertyAlias}" has no settings entry, so its settings cannot be edited. Use inspect-blocks to check for a settingsKey, or omit blockType to edit the block's content.`,
        );
      }
      targetKey = settingsKey;
    }

    const propsTuple = values.map(v => ({ alias: v.alias, value: v.value })) as [
      { alias: string; value: unknown }, ...{ alias: string; value: unknown }[]
    ];
    const updateResult = await chainCms("update-block-property", {
      documentId: id,
      propertyAlias,
      culture: culture ?? null,
      segment: segment ?? null,
      updates: [{
        contentKey: targetKey,
        blockType: resolvedBlockType,
        properties: propsTuple,
      }],
    });
    if (!updateResult.ok) {
      return enrichBlockNotFoundError(updateResult.errorResult, docResult.data.values ?? [], {
        propertyAlias,
        note: "A block's settingsKey (reported by inspect-blocks) is not a valid contentKey — pass the block's contentKey together with blockType: \"settings\" to edit its settings instead.",
      });
    }

    // `update-block-property`'s top-level `success` is always true once the
    // call itself completes, and even a per-block result's own `success` flag
    // can't be trusted alone: upstream sets it to
    // `totalProcessed > 0 || errors.length === 0`, so a block with one valid
    // alias and one invalid one still reads `success: true` with `errors`
    // populated, and a block where nothing was written and no error was
    // recorded either (e.g. an alias that only produced a `warnings` entry)
    // reads `success: true, errors: []`. Comparing how many properties were
    // actually written (`updatedCount`/`addedCount`) against how many were
    // requested is the only check that catches both — see
    // `classifyBlockUpdateResults`'s own doc comment for the full case list.
    // `edit-element-block.ts` and `bulk-set-block-property.ts` use the same
    // helper, for the same reason.
    const results = updateResult.data.results;
    if (!results || results.length === 0) {
      return createToolResultError(
        "update-block-property returned no per-block result — cannot confirm the write succeeded.",
      );
    }
    const classification = classifyBlockUpdateResults(results, fieldNames.length, fieldNames, 1);
    if (classification.outcome === "failed") {
      return createToolResultError(
        `Block update failed: ${classification.detail || updateResult.data.message || "no detail returned"}`,
      );
    }
    if (classification.outcome === "partial") {
      return createToolResultError({
        message: `Block update partially failed: ${classification.processedCount} of ${fieldNames.length} field(s) saved — ${classification.detail}`,
        savedFields: classification.savedFields,
        failedFields: classification.failedFields,
        ...(classification.savedFields.length > 0
          ? { note: "savedFields were written to the document and must not be retried." }
          : {}),
        ...(classification.warnings.length ? { warnings: classification.warnings } : {}),
        validation: await validateDocumentState(id),
        previewUrl: await fetchPreviewUrl(id),
      });
    }

    const warnings = classification.warnings;
    const validation = await validateDocumentState(id);
    const target = resolvedBlockType === "settings" ? "settings" : "content";
    const baseMessage = `Updated ${fieldNames.length} field(s) in block ${target} on "${pageName}" (saved, not published)`;
    const message = describeValidationOutcome(baseMessage, validation);

    return createToolResult({
      message,
      id,
      name: pageName,
      contentKey,
      updatedFields: fieldNames,
      previewUrl: await fetchPreviewUrl(id),
      validation,
      ...(warnings.length ? { warnings } : {}),
    });
  },
};

export default withStandardDecorators(tool);
