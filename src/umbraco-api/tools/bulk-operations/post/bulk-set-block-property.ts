import { z } from "zod";
import { withStandardDecorators, createToolResult, ToolDefinition, encodeCursor, requestApproval } from "@umbraco-cms/mcp-server-sdk";
import { chainCms } from "../../../cms-chain.js";
import {
  validateBulkIds,
  parseBulkError,
  SKIPPED_SENTINEL,
  type BulkItemDetail,
} from "../../helpers/bulk-handler.js";
import {
  blockPropertyAliasSchema,
  classifyBlockUpdateResults,
  enrichBlockNotFoundError,
  type WalkableValue,
} from "../../helpers/block-inspector.js";
import { fetchPreviewUrl, previewUrlSchema } from "../../helpers/preview-url.js";
import { validateDocumentState, validationResultSchema, type ValidationResult } from "../../helpers/validate-document.js";

const inputSchema = {
  ids: z.array(z.guid()).min(1).max(10).describe("The IDs of the pages to update (max 10)"),
  contentTypeKey: z.guid().describe("The block element type key to target. Use inspect-blocks to find this."),
  propertyAlias: z.string().describe("The document property alias containing the blocks (e.g. 'contentRows'). Use inspect-blocks to find this."),
  values: z.array(z.object({
    alias: blockPropertyAliasSchema.describe("The property alias within the block"),
    value: z.any().describe("The new value for the property"),
  })).min(1).describe("Properties to update on every matching block"),
  culture: z.string().nullable().optional().describe("Culture code if the document property is variant"),
  segment: z.string().nullable().optional().describe("Segment if the document property is variant"),
};

const outputSchema = z.object({
  message: z.string(),
  results: z.array(z.object({
    id: z.string(),
    name: z.string(),
    success: z.boolean(),
    blocksUpdated: z.number(),
    previousVersionId: z.string().optional(),
    error: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    previewUrl: previewUrlSchema.optional(),
    validation: validationResultSchema.optional(),
    warnings: z.array(z.string()).optional(),
  })),
  successCount: z.number(),
  failureCount: z.number(),
  skippedCount: z.number(),
  totalBlocksUpdated: z.number(),
});

interface BlockMatch {
  contentKey: string;
}

function isBlockListOrGridValue(value: any): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Array.isArray(value.contentData)
  );
}

function isRteWithBlocks(value: any): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof value.markup === "string" &&
    value.blocks !== null &&
    typeof value.blocks === "object" &&
    Array.isArray(value.blocks?.contentData)
  );
}

function findMatchingBlocks(doc: any, propertyAlias: string, contentTypeKey: string): BlockMatch[] {
  const allValues: Array<{ alias: string; value: any }> = doc.values ?? [];
  const prop = allValues.find((v: any) => v.alias === propertyAlias);
  if (!prop) return [];

  let contentData: any[] = [];
  if (isBlockListOrGridValue(prop.value)) {
    contentData = prop.value.contentData;
  } else if (isRteWithBlocks(prop.value)) {
    contentData = prop.value.blocks.contentData;
  }

  return contentData
    .filter((block: any) => block.contentTypeKey === contentTypeKey)
    .map((block: any) => ({ contentKey: block.key ?? "" }))
    .filter((b) => b.contentKey !== "");
}

