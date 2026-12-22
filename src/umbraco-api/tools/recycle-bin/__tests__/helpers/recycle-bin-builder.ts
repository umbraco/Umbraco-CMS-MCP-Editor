/**
 * Recycle Bin Builder — fluent API for creating trashed test fixtures.
 *
 * Creates a media folder (optionally with nested children) via the chained
 * create-media-folder tool, then moves it to the recycle bin via the
 * chained move-media-to-recycle-bin tool. Media is used rather than content
 * because media folders have no doc-type restrictions and are cheap to
 * create/destroy under any Umbraco install.
 */

import { mcpClientManager } from "../../../../mcp-client.js";
import { extractChainedResult } from "@umbraco-cms/mcp-server-sdk";
import { RecycleBinTestHelper } from "./recycle-bin-test-helper.js";

export class RecycleBinBuilder {
  private name: string | null = null;
  private childNames: string[] = [];
  private createdId: string | null = null;
  private createdChildIds: string[] = [];

  withName(name: string): RecycleBinBuilder {
    this.name = name;
    return this;
  }

  /**
   * Attach a nested child folder before trashing, so the fixture cascades.
   * Call it more than once to give the folder several children.
   */
  withNestedChild(childName: string): RecycleBinBuilder {
    this.childNames.push(childName);
    return this;
  }

  private async createMediaFolder(name: string, parentId?: string): Promise<string> {
    const args: Record<string, unknown> = { name };
    if (parentId) args.parentId = parentId;
    const result = await mcpClientManager.callTool("cms", "create-media-folder", args);
    if (result.isError) {
      throw new Error(`Failed to create media folder "${name}": ${JSON.stringify(extractChainedResult(result))}`);
    }
    const created = extractChainedResult(result);
    if (!created?.id) {
      throw new Error(`create-media-folder returned no id for "${name}"`);
    }
    return created.id;
  }

  /** Create the folder (plus children, if any) then move the parent to the recycle bin. */
  async create(): Promise<RecycleBinBuilder> {
    if (!this.name) {
      throw new Error("RecycleBinBuilder must have a name. Call withName() first.");
    }

    this.createdId = await this.createMediaFolder(this.name);

    for (const childName of this.childNames) {
      this.createdChildIds.push(await this.createMediaFolder(childName, this.createdId));
    }

    await RecycleBinTestHelper.trashMedia(this.createdId);
    return this;
  }

  getId(): string {
    if (!this.createdId) {
      throw new Error("No trashed item has been created yet. Call create() first.");
    }
    return this.createdId;
  }

  /** The first child's id, or null when no child was attached. */
  getChildId(): string | null {
    return this.createdChildIds[0] ?? null;
  }

  getChildIds(): string[] {
    return [...this.createdChildIds];
  }
}
