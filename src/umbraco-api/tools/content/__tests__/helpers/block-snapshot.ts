import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createEditorSnapshotResult, type SnapshotResult } from "../../../../../testing/snapshot-helpers.js";

const NORMALIZED_BLOCK_KEY = "<block-content-key>";

/**
 * Snapshot helper for block write tools. Normalises the page id (via the editor
 * snapshot helper) and the per-run block contentKey wherever it appears, including
 * inside message text.
 */
export function createBlockSnapshotResult(result: CallToolResult, pageId: string, blockKey?: string): SnapshotResult {
  const snapshot = createEditorSnapshotResult(result, pageId);
  const key = blockKey ?? (result?.structuredContent as { contentKey?: unknown } | undefined)?.contentKey;
  if (!key || typeof key !== "string") return snapshot;
  return JSON.parse(JSON.stringify(snapshot).split(key).join(NORMALIZED_BLOCK_KEY));
}