const tool: ToolDefinition<typeof inputSchema, typeof outputSchema> = {
  name: "bulk-set-block-property",
  description: "Update properties on blocks of a specific type across multiple pages (max 10). Targets all blocks matching the given element type within the specified property. Use inspect-blocks first on a sample page to find contentTypeKey and propertyAlias. For non-string property values inside the block (media pickers, content pickers, image cropper, slider, color, date, etc.) call get-property-value-template with the editor alias first to see the expected JSON shape. Changes are saved but NOT published. You will be asked to confirm before updating. Each successful per-page result includes a previewUrl (parent page draft preview) and a `validation` outcome — if `valid` is false the changes were saved but the page cannot be published until the listed errors are resolved; if `available` is false, validation itself could not be run (e.g. a permission/auth problem) and publishability is unconfirmed, not failed.",
  inputSchema,
  outputSchema,
  slices: ["update"],
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  handler: async ({ ids, contentTypeKey, propertyAlias, values, culture, segment }, extra) => {
    const validationError = validateBulkIds(ids);
    if (validationError) return createToolResult({
      message: validationError.message,
      results: [],
      successCount: validationError.successCount,
      failureCount: validationError.failureCount,
      skippedCount: validationError.skippedCount,
      totalBlocksUpdated: 0,
    });

    const items: BulkItemDetail[] = [];
    const pageBlocks = new Map<string, BlockMatch[]>();
    const docValuesByItem = new Map<string, WalkableValue[]>();

    for (const id of ids) {
      const docResult = await chainCms("get-document-by-id", { id });
      if (!docResult.ok) continue;
      const doc = docResult.data;
      const name = doc.variants?.[0]?.name ?? "Unknown";

      const versionResult = await chainCms("get-document-version", {
        documentId: id, cursor: encodeCursor({ s: 0, t: 1 }),
      });
      const versionData: any = versionResult.ok ? versionResult.data : null;
      const currentVersionId = versionData?.items?.[0]?.id ?? "";

      items.push({ id, name, currentVersionId });
      pageBlocks.set(id, findMatchingBlocks(doc, propertyAlias, contentTypeKey));
      // Kept for enrichBlockNotFoundError — a "Blocks not found" error from the
      // chained tool (stale contentKey from a change between this fetch and the
      // update below) can list contentTypeKey for each available block without
      // a second lookup.
      docValuesByItem.set(id, doc.values ?? []);
    }

    if (items.length === 0) {
      return createToolResult({
        message: "Could not fetch page details",
        results: [],
        successCount: 0,
        failureCount: 0,
        skippedCount: 0,
        totalBlocksUpdated: 0,
      });
    }

    const totalBlocks = Array.from(pageBlocks.values()).reduce((sum, blocks) => sum + blocks.length, 0);
    const pagesWithBlocks = items.filter(i => (pageBlocks.get(i.id)?.length ?? 0) > 0);

    const fieldNames = values.map((v) => v.alias);
    const nameList = items.map(i => {
      const count = pageBlocks.get(i.id)?.length ?? 0;
      return `- ${i.name} (${count} block${count !== 1 ? "s" : ""})`;
    }).join("\n");
    const message = `Update ${fieldNames.length} field(s) on ${totalBlocks} block(s) across ${pagesWithBlocks.length} page(s):\n${nameList}\nFields: ${fieldNames.join(", ")}\nChanges will be saved but not published.`;

    if (!await requestApproval(extra, message)) {
      return createToolResult({
        message: "Cancelled",
        results: [],
        successCount: 0,
        failureCount: 0,
        skippedCount: 0,
        totalBlocksUpdated: 0,
      });
    }

    const results: Array<{
      id: string;
      name: string;
      success: boolean;
      blocksUpdated: number;
      previousVersionId?: string;
      error?: unknown;
      previewUrl?: { url: string; requiresBackofficeAuth: true } | null;
      validation?: ValidationResult;
      warnings?: string[];
    }> = [];
    let stopped = false;
    let totalBlocksUpdated = 0;

    for (const item of items) {
      if (stopped) {
        results.push({
          id: item.id,
          name: item.name,
          success: false,
          blocksUpdated: 0,
          previousVersionId: item.currentVersionId || undefined,
          error: SKIPPED_SENTINEL,
        });
        continue;
      }

      const blocks = pageBlocks.get(item.id) ?? [];
      if (blocks.length === 0) {
        results.push({
          id: item.id,
          name: item.name,
          success: true,
          blocksUpdated: 0,
          previousVersionId: item.currentVersionId || undefined,
        });
        continue;
      }

      const propsTuple = values.map(v => ({ alias: v.alias, value: v.value })) as [
        { alias: string; value: any }, ...{ alias: string; value: any }[]
      ];
      const updates = blocks.map(block => ({
        contentKey: block.contentKey,
        blockType: "content" as const,
        properties: propsTuple,
      })) as [
        { contentKey: string; blockType: "content"; properties: typeof propsTuple },
        ...{ contentKey: string; blockType: "content"; properties: typeof propsTuple }[]
      ];
      const updateResult = await chainCms("update-block-property", {
        documentId: item.id,
        propertyAlias,
        culture: culture ?? null,
        segment: segment ?? null,
        updates,
      });

      if (!updateResult.ok) {
        const enriched = enrichBlockNotFoundError(
          updateResult.errorResult,
          docValuesByItem.get(item.id) ?? [],
          { propertyAlias },
        );
        results.push({
          id: item.id,
          name: item.name,
          success: false,
          blocksUpdated: 0,
          previousVersionId: item.currentVersionId || undefined,
          error: parseBulkError(enriched),
        });
        stopped = true;
      } else {
        // `update-block-property`'s top-level `success` is always true once the
        // call itself completes, and even a per-block result's own `success`
        // flag can't be trusted alone: upstream sets it to
        // `totalProcessed > 0 || errors.length === 0`, so a block with one
        // valid alias and one invalid one still reads `success: true` with
        // `errors` populated, and a block where nothing was written and no
        // error was recorded either reads `success: true, errors: []`.
        // Comparing how many properties were actually written across every
        // matched block against how many were requested (`blocks.length *
        // values.length`) is the only check that catches both — see
        // `classifyBlockUpdateResults`'s own doc comment for the full case
        // list. `edit-block.ts` and `edit-element-block.ts` use the same
        // helper, for the same reason.
        const blockResults = updateResult.data.results;
        if (!blockResults || blockResults.length === 0) {
          results.push({
            id: item.id,
            name: item.name,
            success: false,
            blocksUpdated: 0,
            previousVersionId: item.currentVersionId || undefined,
            error: "update-block-property returned no per-block result — cannot confirm the write succeeded.",
          });
          stopped = true;
        } else {
          const classification = classifyBlockUpdateResults(blockResults, blocks.length * values.length, fieldNames, blocks.length);
          if (classification.outcome === "clean") {
            totalBlocksUpdated += blocks.length;
            results.push({
              id: item.id,
              name: item.name,
              success: true,
              blocksUpdated: blocks.length,
              previousVersionId: item.currentVersionId || undefined,
              ...(classification.warnings.length ? { warnings: classification.warnings } : {}),
            });
          } else {
            // Blocks that wrote at least one property did save something, even
            // though this page's overall row is marked failed — count them.
            totalBlocksUpdated += classification.updatedEntryCount;
            const totalProperties = blocks.length * values.length;
            results.push({
              id: item.id,
              name: item.name,
              success: false,
              blocksUpdated: classification.updatedEntryCount,
              previousVersionId: item.currentVersionId || undefined,
              error: classification.outcome === "failed"
                ? `Block update failed: ${classification.detail}`
                : {
                  message: `Block update partially failed: ${classification.processedCount} of ${totalProperties} propert${totalProperties === 1 ? "y" : "ies"} saved, across ${classification.updatedEntryCount} of ${blockResults.length} block(s)`
                    + (classification.unresolvedBlockCount > 0
                      ? ` (${classification.unresolvedBlockCount} matched block(s) could not be located — likely changed concurrently; rerun this tool to retarget them)`
                      : "")
                    + ` — ${classification.detail}`,
                  savedFields: classification.savedFields,
                  failedFields: classification.failedFields,
                  ...(classification.savedFields.length > 0
                    ? { note: "savedFields were written to the document and must not be retried." }
                    : {}),
                },
              ...(classification.warnings.length ? { warnings: classification.warnings } : {}),
            });
            stopped = true;
          }
        }
      }
    }

    // Decorate rows that actually changed the document — including a partial
    // write, which still saved the valid alias — with validation outcome +
    // preview URL. Sequential to avoid hammering the backoffice at the 10-item cap.
    for (const row of results) {
      if (row.blocksUpdated === 0) continue;
      row.validation = await validateDocumentState(row.id);
      row.previewUrl = await fetchPreviewUrl(row.id);
    }

    const successCount = results.filter(r => r.success).length;
    const failureCount = results.filter(r => !r.success && r.error !== SKIPPED_SENTINEL).length;
    const skippedCount = results.filter(r => r.error === SKIPPED_SENTINEL).length;

    return createToolResult({
      message: `Updated ${totalBlocksUpdated} block(s) across ${successCount} of ${results.length} pages`,
      results,
      successCount,
      failureCount,
      skippedCount,
      totalBlocksUpdated,
    });
  },
};

export default withStandardDecorators(tool);
