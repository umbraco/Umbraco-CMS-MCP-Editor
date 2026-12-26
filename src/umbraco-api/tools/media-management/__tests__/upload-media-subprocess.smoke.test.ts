import { describe, it, expect, afterEach } from "@jest/globals";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { setupTestEnvironment, MediaManagementTestHelper } from "./setup.js";
import { mcpServers } from "../../../../config/mcp-servers.js";

/**
 * Transport smoke test for media upload.
 *
 * The rest of the suite runs the chained CMS tools IN-PROCESS
 * (USE_IN_PROCESS_CMS) with an overridden global fetch/FormData. That path
 * diverges from how the local stdio deployment actually runs — it spawns the
 * `@umbraco-cms/mcp-dev` binary as a real subprocess that uses the runtime's
 * native fetch/FormData. A 17.4.x upload regression hid in exactly that gap:
 * the in-process path failed only because of a fetch/FormData realm mismatch
 * in the test harness, while the real subprocess upload worked fine.
 *
 * This test drives `create-media` through the REAL subprocess transport, using
 * the production spawn config (`mcpServers`), so an actual upload regression in
 * the chained CMS server can't pass unnoticed. It deliberately does NOT use the
 * in-process path. Cleanup uses the in-process helper — that's not what we're
 * exercising here.
 */

// Minimal 1x1 transparent PNG
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const NAME = "_Test Upload Media Subprocess Smoke";

describe("upload-media (real subprocess transport)", () => {
  setupTestEnvironment();

  afterEach(async () => {
    await MediaManagementTestHelper.cleanupByName(NAME);
  }, 30000);

  it("uploads a base64 image through the real CMS stdio subprocess", async () => {
    const cms = mcpServers.find((s) => s.name === "cms");
    if (!cms || !("command" in cms)) {
      throw new Error("cms subprocess chained server config must be present in mcpServers");
    }

    const transport = new StdioClientTransport({
      command: cms.command,
      args: cms.args ?? [],
      // Mirror StdioConnection.connect: merge process.env with the server's env.
      env: { ...process.env, ...(cms.env ?? {}) } as Record<string, string>,
    });
    const client = new Client({ name: "upload-media-smoke", version: "1.0.0" });
    await client.connect(transport);

    try {
      const result = (await client.callTool({
        name: "create-media",
        arguments: {
          sourceType: "base64",
          name: NAME,
          mediaTypeName: "Image",
          fileAsBase64: TINY_PNG_BASE64,
        },
      })) as {
        isError?: boolean;
        content?: Array<{ type?: string; text?: string }>;
        structuredContent?: { id?: string; name?: string };
      };

      // Success may arrive as structuredContent or as a text content item,
      // depending on the chained server's result mode. Accept either.
      const text = result.content?.find((c) => c.type === "text")?.text ?? "";
      const raw = `${text} ${JSON.stringify(result.structuredContent ?? {})}`;
      // The realm/transport class of bug surfaces as this exact server error.
      expect(raw).not.toContain("The File field is required");
      if (result.isError) {
        throw new Error(`create-media failed via subprocess: ${raw}`);
      }

      const data = result.structuredContent ?? (text ? (JSON.parse(text) as { id?: string; name?: string }) : {});
      expect(data.id).toBeTruthy();
      expect(data.name).toBe(NAME);
    } finally {
      await client.close();
    }
  }, 60000);
});

// #475: UMBRACO_BASE64_MAX_KB must reach the chained mcp-dev subprocess so it
// can raise create-media's base64 limit above the 10 KiB default. The SDK's
// process.env merge (and now the explicit listing in config/mcp-servers.ts)
// is what forwards it — this proves that passthrough actually works end to
// end against the real subprocess, not just that the env object is built
// correctly.
describe("upload-media base64 max KB (#475)", () => {
  setupTestEnvironment();

  const NAME_TOO_LARGE = "_Test Upload Media Base64 Too Large";
  const NAME_RAISED_LIMIT = "_Test Upload Media Base64 Raised Limit";

  // 11,000 bytes decoded (~10.74 KiB): over the 10 KiB default, under a 15 KiB raised limit.
  const OVERSIZE_BASE64 = Buffer.alloc(11000, 0x41).toString("base64");

  // Set by the "raised limit" test once it has the created item's id — the
  // rejected-upload test never creates anything, so there's nothing to clean
  // up by id there.
  let raisedLimitMediaId: string | undefined;

  afterEach(async () => {
    // The rejected-upload case never creates media; this is defensive only.
    await MediaManagementTestHelper.cleanupByName(NAME_TOO_LARGE);
    if (raisedLimitMediaId) {
      await MediaManagementTestHelper.cleanup(raisedLimitMediaId);
      raisedLimitMediaId = undefined;
    } else {
      await MediaManagementTestHelper.cleanupByName(NAME_RAISED_LIMIT);
    }
  }, 30000);

  async function uploadOversizeViaSubprocess(name: string, base64MaxKbEnv: string) {
    const cms = mcpServers.find((s) => s.name === "cms");
    if (!cms || !("command" in cms)) {
      throw new Error("cms subprocess chained server config must be present in mcpServers");
    }

    const transport = new StdioClientTransport({
      command: cms.command,
      args: cms.args ?? [],
      // Override any ambient UMBRACO_BASE64_MAX_KB so both cases are deterministic
      // regardless of what's already in the test runner's environment.
      env: { ...process.env, ...(cms.env ?? {}), UMBRACO_BASE64_MAX_KB: base64MaxKbEnv } as Record<string, string>,
    });
    const client = new Client({ name: "upload-media-base64-max-kb-smoke", version: "1.0.0" });
    await client.connect(transport);

    try {
      return (await client.callTool({
        name: "create-media",
        arguments: {
          sourceType: "base64",
          name,
          mediaTypeName: "File",
          fileAsBase64: OVERSIZE_BASE64,
        },
      })) as {
        isError?: boolean;
        content?: Array<{ type?: string; text?: string }>;
        structuredContent?: { id?: string; name?: string };
      };
    } finally {
      await client.close();
    }
  }

  it("rejects an over-10-KiB base64 upload with UMBRACO_BASE64_MAX_KB unset", async () => {
    const result = await uploadOversizeViaSubprocess(NAME_TOO_LARGE, "");
    const text = result.content?.find((c) => c.type === "text")?.text ?? "";

    expect(result.isError).toBeTruthy();
    expect(text).toContain("base64 upload rejected");
  }, 60000);

  it("accepts the same upload once UMBRACO_BASE64_MAX_KB raises the limit", async () => {
    const result = await uploadOversizeViaSubprocess(NAME_RAISED_LIMIT, "15");
    const text = result.content?.find((c) => c.type === "text")?.text ?? "";

    if (result.isError) {
      throw new Error(`create-media failed via subprocess: ${text}`);
    }
    const data = result.structuredContent ?? (text ? (JSON.parse(text) as { id?: string; name?: string }) : {});
    expect(data.id).toBeTruthy();
    expect(data.name).toBe(NAME_RAISED_LIMIT);
    raisedLimitMediaId = data.id;
  }, 60000);
});
