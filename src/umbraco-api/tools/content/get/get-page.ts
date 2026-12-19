import { z } from "zod";
import { withStandardDecorators, createToolResult, ToolDefinition } from "@umbraco-cms/mcp-server-sdk";
import { chainCms } from "../../../cms-chain.js";
import { buildPreviewUrl, fetchPublishedUrls, previewUrlSchema, publishedUrlsSchema } from "../../helpers/preview-url.js";


const inputSchema = {
  id: z.guid().describe("The unique ID of the page to retrieve"),
};

const outputSchema = z.object({
  id: z.string(),
  name: z.string(),
  documentType: z.object({ id: z.string() }),
  values: z.array(z.object({ alias: z.string(), value: z.any() }).passthrough()).describe("Content field values"),
  variants: z.array(z.object({ name: z.string() }).passthrough()).describe("Language/culture variants"),
  previewUrl: previewUrlSchema,
  publishedUrls: publishedUrlsSchema,
});

/** The fields a block-bearing property value may carry; all optional until checked. */
interface BlockShapedValue {
  contentData?: unknown;
  settingsData?: unknown;
  markup?: unknown;
  blocks?: { contentData?: unknown } | null;
}

/**
 * Check if a value is block-based content and return a summary instead of the raw data.
 */
function summariseIfBlock(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const v = value as BlockShapedValue;

  // BlockList/BlockGrid
  if (Array.isArray(v.contentData) && Array.isArray(v.settingsData)) {
    return {
      _blockSummary: true,
      blockCount: v.contentData.length,
      hint: "Use inspect-blocks to see block details and edit-block to update block content",
    };
  }

  // RTE with blocks
  if (typeof v.markup === "string" && v.blocks && Array.isArray(v.blocks.contentData)) {
    const blockCount = v.blocks.contentData.length;
    return {
      _blockSummary: true,
      markup: v.markup,
      blockCount,
      hint: blockCount > 0 ? "Use inspect-blocks to see embedded block details" : undefined,
    };
  }

  return value;
}

const tool: ToolDefinition<typeof inputSchema, typeof outputSchema> = {
  name: "get-page",
  description: "Get the full details of a content page including all its fields and values. Non-block properties are returned as-is. Block-based properties (BlockList, BlockGrid, Rich Text) are summarised with a block count — use inspect-blocks to see their full structure. Use this after search-content to see what a page contains.",
  inputSchema,
  outputSchema,
  slices: ["read"],
  annotations: { readOnlyHint: true },
  handler: async ({ id }) => {
    const result = await chainCms("get-document-by-id", { id });
    if (!result.ok) return result.errorResult;
    const doc = result.data;
    return createToolResult({
      id: doc.id,
      name: doc.variants?.[0]?.name ?? "Unknown",
      documentType: { id: doc.documentType?.id },
      values: (doc.values ?? []).map((v) => ({
        ...v,
        value: summariseIfBlock(v.value),
      })),
      variants: doc.variants ?? [],
      previewUrl: buildPreviewUrl(doc.id),
      // Umbraco 18's get-document-by-id response no longer carries `urls` —
      // published URLs now come only from the separate get-document-urls
      // endpoint via fetchPublishedUrls.
      publishedUrls: await fetchPublishedUrls(id),
    });
  },
};

export default withStandardDecorators(tool);
