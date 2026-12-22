/**
 * Property value preset fixture (Umbraco-CMS-MCP-Editor#303).
 *
 * Provisions — fresh per test run, torn down afterwards — the data types and
 * types needed to exercise presets end to end:
 *
 * - a Slider data type configured like the #303 report (`initVal1: 4`, range off)
 * - a True/False data type with `default: true`
 * - an element type with a TextBox `title`, the Slider and the True/False
 * - a BlockList data type allowing that element type
 * - a root-allowed document type with the BlockList, the Slider and the True/False
 *
 * Every name carries a random suffix so a crashed earlier run can't collide.
 */

import { randomUUID } from "node:crypto";
import { mcpClientManager } from "../../../../mcp-client.js";
import { extractChainedResult } from "@umbraco-cms/mcp-server-sdk";
import type { CmsTools, CmsToolsName } from "@umbraco-cms/mcp-dev/tool-types";
import { ContentTestHelper } from "./content-test-helper.js";

/** The #303 report's Slider config, in Umbraco 19's shape (no enableRange; bounds in validationRange). */
export const SLIDER_CONFIG = [
  { alias: "validationRange", value: { min: 0, max: 10 } },
  { alias: "step", value: 1 },
  { alias: "initVal1", value: 4 },
];
/** What the backoffice's Slider preset produces for SLIDER_CONFIG. */
export const SLIDER_PRESET = { from: 4, to: 4 };

export interface PresetFixture {
  elementTypeId: string;
  docTypeId: string;
  /** BlockList property on the document type. */
  blocksAlias: "blocks";
  /** Property aliases shared by the element type and the document type. */
  titleAlias: "title";
  sliderAlias: "presetSlider";
  toggleAlias: "presetToggle";
  /** Creates a page of the fixture's document type, cleaned up with the fixture. */
  createPage(name: string): Promise<string>;
  /** Registers a page created elsewhere (e.g. by create-page) for cleanup. */
  trackPage(id: string): void;
  cleanup(): Promise<void>;
}

async function cms<T extends CmsToolsName>(tool: T, args: Record<string, unknown>): Promise<CmsTools[T]["output"]> {
  const result = await mcpClientManager.callTool("cms", tool, args);
  if (result.isError) {
    throw new Error(`${tool} failed: ${JSON.stringify(result.content)}`);
  }
  return extractChainedResult(result);
}

async function quiet(tool: string, args: Record<string, unknown>): Promise<void> {
  await mcpClientManager.callTool("cms", tool, args).catch(() => undefined);
}

export async function createPresetFixture(): Promise<PresetFixture> {
  const suffix = randomUUID().slice(0, 8);
  const dataTypeIds: string[] = [];
  const docTypeIds: string[] = [];
  const pageIds: string[] = [];

  async function cleanup(): Promise<void> {
    for (const id of pageIds.splice(0).reverse()) {
      await ContentTestHelper.cleanupById(id);
    }
    // Document type before the element type (the BlockList data type
    // references it), then data types.
    for (const id of docTypeIds.splice(0).reverse()) {
      await quiet("delete-document-type", { id });
    }
    for (const id of dataTypeIds.splice(0).reverse()) {
      await quiet("delete-data-type", { id });
    }
  }

  try {
    const createDataType = async (name: string, editorAlias: string, editorUiAlias: string, values: unknown[]) => {
      const created = await cms("create-data-type", { name: `${name} ${suffix}`, editorAlias, editorUiAlias, values });
      dataTypeIds.push(created.id);
      return created.id as string;
    };

    const textboxId = await createDataType("_Preset textbox", "Umbraco.TextBox", "Umb.PropertyEditorUi.TextBox", [
      { alias: "maxChars", value: 200 },
    ]);
    const sliderId = await createDataType("_Preset slider", "Umbraco.Slider", "Umb.PropertyEditorUi.Slider", SLIDER_CONFIG);
    const toggleId = await createDataType("_Preset toggle", "Umbraco.TrueFalse", "Umb.PropertyEditorUi.Toggle", [
      { alias: "default", value: true },
    ]);

    const presetProperties = [
      { name: "Title", alias: "title", dataTypeId: textboxId, group: "Content" },
      { name: "Preset slider", alias: "presetSlider", dataTypeId: sliderId, group: "Content" },
      { name: "Preset toggle", alias: "presetToggle", dataTypeId: toggleId, group: "Content" },
    ];

    const element = await cms("create-element-type", {
      name: `_Preset element ${suffix}`,
      alias: `_presetElement${suffix}`,
      icon: "icon-block",
      compositions: [],
      properties: presetProperties,
    });
    const elementTypeId = element.id as string;
    docTypeIds.push(elementTypeId);

    const blockListId = await createDataType("_Preset blocklist", "Umbraco.BlockList", "Umb.PropertyEditorUi.BlockList", [
      // The element type doubles as the configured settings type, so settings
      // presets can be exercised too.
      { alias: "blocks", value: [{ contentElementTypeKey: elementTypeId, settingsElementTypeKey: elementTypeId }] },
    ]);

    const docType = await cms("create-document-type", {
      name: `_Preset host ${suffix}`,
      alias: `_presetHost${suffix}`,
      icon: "icon-document",
      allowedAsRoot: true,
      compositions: [],
      allowedDocumentTypes: [],
      properties: [{ name: "Blocks", alias: "blocks", dataTypeId: blockListId, group: "Content" }, ...presetProperties],
    });
    const docTypeId = docType.id as string;
    docTypeIds.push(docTypeId);

    return {
      elementTypeId,
      docTypeId,
      blocksAlias: "blocks",
      titleAlias: "title",
      sliderAlias: "presetSlider",
      toggleAlias: "presetToggle",
      async createPage(name: string) {
        const created = await cms("create-document", { documentTypeId: docTypeId, name, values: [] });
        pageIds.push(created.id);
        return created.id as string;
      },
      trackPage(id: string) {
        pageIds.push(id);
      },
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/** A document's stored value for `alias` (invariant), or `undefined` when it has none. */
export async function getDocumentValue(documentId: string, alias: string): Promise<unknown> {
  const doc = await cms("get-document-by-id", { id: documentId });
  return (doc.values ?? []).find((v) => v.alias === alias)?.value;
}
