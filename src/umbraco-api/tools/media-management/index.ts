import { ToolCollectionExport } from "@umbraco-cms/mcp-server-sdk";
import { createUploadMediaTool } from "./post/upload-media.js";
import { getUploadMediaBase64MaxKib } from "./post/base64-max-kb.js";
import createMediaFolderTool from "./post/create-media-folder.js";
import moveMediaTool from "./put/move-media.js";
import deleteMediaTool from "./delete/delete-media.js";
import restoreMediaTool from "./put/restore-media.js";
import bulkMoveMediaTool from "./post/bulk-move-media.js";
import editMediaTool from "./put/edit-media.js";
import sortMediaChildrenTool from "./put/sort-media-children.js";

const collection: ToolCollectionExport = {
  metadata: {
    name: "media-management",
    displayName: "Media Management",
    description: "Upload, organise, delete, and restore media items",
  },
  // Rebuilt fresh on every call (not a cached singleton) so a hosted session
  // picks up this session's configured UMBRACO_BASE64_MAX_KB — see
  // post/base64-max-kb.ts.
  tools: () => [createUploadMediaTool(getUploadMediaBase64MaxKib()), createMediaFolderTool, moveMediaTool, deleteMediaTool, restoreMediaTool, bulkMoveMediaTool, editMediaTool, sortMediaChildrenTool],
};

export default collection;
