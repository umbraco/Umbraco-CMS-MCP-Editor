import { describe, it, expect, afterEach } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  MediaManagementTestHelper,
} from "./setup.js";
import createMediaFolderTool from "../post/create-media-folder.js";
import { getToolOutput } from "../../../../testing/tool-output.js";

const TEST_FOLDER_NAME = "_Test Create Media Folder";

describe("create-media-folder", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();

  afterEach(async () => {
    await MediaManagementTestHelper.cleanupByName(TEST_FOLDER_NAME);
  }, 30000);

  it("should create a media folder", async () => {
    const result = await createMediaFolderTool.handler(
      { name: TEST_FOLDER_NAME, parentId: undefined },
      extra,
    );

    const data = getToolOutput(createMediaFolderTool, result);
    expect(data).toBeDefined();
    expect(data.message).toContain("Created");
    expect(data.name).toBe(TEST_FOLDER_NAME);
  }, 30000);
});
