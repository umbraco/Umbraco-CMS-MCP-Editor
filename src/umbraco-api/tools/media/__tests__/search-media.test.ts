import { describe, it, expect } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  createSnapshotResult,
  getStructuredContent,
  MediaBuilder,
} from "./setup.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";

import searchMediaTool from "../get/search-media.js";

// Unique to this suite so media created concurrently by other suites (e.g.
// get-media / list-media-children's "_Test ... Image" items) can't match it.
const TEST_FOLDER_NAME = "_Test Search Media Folder Zq7";

describe("search-media", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();

  it("should search media and return results", async () => {
    const folder = await new MediaBuilder().withName(TEST_FOLDER_NAME).create();

    try {
      const result = await callTool(
        searchMediaTool,
        { query: TEST_FOLDER_NAME, parentId: undefined },
        extra,
      );

      expect(result.isError).toBeFalsy();
      const data = getStructuredContent(result) as {
        items: { id: string; mediaType: string }[];
      };
      expect(data.items.map((item) => item.id)).toEqual([folder.getId()]);

      // createSnapshotResult treats `mediaType` as an id-reference object;
      // restore this tool's plain-string alias before snapshotting.
      const snapshot = createSnapshotResult(result, folder.getId());
      snapshot.structuredContent.items[0].mediaType = data.items[0].mediaType;
      expect(snapshot).toMatchSnapshot();
    } finally {
      await folder.delete();
    }
  }, 30000);

  it("should return empty results for nonsense query", async () => {
    const result = await callTool(
      searchMediaTool,
      { query: "xyznonexistentmedia99999", parentId: undefined },
      extra,
    );

    expect(createSnapshotResult(result)).toMatchSnapshot();
  }, 30000);
});
