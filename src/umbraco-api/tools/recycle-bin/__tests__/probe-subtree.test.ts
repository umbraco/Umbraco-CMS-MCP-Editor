/**
 * probeSubtree Integration Tests
 *
 * The probe stops walking at a cap and reports whether it was cut short.
 * A subtree that holds exactly `limit` items is complete, so it must not be
 * reported as truncated: that drives the "N+ items… may be higher" wording in
 * the permanent-delete confirmation.
 */

import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import { setupTestEnvironment, RecycleBinBuilder, RecycleBinTestHelper } from "./setup.js";
import { probeSubtree } from "../helpers.js";

const TEST_FOLDER_NAME = "_Test ProbeSubtree RecycleBin";
const CHILD_NAMES = ["_Test ProbeSubtree Child A", "_Test ProbeSubtree Child B"];

describe("probeSubtree", () => {
  setupTestEnvironment();

  let folderId: string;

  beforeAll(async () => {
    // Trashed folder with exactly two descendants (two child folders, no grandchildren).
    const trashed = await new RecycleBinBuilder()
      .withName(TEST_FOLDER_NAME)
      .withNestedChild(CHILD_NAMES[0])
      .withNestedChild(CHILD_NAMES[1])
      .create();
    folderId = trashed.getId();
    expect(trashed.getChildIds()).toHaveLength(2);
  }, 30000);

  afterAll(async () => {
    if (folderId) await RecycleBinTestHelper.cleanupById("media", folderId);
  }, 30000);

  it("should not report truncation when the walk finishes under the cap", async () => {
    const probe = await probeSubtree("media", folderId, 3);
    expect(probe.descendantCount).toBe(2);
    expect(probe.truncated).toBe(false);
    expect([...probe.sampleNames].sort()).toEqual([...CHILD_NAMES].sort());
  }, 30000);

  it("should not report truncation when the subtree is exactly the cap", async () => {
    const probe = await probeSubtree("media", folderId, 2);
    expect(probe.descendantCount).toBe(2);
    expect(probe.truncated).toBe(false);
  }, 30000);

  it("should report truncation when items are left unwalked", async () => {
    const probe = await probeSubtree("media", folderId, 1);
    expect(probe.descendantCount).toBe(1);
    expect(probe.truncated).toBe(true);
  }, 30000);
});
