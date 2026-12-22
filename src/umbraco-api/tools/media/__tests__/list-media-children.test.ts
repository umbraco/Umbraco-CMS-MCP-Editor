import { describe, it, expect } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  getStructuredContent,
  MediaBuilder,
} from "./setup.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";
import { MediaManagementBuilder } from "../../media-management/__tests__/helpers/media-management-builder.js";
import { MediaManagementTestHelper } from "../../media-management/__tests__/helpers/media-management-test-helper.js";

import listMediaChildrenTool from "../get/list-media-children.js";
import { getToolOutput } from "../../../../testing/tool-output.js";

const TEST_FOLDER_NAME = "_Test List Media Children Folder";
const TEST_IMAGE_NAME = "_Test List Media Children Image";

interface ListedMediaItem {
  id: string;
  name: string;
  mediaType: string;
  hasChildren: boolean;
  isFolder: boolean;
}

describe("list-media-children", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();

  it("should return root-level media items", async () => {
    const result = await callTool(listMediaChildrenTool, { parentId: undefined }, extra);

    expect(result.isError).toBeFalsy();
    const data = getToolOutput(listMediaChildrenTool, result);
    expect(data).toBeDefined();
    expect(data.items).toBeInstanceOf(Array);
    expect(data.items.length).toBeGreaterThan(0);
    expect(data.total).toEqual(expect.any(Number));

    // Verify item shape
    expect(data.items[0]).toHaveProperty("id");
    expect(data.items[0]).toHaveProperty("name");
  }, 30000);

  it("should resolve the real media type alias and isFolder for a Folder at root", async () => {
    const folder = await new MediaBuilder().withName(TEST_FOLDER_NAME).create();

    try {
      // Page through the root via nextCursor: a page holds 20 items and a new
      // folder sorts last, so on a database with more than 20 root items it
      // isn't on the first page. (The decorated tool takes `cursor`, not
      // skip/take — those are overwritten by the cursor-pagination wrapper.)
      let folderItem: ListedMediaItem | undefined;
      let cursor: string | undefined;
      for (let page = 0; page < 25 && !folderItem; page++) {
        const result = await callTool(listMediaChildrenTool, { parentId: undefined, cursor }, extra);
        expect(result.isError).toBeFalsy();
        const data = getStructuredContent(result) as { items: ListedMediaItem[]; nextCursor?: string | null };
        folderItem = data.items.find((item) => item.id === folder.getId());
        cursor = data.nextCursor ?? undefined;
        if (!cursor) break;
      }

      expect(folderItem).toMatchObject({ mediaType: "Folder", isFolder: true });
    } finally {
      await folder.delete();
    }
  }, 30000);

  it("should resolve the real media type alias and isFolder for an Image inside a folder", async () => {
    const folder = await new MediaBuilder().withName(TEST_FOLDER_NAME).create();
    let imageId: string | undefined;

    try {
      const image = await new MediaManagementBuilder()
        .withName(TEST_IMAGE_NAME)
        .withParent(folder.getId())
        .asFile(undefined, "Image")
        .create();
      imageId = image.getId();

      const result = await callTool(listMediaChildrenTool, { parentId: folder.getId() }, extra);

      expect(result.isError).toBeFalsy();
      const data = getStructuredContent(result) as { items: ListedMediaItem[] };

      const imageItem = data.items.find((item) => item.id === image.getId());
      expect(imageItem).toMatchObject({ mediaType: "Image", isFolder: false });
    } finally {
      if (imageId) await MediaManagementTestHelper.cleanup(imageId);
      await folder.delete();
    }
  }, 30000);

  it("resolves the real media type alias for multiple items sharing the same type in one listing", async () => {
    const folder = await new MediaBuilder().withName(TEST_FOLDER_NAME).create();
    let firstImageId: string | undefined;
    let secondImageId: string | undefined;

    try {
      const firstImage = await new MediaManagementBuilder()
        .withName(`${TEST_IMAGE_NAME} 1`)
        .withParent(folder.getId())
        .asFile(undefined, "Image")
        .create();
      firstImageId = firstImage.getId();

      const secondImage = await new MediaManagementBuilder()
        .withName(`${TEST_IMAGE_NAME} 2`)
        .withParent(folder.getId())
        .asFile(undefined, "Image")
        .create();
      secondImageId = secondImage.getId();

      const result = await callTool(listMediaChildrenTool, { parentId: folder.getId() }, extra);

      expect(result.isError).toBeFalsy();
      const data = getStructuredContent(result) as { items: ListedMediaItem[] };

      const firstItem = data.items.find((item) => item.id === firstImage.getId());
      const secondItem = data.items.find((item) => item.id === secondImage.getId());
      expect(firstItem).toMatchObject({ mediaType: "Image", isFolder: false });
      expect(secondItem).toMatchObject({ mediaType: "Image", isFolder: false });
    } finally {
      if (firstImageId) await MediaManagementTestHelper.cleanup(firstImageId);
      if (secondImageId) await MediaManagementTestHelper.cleanup(secondImageId);
      await folder.delete();
    }
  }, 30000);
});
