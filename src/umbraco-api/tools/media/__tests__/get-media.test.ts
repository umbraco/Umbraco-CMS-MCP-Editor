import { describe, it, expect } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  createSnapshotResult,
  getStructuredContent,
  MediaBuilder,
} from "./setup.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";
import { MediaManagementBuilder } from "../../media-management/__tests__/helpers/media-management-builder.js";
import { MediaManagementTestHelper } from "../../media-management/__tests__/helpers/media-management-test-helper.js";

import getMediaTool from "../get/get-media.js";

const TEST_FOLDER_NAME = "_Test Get Media Folder";
const TEST_IMAGE_NAME = "_Test Get Media Image";

describe("get-media", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();

  it("should resolve the real media type alias for an Image", async () => {
    const image = await new MediaManagementBuilder()
      .withName(TEST_IMAGE_NAME)
      .asFile(undefined, "Image")
      .create();

    try {
      const result = await callTool(getMediaTool, { id: image.getId() }, extra);

      expect(result.isError).toBeFalsy();
      const data = getStructuredContent(result) as { mediaType: string };
      expect(data.mediaType).toBe("Image");

      // Snapshot the full response shape (urls/values/variants) against the
      // item this test created. Two fix-ups on top of createSnapshotResult:
      // - it treats `mediaType` as an id-reference object and rewrites it to
      //   `{ ...mediaType, id }`, which misrepresents this tool's plain-string
      //   alias — restore the real value;
      // - it doesn't touch the plain-string `urls`, whose origin (random local
      //   port) and media folder differ per run.
      const snapshot = createSnapshotResult(result, image.getId());
      const snapshotContent = snapshot.structuredContent as { mediaType: string; urls: string[] };
      snapshotContent.mediaType = data.mediaType;
      snapshotContent.urls = snapshotContent.urls.map(
        (url) =>
          url
            .replace(/^https?:\/\/[^/]+/i, "")
            .replace(/\/media\/[a-z0-9]+\//i, "/media/NORMALIZED_PATH/"),
      );
      expect(snapshot).toMatchSnapshot();
    } finally {
      await MediaManagementTestHelper.cleanup(image.getId());
    }
  }, 30000);

  it("should resolve the real media type alias for a Folder", async () => {
    const folder = await new MediaBuilder().withName(TEST_FOLDER_NAME).create();

    try {
      const result = await callTool(getMediaTool, { id: folder.getId() }, extra);

      expect(result.isError).toBeFalsy();
      const data = getStructuredContent(result) as { mediaType: string };
      expect(data.mediaType).toBe("Folder");
    } finally {
      await folder.delete();
    }
  }, 30000);

  it("should return error for non-existent media item", async () => {
    const result = await callTool(
      getMediaTool,
      { id: "00000000-0000-0000-0000-000000000000" },
      extra,
    );

    expect(result.isError).toBe(true);
  }, 30000);
});
