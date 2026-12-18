/**
 * Media Health Test Helper — static utility for finding media items to audit.
 * All tools in this collection are read-only.
 */

import { mcpClientManager } from "../../../../mcp-client.js";
import { extractChainedResult } from "@umbraco-cms/mcp-server-sdk";
import type { CmsTools } from "@umbraco-cms/mcp-dev/tool-types";

type MediaRootItem = CmsTools["get-media-root"]["output"]["items"][number];

export class MediaHealthTestHelper {
  /** Find root media items */
  static async listRootMedia(take = 10): Promise<MediaRootItem[]> {
    const cursor = btoa(JSON.stringify({ s: 0, t: take }));
    const result = await mcpClientManager.callTool("cms", "get-media-root", { cursor });
    if (result.isError) return [];
    const data = extractChainedResult(result) as CmsTools["get-media-root"]["output"] | undefined;
    return data?.items ?? [];
  }
}
