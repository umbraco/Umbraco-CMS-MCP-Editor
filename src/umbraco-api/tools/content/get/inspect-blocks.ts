import { z } from "zod";
import { withStandardDecorators, createToolResult, ToolDefinition } from "@umbraco-cms/mcp-server-sdk";
import { chainCms } from "../../../cms-chain.js";
import { collectBlockProperties } from "../../helpers/block-inspector.js";
import { buildPreviewUrl, previewUrlSchema } from "../../helpers/preview-url.js";


const inputSchema = {
  id: z.guid().describe("The ID of the page to inspect"),
  propertyAlias: z.string().optional().describe("Specific property alias to inspect. If omitted, all block-based properties are shown."),
};

const outputSchema = z.object({
  id: z.string(),
  name: z.string(),
  previewUrl: previewUrlSchema,
  blockProperties: z.array(z.object({
    propertyAlias: z.string().describe("The document property containing these blocks"),
    editorAlias: z.string().optional(),
    blocks: z.array(z.object({
      contentKey: z.string().describe("The block's unique key — use this with edit-block"),
      contentTypeKey: z.string().describe("The block's element type ID"),
      settingsKey: z.string().optional().describe("The key of the block's settings entry. Absent when the block has no settings."),
      settings: z.array(z.object({
        alias: z.string(),
        value: z.any(),
      })).optional().describe("The block's current settings values (appearance, visibility rules and the like). Present when the block has a settings entry. Change them with edit-block and blockType 'settings'."),
      parentContentKey: z.string().optional().describe("Block Grid only: the contentKey of the block whose area holds this block. Absent for blocks at the property root."),
      areaKey: z.string().optional().describe("Block Grid only: the key of the area (inside parentContentKey) that holds this block. Absent for blocks at the property root."),
      orphaned: z.literal(true).optional().describe("Present (true) only when the block's content exists but nothing in the layout/markup places it, so it isn't displayed. Orphaned blocks are listed after the displayed ones."),
      duplicate: z.literal(true).optional().describe("Present (true) only on an extra content entry that reuses another block's contentKey. Umbraco displays the last entry for a key; marked copies aren't displayed and can't be targeted separately by contentKey."),
      properties: z.array(z.object({
        alias: z.string(),
        value: z.any(),
      })),
    })).describe("The blocks in display order (BlockGrid: each block, then the blocks in its areas, each carrying parentContentKey/areaKey), followed by any orphaned or duplicate entries"),
  })),
});

const tool: ToolDefinition<typeof inputSchema, typeof outputSchema> = {
  name: "inspect-blocks",
  description: "Inspect the block structure of a content page. Shows each block's type, unique key, property values, and settings values. Use this to understand how content is structured inside BlockList, BlockGrid, or Rich Text properties before using edit-block to make changes. Blocks are listed in display order; Block Grid blocks inside an area carry parentContentKey and areaKey. Entries marked orphaned (content nothing places) or duplicate (a repeated contentKey) aren't displayed on the site.",
  inputSchema,
  outputSchema,
  slices: ["read"],
  annotations: { readOnlyHint: true },
  handler: async ({ id, propertyAlias }) => {
    const result = await chainCms("get-document-by-id", { id });
    if (!result.ok) return result.errorResult;
    const doc = result.data;

    const blockProperties = collectBlockProperties(doc.values ?? [], propertyAlias);

    return createToolResult({
      id: doc.id,
      name: doc.variants?.[0]?.name ?? "Unknown",
      previewUrl: buildPreviewUrl(doc.id),
      blockProperties,
    });
  },
};

export default withStandardDecorators(tool);
