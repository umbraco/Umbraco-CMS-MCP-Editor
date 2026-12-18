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

// Unique to this suite so media other suites create (e.g. get-media's
// "_Test Get Media Image") can't match the search.
const TEST_FOLDER_NAME = "_Test Search Media Folder Zq7";

type SearchData = { items: { id: string; mediaType: string }[] };

describe("search-media", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();

  it("should search media and return results", async () => {
    const folder = await new MediaBuilder().withName(TEST_FOLDER_NAME).create();

    try {
      // Umbraco 19's collection filter is backed by a search index that is
      // updated asynchronously, so a just-created item takes ~1-2s to become
      // searchable. Poll until it shows up (or give up and assert below).
      let result;
      let data: SearchData = { items: [] };
      for (let attempt = 0; attempt < 20; attempt++) {
        result = await callTool(
          searchMediaTool,
          { query: TEST_FOLDER_NAME, parentId: undefined },
          extra,
        );
        expect(result.isError).toBeFalsy();
        data = getStructuredContent(result) as SearchData;
        if (data.items.length > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }

      expect(data.items.map((item) => item.id)).toEqual([folder.getId()]);

      // createSnapshotResult treats `mediaType` as an id-reference object;
      // restore this tool's plain-string alias before snapshotting.
      const snapshot = createSnapshotResult(result, folder.getId());
      (snapshot.structuredContent as { items: { mediaType: string }[] }).items[0].mediaType = data.items[0].mediaType;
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
