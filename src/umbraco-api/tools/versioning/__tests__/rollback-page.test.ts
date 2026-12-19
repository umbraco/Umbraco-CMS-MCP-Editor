import { describe, it, expect, beforeAll, afterAll, beforeEach } from "@jest/globals";
import { z } from "zod";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  initVersioningTestState,
  createElicitation,
  expectElicitationCancel,
} from "./setup.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";
import listVersionsTool from "../get/list-versions.js";
import rollbackPageTool from "../post/rollback-page.js";
import { getToolOutput } from "../../../../testing/tool-output.js";

const elicitation = createElicitation();

describe("rollback-page", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();
  let testPageId: string;

  beforeAll(async () => {
    const state = await initVersioningTestState(extra);
    testPageId = state.testPageId;
  }, 60000);

  afterAll(() => { elicitation.cleanup(); });
  beforeEach(() => { elicitation.reset(); });

  it("should rollback to a previous version", async () => {
    const versionsResult = await callTool(listVersionsTool, { id: testPageId }, extra);
    const versionsData = getToolOutput(listVersionsTool, versionsResult);

    // Rollback needs a previous version of the demo-site root page to target.
    expect(versionsData?.versions?.length ?? 0).toBeGreaterThanOrEqual(2);

    const targetVersion = versionsData.versions[1];
    const result = await callTool(
      rollbackPageTool,
      { id: testPageId, versionId: targetVersion.versionId, culture: undefined },
      extra,
    );

    const data = getToolOutput(rollbackPageTool, result);
    expect(data).toBeDefined();
    expect(data.message).toContain("Rolled back");
    expect(data.id).toBe(testPageId);
    expect(data.versionId).toBe(targetVersion.versionId);
  }, 30000);

  it("input schema accepts Umbraco sequential GUID versionId format", async () => {
    // Umbraco emits version IDs like "000005e3-0000-0000-0000-000000000000" —
    // permissive GUIDs without RFC 4122 version/variant nibbles. rollback-page's
    // schema must use z.guid() not z.string().uuid() to accept them.
    const inputSchema = z.object({
      id: rollbackPageTool.inputSchema!.id,
      versionId: rollbackPageTool.inputSchema!.versionId,
      culture: rollbackPageTool.inputSchema!.culture,
    });

    const sampleVersionId = "000005e3-0000-0000-0000-000000000000";
    const result = inputSchema.safeParse({
      // Page key with non-RFC version/variant nibbles (#360) — must also pass.
      id: "42d9a83d-5d30-5407-d6d2-be57b1161476",
      versionId: sampleVersionId,
    });
    expect(result.success).toBe(true);
  });

  it("input schema rejects non-GUID-shaped versionId", () => {
    const inputSchema = z.object({
      id: rollbackPageTool.inputSchema!.id,
      versionId: rollbackPageTool.inputSchema!.versionId,
      culture: rollbackPageTool.inputSchema!.culture,
    });

    const result = inputSchema.safeParse({
      id: "11111111-1111-4111-8111-111111111111",
      versionId: "not-a-guid",
    });
    expect(result.success).toBe(false);
  });

  it("should cancel rollback when elicitation is rejected", async () => {
    const versionsResult = await callTool(listVersionsTool, { id: testPageId }, extra);
    const versionsData = getToolOutput(listVersionsTool, versionsResult);

    elicitation.rejectAll();

    const targetVersion = versionsData.versions[0];
    await expectElicitationCancel(() =>
      callTool(
        rollbackPageTool,
        { id: testPageId, versionId: targetVersion.versionId, culture: undefined },
        extra,
      ),
    );
  }, 30000);
});
