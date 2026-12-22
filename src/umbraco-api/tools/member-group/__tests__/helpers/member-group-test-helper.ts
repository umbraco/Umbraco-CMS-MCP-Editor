/**
 * Member Group Test Helper
 */

import { mcpClientManager } from "../../../../mcp-client.js";
import { extractChainedResult } from "@umbraco-cms/mcp-server-sdk";
import type { CmsTools } from "@umbraco-cms/mcp-dev/tool-types";

type MemberGroupItem = CmsTools["get-member-group-root"]["output"]["items"][number];

export class MemberGroupTestHelper {
  /** List all member groups */
  static async listGroups(): Promise<MemberGroupItem[]> {
    const result = await mcpClientManager.callTool("cms", "get-member-group-root", {});
    if (result.isError) return [];
    const data = extractChainedResult(result) as CmsTools["get-member-group-root"]["output"] | undefined;
    return data?.items ?? [];
  }

  /** Delete a member group by ID */
  static async cleanup(id: string): Promise<void> {
    try {
      await mcpClientManager.callTool("cms", "delete-member-group", { id });
    } catch {
      // Best-effort
    }
  }

  /** Find a member group by name */
  static async findByName(name: string): Promise<MemberGroupItem | undefined> {
    const groups = await this.listGroups();
    return groups.find((g) => g.name === name);
  }

  /** Delete a member group by name */
  static async cleanupByName(name: string): Promise<void> {
    const group = await this.findByName(name);
    if (group?.id) {
      await this.cleanup(group.id);
    }
  }
}
