import { describe, it, expect } from "@jest/globals";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  getStructuredContent,
  MediaBuilder,
} from "./setup.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";
import { MediaManagementBuilder } from "../../media-management/__tests__/helpers/media-management-builder.js";

import listMediaChildrenTool from "../get/list-media-children.js";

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
    const data = getStructuredContent(result) as any;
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
      const result = await callTool(listMediaChildrenTool, { parentId: undefined, take: 100 }, extra);

      expect(result.isError).toBeFalsy();
      const data = getStructuredContent(result) as { items: ListedMediaItem[] };

      const folderItem = data.items.find((item) => item.id === folder.getId());
      expect(folderItem).toMatchObject({ mediaType: "Folder", isFolder: true });
    } finally {
      await folder.delete();
    }
  }, 30000);

  it("should resolve the real media type alias and isFolder for an Image inside a folder", async () => {
    const folder = await new MediaBuilder().withName(TEST_FOLDER_NAME).create();

    try {
      const image = await new MediaManagementBuilder()
        .withName(TEST_IMAGE_NAME)
        .withParent(folder.getId())
        .asFile(undefined, "Image")
        .create();

      const result = await callTool(listMediaChildrenTool, { parentId: folder.getId(), take: 100 }, extra);

      expect(result.isError).toBeFalsy();
      const data = getStructuredContent(result) as { items: ListedMediaItem[] };

      const imageItem = data.items.find((item) => item.id === image.getId());
      expect(imageItem).toMatchObject({ mediaType: "Image", isFolder: false });
    } finally {
      await folder.delete();
    }
  }, 30000);
});
