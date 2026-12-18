/**
 * Block fixture helpers — discover a donor page on the live Umbraco instance
 * that already has a non-empty block-bearing property, extract a known-valid
 * doc type / property alias / element type / inner property alias from it,
 * then create a deterministic test page with seeded block content for the
 * add-block-* tools to operate on.
 *
 * Discovery (rather than hardcoded IDs) keeps the fixture portable across
 * Umbraco instances; the deterministic-page step keeps the assertions
 * independent of whatever live data happens to be there.
 *
 * The Clean starter kit only ships BlockList content out of the box, so the
 * BlockGrid and RTE-with-blocks fixtures fall through to an idempotent
 * provisioning step when no natural donor is found — they create their own
 * element type / data type / doc type / donor page via the chained CMS dev
 * MCP. This keeps the test suite green on a stock demo and gives BlockGrid
 * and RTE the same level of coverage as BlockList.
 */

import { randomUUID } from "node:crypto";
import { mcpClientManager } from "../../../../mcp-client.js";
import { extractChainedResult } from "@umbraco-cms/mcp-server-sdk";
import type { CmsTools } from "@umbraco-cms/mcp-dev/tool-types";
import { getToolOutput } from "../../../../../testing/tool-output.js";
import type { BlockDataEntry, BlockListOrGridValue } from "../../../helpers/block-builder.js";
import type { LayoutEntry } from "../../../helpers/library-blocks.js";
import { ContentBuilder } from "./content-builder.js";
import { ContentTestHelper } from "./content-test-helper.js";
import inspectBlocksTool from "../../get/inspect-blocks.js";
import { initContentTestState } from "../setup.js";

interface DonorInfo {
  donorDocTypeId: string;
  propertyAlias: string;
  elementTypeId: string;
  blockPropertyAlias: string;
  /** Set when the donor's BlockList layout contains an entry with settingsKey */
  settings?: {
    settingsElementTypeId: string;
    /** A property alias inside the settings element type with a string value */
    settingsPropertyAlias: string;
  };
}

type Editor = "Umbraco.BlockList" | "Umbraco.BlockGrid" | "Umbraco.RichText";

type Extra = Parameters<typeof inspectBlocksTool.handler>[1];
type CmsDocument = CmsTools["get-document-by-id"]["output"];

/** The items of a chained `find-data-type` result (empty when it has none). */
function dataTypeItems(result: Parameters<typeof extractChainedResult>[0]): CmsTools["find-data-type"]["output"]["items"] {
  const data: CmsTools["find-data-type"]["output"] | undefined = extractChainedResult(result);
  return data?.items ?? [];
}

async function findDonor(editorAlias: Editor, extra: Extra): Promise<DonorInfo | null> {
  const state = await initContentTestState(extra);
  const children = await ContentTestHelper.getChildren(state.testPageId, 30);
  // Fixtures create the new page *under* testPageId using the donor's doc type,
  // so only children qualify — they're known to be allowed there. The root page
  // itself (Clean's Home) is not allowed under itself, and since Umbraco 19 its
  // contentRows BlockList is a valid match, which made create-document fail
  // with NotAllowed.
  const candidates = children;

  for (const candidate of candidates) {
    const inspect = await inspectBlocksTool.handler({ id: candidate.id, propertyAlias: undefined }, extra);
    const data = getToolOutput(inspectBlocksTool, inspect);
    const prop = data?.blockProperties?.find((p) => p.editorAlias === editorAlias && p.blocks?.length);
    if (!prop) continue;

    const blockWithStringValue = prop.blocks.find((b) =>
      Array.isArray(b.properties)
      && b.properties.some((p) => typeof p.value === "string"),
    );
    if (!blockWithStringValue) continue;
    const stringProp = blockWithStringValue.properties.find((p) => typeof p.value === "string")!;

    const docResult = await mcpClientManager.callTool("cms", "get-document-by-id", { id: candidate.id });
    if (docResult.isError) continue;
    const doc: CmsDocument | undefined = extractChainedResult(docResult);
    if (!doc?.documentType?.id) continue;

    // Settings discovery: look at the donor's raw value to find any layout
    // entry with a settingsKey, then map back to its settingsData entry to
    // pick up the settings element type. If found, find a string-valued
    // property alias inside it for tests that need to roundtrip a value.
    let settings: DonorInfo["settings"];
    if (editorAlias === "Umbraco.BlockList") {
      const propValue = (doc.values ?? []).find((v) => v.alias === prop.propertyAlias)?.value as BlockListOrGridValue | undefined;
      const layout = propValue?.layout?.["Umbraco.BlockList"] ?? [];
      const entryWithSettings = layout.find((l) => typeof l?.settingsKey === "string" && l.settingsKey.length > 0);
      if (entryWithSettings) {
        const settingsEntry = (propValue?.settingsData ?? []).find((s) => s.key === entryWithSettings.settingsKey);
        const stringSettingsProp = (settingsEntry?.values ?? []).find((p) => typeof p.value === "string");
        if (settingsEntry?.contentTypeKey && stringSettingsProp) {
          settings = {
            settingsElementTypeId: settingsEntry.contentTypeKey,
            settingsPropertyAlias: stringSettingsProp.alias,
          };
        }
      }
    }

    return {
      donorDocTypeId: doc.documentType.id,
      propertyAlias: prop.propertyAlias,
      elementTypeId: blockWithStringValue.contentTypeKey,
      blockPropertyAlias: stringProp.alias,
      settings,
    };
  }
  return null;
}

export interface BlockListFixture extends DonorInfo {
  page: ContentBuilder;
  pageId: string;
  /** The seeded block's contentKey, useful for before/after positions */
  seededBlockKey: string;
  /** Set when seedSettings: true was passed AND the donor exposed settings info */
  seededSettingsKey?: string;
  /** Set when seedNested: true was passed — the inner block's contentKey */
  seededNestedBlockKey?: string;
  cleanup(): Promise<void>;
}

const SEEDED_BLOCK_KEY = "11111111-1111-4111-8111-111111111111";
const SEEDED_SETTINGS_KEY = "22222222-2222-4222-8222-222222222222";
const SEEDED_NESTED_BLOCK_KEY = "33333333-3333-4333-8333-333333333333";
const SEEDED_VALUE = "_seeded block value";
const SEEDED_SETTINGS_VALUE = "_seeded settings value";
const SEEDED_NESTED_VALUE = "_seeded nested block value";

const PROVISIONED_TEXTBOX_NAME = "_Audit textbox";
const PROVISIONED_ELEMENT_ALIAS = "_auditBlockElement";
const PROVISIONED_ELEMENT_NAME = "_Audit block element";
const PROVISIONED_BLOCKGRID_NAME = "_Audit blockgrid";
const PROVISIONED_RTE_NAME = "_Audit rte with blocks";
const PROVISIONED_DOCTYPE_ALIAS = "_auditBlockHost";
const PROVISIONED_DOCTYPE_NAME = "_Audit block host";
const PROVISIONED_BLOCKLIST_NAME = "_Audit blocklist with settings";
const PROVISIONED_BLOCKLIST_DOCTYPE_ALIAS = "_auditBlockListHost";
const PROVISIONED_BLOCKLIST_DOCTYPE_NAME = "_Audit blocklist host";

interface ProvisionedDonor {
  donorDocTypeId: string;
  propertyAlias: string;
  elementTypeId: string;
  blockPropertyAlias: string;
}

/**
 * Idempotently provision the shared audit element type (one TextBox "title"
 * property) used by all provisioned block donors.
 */
async function provisionAuditElementType(): Promise<string | null> {
  // 1 — TextBox datatype
  const findTextbox = await mcpClientManager.callTool("cms", "find-data-type", { name: PROVISIONED_TEXTBOX_NAME });
  if (findTextbox.isError) return null;
  const textboxItems = (extractChainedResult(findTextbox)?.items ?? []) as Array<{ id: string; name: string }>;
  let textboxId = textboxItems.find(d => d.name === PROVISIONED_TEXTBOX_NAME)?.id;
  if (!textboxId) {
    const created = await mcpClientManager.callTool("cms", "create-data-type", {
      name: PROVISIONED_TEXTBOX_NAME,
      editorAlias: "Umbraco.TextBox",
      editorUiAlias: "Umb.PropertyEditorUi.TextBox",
      values: [{ alias: "maxChars", value: 200 }],
    });
    if (created.isError) return null;
    textboxId = extractChainedResult(created)?.id;
  }
  if (!textboxId) return null;

  // 2 — Element type with one TextBox "title" property. create-element-type
  // errors on duplicate alias; on conflict, look the existing one up via
  // get-all-document-types (element types share that listing).
  let elementTypeId: string | undefined;
  const createdElement = await mcpClientManager.callTool("cms", "create-element-type", {
    name: PROVISIONED_ELEMENT_NAME,
    alias: PROVISIONED_ELEMENT_ALIAS,
    icon: "icon-block",
    compositions: [],
    properties: [{ name: "Title", alias: "title", dataTypeId: textboxId, group: "Content" }],
  });
  if (!createdElement.isError) {
    elementTypeId = extractChainedResult(createdElement)?.id;
  } else {
    const allDocTypes = await mcpClientManager.callTool("cms", "get-all-document-types", {});
    const items = (extractChainedResult(allDocTypes)?.items ?? []) as Array<{ id: string; alias?: string; name?: string }>;
    elementTypeId = items.find(d => d.alias === PROVISIONED_ELEMENT_ALIAS || d.name === PROVISIONED_ELEMENT_NAME)?.id;
  }
  return elementTypeId ?? null;
}

const PROVISIONED_NESTED_BLOCKLIST_NAME = "_Audit nested blocklist";
const NESTED_PROPERTY_ALIAS = "nestedBlocks";

/**
 * Idempotently add a self-referential "nestedBlocks" BlockList property (whose
 * blocks are of the SAME element type) to the audit element type, so a seeded
 * block's own value can carry another block inside it (Umbraco's nested-blocks
 * feature). Unlike block discovery (which is purely shape-based), SAVING a
 * document validates each block's properties against its element type's real
 * schema and strips anything not declared there — so a nested value under an
 * alias the element type doesn't know about is silently dropped on save.
 *
 * Returns true once the property exists (already there, or just added).
 */
async function provisionNestedBlockProperty(elementTypeId: string): Promise<boolean> {
  const current = await mcpClientManager.callTool("cms", "get-document-type-by-id", { id: elementTypeId });
  if (current.isError) return false;
  const docType: CmsTools["get-document-type-by-id"]["output"] = extractChainedResult(current);
  if (docType.properties.some((p) => p.alias === NESTED_PROPERTY_ALIAS)) return true;

  const findNestedDt = await mcpClientManager.callTool("cms", "find-data-type", { name: PROVISIONED_NESTED_BLOCKLIST_NAME });
  let nestedDtId = dataTypeItems(findNestedDt).find((d) => d.name === PROVISIONED_NESTED_BLOCKLIST_NAME)?.id;
  if (!nestedDtId) {
    const created = await mcpClientManager.callTool("cms", "create-data-type", {
      name: PROVISIONED_NESTED_BLOCKLIST_NAME,
      editorAlias: "Umbraco.BlockList",
      editorUiAlias: "Umb.PropertyEditorUi.BlockList",
      values: [
        { alias: "blocks", value: [{ contentElementTypeKey: elementTypeId }] },
      ],
    });
    if (created.isError) return false;
    nestedDtId = extractChainedResult(created)?.id;
  }
  if (!nestedDtId) return false;

  const updated = await mcpClientManager.callTool("cms", "update-document-type", {
    id: elementTypeId,
    data: {
      ...docType,
      properties: [
        ...docType.properties,
        {
          id: randomUUID(),
          container: null,
          sortOrder: docType.properties.length,
          alias: NESTED_PROPERTY_ALIAS,
          name: "Nested blocks",
          description: null,
          dataType: { id: nestedDtId },
          variesByCulture: false,
          variesBySegment: false,
          validation: { mandatory: false, mandatoryMessage: null, regEx: null, regExMessage: null },
          appearance: { labelOnTop: false },
        },
      ],
    },
  });
  return !updated.isError;
}

async function findDocTypeId(alias: string, name: string): Promise<string | undefined> {
  const allDocTypes = await mcpClientManager.callTool("cms", "get-all-document-types", {});
  const docTypes = (extractChainedResult(allDocTypes)?.items ?? []) as Array<{ id: string; alias?: string; name?: string }>;
  return docTypes.find(d => d.alias === alias || d.name === name)?.id;
}

/**
 * Idempotently provision a doc type with a BlockList property whose block type
 * has a settings element type configured. The Clean starter kit's BlockList
 * content carries no settings, so settings coverage can't come from a donor page.
 * The audit element type doubles as the settings element type (its TextBox
 * "title" property is the settings value).
 */
async function provisionBlockListSettingsDonor(): Promise<Required<DonorInfo> | null> {
  const elementTypeId = await provisionAuditElementType();
  if (!elementTypeId) return null;

  const findListDt = await mcpClientManager.callTool("cms", "find-data-type", { name: PROVISIONED_BLOCKLIST_NAME });
  let blockListDtId = dataTypeItems(findListDt).find((d) => d.name === PROVISIONED_BLOCKLIST_NAME)?.id;
  if (!blockListDtId) {
    const created = await mcpClientManager.callTool("cms", "create-data-type", {
      name: PROVISIONED_BLOCKLIST_NAME,
      editorAlias: "Umbraco.BlockList",
      editorUiAlias: "Umb.PropertyEditorUi.BlockList",
      values: [
        { alias: "blocks", value: [{ contentElementTypeKey: elementTypeId, settingsElementTypeKey: elementTypeId }] },
      ],
    });
    if (created.isError) return null;
    blockListDtId = extractChainedResult(created)?.id;
  }
  if (!blockListDtId) return null;

  let docTypeId = await findDocTypeId(PROVISIONED_BLOCKLIST_DOCTYPE_ALIAS, PROVISIONED_BLOCKLIST_DOCTYPE_NAME);
  if (!docTypeId) {
    const created = await mcpClientManager.callTool("cms", "create-document-type", {
      name: PROVISIONED_BLOCKLIST_DOCTYPE_NAME,
      alias: PROVISIONED_BLOCKLIST_DOCTYPE_ALIAS,
      icon: "icon-document",
      allowedAsRoot: true,
      compositions: [],
      allowedDocumentTypes: [],
      properties: [
        { name: "Blocks", alias: "blocks", dataTypeId: blockListDtId, group: "Content" },
      ],
    });
    if (created.isError) return null;
    docTypeId = extractChainedResult(created)?.id;
  }
  if (!docTypeId) return null;

  return {
    donorDocTypeId: docTypeId,
    propertyAlias: "blocks",
    elementTypeId,
    blockPropertyAlias: "title",
    settings: { settingsElementTypeId: elementTypeId, settingsPropertyAlias: "title" },
  };
}

/**
 * Idempotently provision a doc type with a BlockGrid property and an RTE
 * (Tiptap with `Umb.Tiptap.Block`) property, both backed by the audit
 * element type. Returns the per-editor donor info — the same shape as
 * findDonor. The caller is responsible for cleaning up created pages.
 */
async function provisionBlockGridAndRteDonors(): Promise<{
  blockGrid: ProvisionedDonor;
  rte: ProvisionedDonor;
  docTypeId: string;
} | null> {
  const elementTypeId = await provisionAuditElementType();
  if (!elementTypeId) return null;

  // 3 — BlockGrid datatype configured with the element type
  const findGridDt = await mcpClientManager.callTool("cms", "find-data-type", { name: PROVISIONED_BLOCKGRID_NAME });
  let blockGridDtId = dataTypeItems(findGridDt).find((d) => d.name === PROVISIONED_BLOCKGRID_NAME)?.id;
  if (!blockGridDtId) {
    const created = await mcpClientManager.callTool("cms", "create-data-type", {
      name: PROVISIONED_BLOCKGRID_NAME,
      editorAlias: "Umbraco.BlockGrid",
      editorUiAlias: "Umb.PropertyEditorUi.BlockGrid",
      values: [
        { alias: "gridColumns", value: 12 },
        { alias: "blocks", value: [{
          contentElementTypeKey: elementTypeId,
          allowAtRoot: true,
          allowInAreas: true,
          columnSpanOptions: [{ columnSpan: 12 }],
          rowMinSpan: 1,
          rowMaxSpan: 1,
        }] },
      ],
    });
    if (created.isError) return null;
    blockGridDtId = extractChainedResult(created)?.id;
  }
  if (!blockGridDtId) return null;

  // 4 — RTE (Tiptap) datatype with the block extension wired up
  const findRteDt = await mcpClientManager.callTool("cms", "find-data-type", { name: PROVISIONED_RTE_NAME });
  let rteDtId = dataTypeItems(findRteDt).find((d) => d.name === PROVISIONED_RTE_NAME)?.id;
  if (!rteDtId) {
    const created = await mcpClientManager.callTool("cms", "create-data-type", {
      name: PROVISIONED_RTE_NAME,
      editorAlias: "Umbraco.RichText",
      editorUiAlias: "Umb.PropertyEditorUi.Tiptap",
      values: [
        { alias: "extensions", value: ["Umb.Tiptap.RichTextEssentials", "Umb.Tiptap.Block"] },
        { alias: "blocks", value: [{ contentElementTypeKey: elementTypeId }] },
      ],
    });
    if (created.isError) return null;
    rteDtId = extractChainedResult(created)?.id;
  }
  if (!rteDtId) return null;

  // 5 — Doc type that exposes both as properties, allowed at root
  let docTypeId = await findDocTypeId(PROVISIONED_DOCTYPE_ALIAS, PROVISIONED_DOCTYPE_NAME);
  if (!docTypeId) {
    const created = await mcpClientManager.callTool("cms", "create-document-type", {
      name: PROVISIONED_DOCTYPE_NAME,
      alias: PROVISIONED_DOCTYPE_ALIAS,
      icon: "icon-document",
      allowedAsRoot: true,
      compositions: [],
      allowedDocumentTypes: [],
      properties: [
        { name: "Page grid", alias: "pageGrid", dataTypeId: blockGridDtId, group: "Content" },
        { name: "Body", alias: "body", dataTypeId: rteDtId, group: "Content" },
      ],
    });
    if (created.isError) return null;
    docTypeId = extractChainedResult(created)?.id;
  }
  if (!docTypeId) return null;

  return {
    docTypeId,
    blockGrid: {
      donorDocTypeId: docTypeId,
      propertyAlias: "pageGrid",
      elementTypeId,
      blockPropertyAlias: "title",
    },
    rte: {
      donorDocTypeId: docTypeId,
      propertyAlias: "body",
      elementTypeId,
      blockPropertyAlias: "title",
    },
  };
}

interface CreateBlockListFixtureOptions {
  /**
   * Seed the block with a settingsKey + settingsData entry. Uses a provisioned
   * BlockList donor whose block type has a settings element type configured
   * (the page is created at root), so `settings` is always set on the fixture.
   */
  seedSettings?: boolean;
  /**
   * Seed the block with an extra property whose value is itself a nested
   * BlockList block (Umbraco's nested-blocks feature — a block's own property
   * can be another BlockList/BlockGrid/RTE-with-blocks value). Idempotently
   * adds a self-referential "nestedBlocks" property to the donor's element
   * type via `provisionNestedBlockProperty` — saving a document validates
   * each block's properties against its element type's real schema, so the
   * nested value needs a real property to be declared there, or it's
   * silently stripped on save.
   */
  seedNested?: boolean;
}

export async function createBlockListFixture(extra: Extra, name: string, options: CreateBlockListFixtureOptions = {}): Promise<BlockListFixture | null> {
  const seedSettings = options.seedSettings === true;
  const seedNested = options.seedNested === true;
  let donor: DonorInfo | null;
  let parentId: string | undefined;
  if (seedSettings) {
    donor = await provisionBlockListSettingsDonor();
  } else {
    donor = await findDonor("Umbraco.BlockList", extra);
    parentId = (await initContentTestState(extra)).testPageId;
  }
  if (!donor) return null;
  if (seedNested && !(await provisionNestedBlockProperty(donor.elementTypeId))) return null;

  const layoutEntry: { contentKey: string; settingsKey?: string } = seedSettings
    ? { contentKey: SEEDED_BLOCK_KEY, settingsKey: SEEDED_SETTINGS_KEY }
    : { contentKey: SEEDED_BLOCK_KEY };
  const settingsData = seedSettings && donor.settings
    ? [{
      key: SEEDED_SETTINGS_KEY,
      contentTypeKey: donor.settings.settingsElementTypeId,
      values: [
        { alias: donor.settings.settingsPropertyAlias, value: SEEDED_SETTINGS_VALUE, culture: null, segment: null },
      ],
    }]
    : [];
  const nestedValues = seedNested
    ? [{
      alias: NESTED_PROPERTY_ALIAS,
      culture: null,
      segment: null,
      value: {
        contentData: [{
          key: SEEDED_NESTED_BLOCK_KEY,
          contentTypeKey: donor.elementTypeId,
          values: [
            { alias: donor.blockPropertyAlias, value: SEEDED_NESTED_VALUE, culture: null, segment: null },
          ],
        }],
        settingsData: [],
        layout: { "Umbraco.BlockList": [{ contentKey: SEEDED_NESTED_BLOCK_KEY }] },
        expose: [{ contentKey: SEEDED_NESTED_BLOCK_KEY, culture: null, segment: null }],
      },
    }]
    : [];

  const blockListValue = {
    contentData: [
      {
        key: SEEDED_BLOCK_KEY,
        contentTypeKey: donor.elementTypeId,
        values: [
          { alias: donor.blockPropertyAlias, value: SEEDED_VALUE, culture: null, segment: null },
          ...nestedValues,
        ],
      },
    ],
    settingsData,
    layout: { "Umbraco.BlockList": [layoutEntry] },
    expose: [{ contentKey: SEEDED_BLOCK_KEY, culture: null, segment: null }],
  };

  let builder = new ContentBuilder()
    .withName(name)
    .withDocumentType(donor.donorDocTypeId)
    .withValue(donor.propertyAlias, blockListValue);
  if (parentId) builder = builder.withParent(parentId);
  const page = await builder.create();

  return {
    ...donor,
    page,
    pageId: page.getId(),
    seededBlockKey: SEEDED_BLOCK_KEY,
    ...(seedSettings ? { seededSettingsKey: SEEDED_SETTINGS_KEY } : {}),
    ...(seedNested ? { seededNestedBlockKey: SEEDED_NESTED_BLOCK_KEY } : {}),
    cleanup: async () => {
      await ContentTestHelper.cleanupById(page.getId());
    },
  };
}

export interface BlockGridFixture extends DonorInfo {
  page: ContentBuilder;
  pageId: string;
  seededBlockKey: string;
  cleanup(): Promise<void>;
}

export async function createBlockGridFixture(extra: Extra, name: string): Promise<BlockGridFixture | null> {
  let donor: DonorInfo | null = await findDonor("Umbraco.BlockGrid", extra);
  let parentId: string | undefined;
  if (!donor) {
    // Demo doesn't have a natural BlockGrid donor — provision one. Provisioned
    // pages live at root (allowedAsRoot: true) since the provisioned doc type
    // isn't allowed under the demo's home page.
    const provisioned = await provisionBlockGridAndRteDonors();
    if (!provisioned) return null;
    donor = provisioned.blockGrid;
  } else {
    const state = await initContentTestState(extra);
    parentId = state.testPageId;
  }

  const blockGridValue = {
    contentData: [
      {
        key: SEEDED_BLOCK_KEY,
        contentTypeKey: donor.elementTypeId,
        values: [
          { editorAlias: "Umbraco.TextBox", culture: null, segment: null, alias: donor.blockPropertyAlias, value: SEEDED_VALUE },
        ],
      },
    ],
    settingsData: [],
    layout: {
      "Umbraco.BlockGrid": [
        { contentKey: SEEDED_BLOCK_KEY, columnSpan: 12, rowSpan: 1, areas: [] },
      ],
    },
    expose: [{ contentKey: SEEDED_BLOCK_KEY, culture: null, segment: null }],
  };

  let builder = new ContentBuilder()
    .withName(name)
    .withDocumentType(donor.donorDocTypeId)
    .withValue(donor.propertyAlias, blockGridValue);
  if (parentId) builder = builder.withParent(parentId);
  const page = await builder.create();

  return {
    ...donor,
    page,
    pageId: page.getId(),
    seededBlockKey: SEEDED_BLOCK_KEY,
    cleanup: async () => {
      await ContentTestHelper.cleanupById(page.getId());
    },
  };
}

const PROVISIONED_LAYOUT_ELEMENT_ALIAS = "_auditLayoutBlock";
const PROVISIONED_LAYOUT_ELEMENT_NAME = "_Audit layout block";
const PROVISIONED_LAYOUT_BLOCKGRID_NAME = "_Audit layout blockgrid";
const PROVISIONED_LAYOUT_DOCTYPE_ALIAS = "_auditLayoutHost";
const PROVISIONED_LAYOUT_DOCTYPE_NAME = "_Audit layout host";
/** Fixed so an already-provisioned data type (found by name) keeps a known area key. */
const LAYOUT_AREA_KEY = "44444444-4444-4444-8444-444444444444";

export interface LayoutBlockGridFixture {
  pageId: string;
  propertyAlias: string;
  /** Element type with NO properties: it only provides an area (#440) */
  layoutElementTypeId: string;
  layoutAreaKey: string;
  /** The audit element type (one "title" TextBox), allowed inside the area */
  featureElementTypeId: string;
  featurePropertyAlias: string;
  cleanup(): Promise<void>;
}

/**
 * A page whose BlockGrid allows a property-less "layout" block (one area,
 * 12 columns) at root, and the audit element type inside that area. This is how
 * sites that build every page from layout blocks (12, 6|6, 3|6|3, …) are set up:
 * the layout block carries no content of its own. The page starts empty.
 * Provisioning is idempotent; only the page is cleaned up.
 */
export async function createLayoutBlockGridFixture(name: string): Promise<LayoutBlockGridFixture | null> {
  const featureElementTypeId = await provisionAuditElementType();
  if (!featureElementTypeId) return null;

  let layoutElementTypeId = await findDocTypeId(PROVISIONED_LAYOUT_ELEMENT_ALIAS, PROVISIONED_LAYOUT_ELEMENT_NAME);
  if (!layoutElementTypeId) {
    const created = await mcpClientManager.callTool("cms", "create-element-type", {
      name: PROVISIONED_LAYOUT_ELEMENT_NAME,
      alias: PROVISIONED_LAYOUT_ELEMENT_ALIAS,
      icon: "icon-layout",
      compositions: [],
      properties: [],
    });
    if (created.isError) return null;
    layoutElementTypeId = extractChainedResult(created)?.id;
  }
  if (!layoutElementTypeId) return null;

  const findGridDt = await mcpClientManager.callTool("cms", "find-data-type", { name: PROVISIONED_LAYOUT_BLOCKGRID_NAME });
  let blockGridDtId = dataTypeItems(findGridDt).find((d) => d.name === PROVISIONED_LAYOUT_BLOCKGRID_NAME)?.id;
  if (!blockGridDtId) {
    const created = await mcpClientManager.callTool("cms", "create-data-type", {
      name: PROVISIONED_LAYOUT_BLOCKGRID_NAME,
      editorAlias: "Umbraco.BlockGrid",
      editorUiAlias: "Umb.PropertyEditorUi.BlockGrid",
      values: [
        { alias: "gridColumns", value: 12 },
        { alias: "blocks", value: [
          {
            contentElementTypeKey: layoutElementTypeId,
            allowAtRoot: true,
            allowInAreas: false,
            columnSpanOptions: [{ columnSpan: 12 }],
            rowMinSpan: 1,
            rowMaxSpan: 1,
            areaGridColumns: 12,
            areas: [{ key: LAYOUT_AREA_KEY, alias: "main", columnSpan: 12, rowSpan: 1, minAllowed: 0, specifiedAllowance: [] }],
          },
          {
            contentElementTypeKey: featureElementTypeId,
            allowAtRoot: false,
            allowInAreas: true,
            columnSpanOptions: [{ columnSpan: 12 }],
            rowMinSpan: 1,
            rowMaxSpan: 1,
          },
        ] },
      ],
    });
    if (created.isError) return null;
    blockGridDtId = extractChainedResult(created)?.id;
  }
  if (!blockGridDtId) return null;

  let docTypeId = await findDocTypeId(PROVISIONED_LAYOUT_DOCTYPE_ALIAS, PROVISIONED_LAYOUT_DOCTYPE_NAME);
  if (!docTypeId) {
    const created = await mcpClientManager.callTool("cms", "create-document-type", {
      name: PROVISIONED_LAYOUT_DOCTYPE_NAME,
      alias: PROVISIONED_LAYOUT_DOCTYPE_ALIAS,
      icon: "icon-document",
      allowedAsRoot: true,
      compositions: [],
      allowedDocumentTypes: [],
      properties: [{ name: "Page grid", alias: "pageGrid", dataTypeId: blockGridDtId, group: "Content" }],
    });
    if (created.isError) return null;
    docTypeId = extractChainedResult(created)?.id;
  }
  if (!docTypeId) return null;

  const page = await new ContentBuilder().withName(name).withDocumentType(docTypeId).create();

  return {
    pageId: page.getId(),
    propertyAlias: "pageGrid",
    layoutElementTypeId,
    layoutAreaKey: LAYOUT_AREA_KEY,
    featureElementTypeId,
    featurePropertyAlias: "title",
    cleanup: async () => {
      await ContentTestHelper.cleanupById(page.getId());
    },
  };
}

const PROVISIONED_SETTINGS_BLOCKGRID_NAME = "_Audit blockgrid with settings";
const PROVISIONED_SETTINGS_RTE_NAME = "_Audit rte with block settings";
const PROVISIONED_SETTINGS_DOCTYPE_ALIAS = "_auditSettingsBlockHost";
const PROVISIONED_SETTINGS_DOCTYPE_NAME = "_Audit settings block host";

export interface SettingsBlockHostFixture {
  pageId: string;
  /** BlockGrid property whose block type has a settings element type */
  gridPropertyAlias: string;
  /** Rich Text property whose block type has a settings element type */
  rtePropertyAlias: string;
  /** Used as both the content and the settings element type */
  elementTypeId: string;
  blockPropertyAlias: string;
  cleanup(): Promise<void>;
}

async function provisionDataType(name: string, editorAlias: string, editorUiAlias: string, values: unknown[]): Promise<string | undefined> {
  const found = await mcpClientManager.callTool("cms", "find-data-type", { name });
  const existing = dataTypeItems(found).find((d) => d.name === name)?.id;
  if (existing) return existing;
  const created = await mcpClientManager.callTool("cms", "create-data-type", { name, editorAlias, editorUiAlias, values });
  return created.isError ? undefined : extractChainedResult(created)?.id;
}

/**
 * A page with a BlockGrid and a Rich Text property whose block type has a
 * settings element type configured — the BlockGrid/RTE counterpart of
 * provisionBlockListSettingsDonor. The audit element type is both the content
 * and the settings type. The page starts empty. Provisioning is idempotent and
 * uses its own names, so the settings-less BlockGrid/RTE donors are unchanged;
 * only the page is cleaned up.
 */
export async function createSettingsBlockHostFixture(name: string): Promise<SettingsBlockHostFixture | null> {
  const elementTypeId = await provisionAuditElementType();
  if (!elementTypeId) return null;

  const gridDtId = await provisionDataType(PROVISIONED_SETTINGS_BLOCKGRID_NAME, "Umbraco.BlockGrid", "Umb.PropertyEditorUi.BlockGrid", [
    { alias: "gridColumns", value: 12 },
    { alias: "blocks", value: [{
      contentElementTypeKey: elementTypeId,
      settingsElementTypeKey: elementTypeId,
      allowAtRoot: true,
      allowInAreas: true,
      columnSpanOptions: [{ columnSpan: 12 }],
      rowMinSpan: 1,
      rowMaxSpan: 1,
    }] },
  ]);
  if (!gridDtId) return null;

  const rteDtId = await provisionDataType(PROVISIONED_SETTINGS_RTE_NAME, "Umbraco.RichText", "Umb.PropertyEditorUi.Tiptap", [
    { alias: "extensions", value: ["Umb.Tiptap.RichTextEssentials", "Umb.Tiptap.Block"] },
    { alias: "blocks", value: [{ contentElementTypeKey: elementTypeId, settingsElementTypeKey: elementTypeId }] },
  ]);
  if (!rteDtId) return null;

  let docTypeId = await findDocTypeId(PROVISIONED_SETTINGS_DOCTYPE_ALIAS, PROVISIONED_SETTINGS_DOCTYPE_NAME);
  if (!docTypeId) {
    const created = await mcpClientManager.callTool("cms", "create-document-type", {
      name: PROVISIONED_SETTINGS_DOCTYPE_NAME,
      alias: PROVISIONED_SETTINGS_DOCTYPE_ALIAS,
      icon: "icon-document",
      allowedAsRoot: true,
      compositions: [],
      allowedDocumentTypes: [],
      properties: [
        { name: "Page grid", alias: "pageGrid", dataTypeId: gridDtId, group: "Content" },
        { name: "Body", alias: "body", dataTypeId: rteDtId, group: "Content" },
      ],
    });
    if (created.isError) return null;
    docTypeId = extractChainedResult(created)?.id;
  }
  if (!docTypeId) return null;

  const page = await new ContentBuilder().withName(name).withDocumentType(docTypeId).create();

  return {
    pageId: page.getId(),
    gridPropertyAlias: "pageGrid",
    rtePropertyAlias: "body",
    elementTypeId,
    blockPropertyAlias: "title",
    cleanup: async () => {
      await ContentTestHelper.cleanupById(page.getId());
    },
  };
}

/**
 * The settings entry a new block got: the layout entry for `contentKey` (found
 * anywhere in a BlockGrid's areas) and its `settingsData` item. Shared by the
 * BlockGrid and RTE empty-settings tests.
 */
export async function getBlockSettingsEntry(pageId: string, propertyAlias: string, contentKey: string): Promise<{ settingsKey?: string | null; settings?: BlockDataEntry }> {
  const doc: CmsDocument = extractChainedResult(await mcpClientManager.callTool("cms", "get-document-by-id", { id: pageId }));
  const raw = (doc.values ?? []).find((v) => v.alias === propertyAlias)?.value as
    | (Partial<BlockListOrGridValue> & { blocks?: BlockListOrGridValue })
    | undefined;
  const container: Partial<BlockListOrGridValue> | undefined = raw?.blocks ?? raw; // RTE nests its block data under `blocks`
  const find = (items: LayoutEntry[] | undefined): LayoutEntry | undefined => {
    for (const item of items ?? []) {
      if (item?.contentKey === contentKey) return item;
      for (const area of item?.areas ?? []) {
        const hit = find(area.items);
        if (hit) return hit;
      }
    }
    return undefined;
  };
  const layouts = Object.values(container?.layout ?? {});
  const entry = layouts.map(find).find(Boolean);
  const settingsKey = entry?.settingsKey;
  return { settingsKey, settings: (container?.settingsData ?? []).find((s) => s.key === settingsKey) };
}

export interface RteFixture extends DonorInfo {
  page: ContentBuilder;
  pageId: string;
  seededBlockKey: string;
  cleanup(): Promise<void>;
}

export async function createRteFixture(extra: Extra, name: string): Promise<RteFixture | null> {
  let donor: DonorInfo | null = await findDonor("Umbraco.RichText", extra);
  let parentId: string | undefined;
  if (!donor) {
    const provisioned = await provisionBlockGridAndRteDonors();
    if (!provisioned) return null;
    donor = provisioned.rte;
  } else {
    const state = await initContentTestState(extra);
    parentId = state.testPageId;
  }

  const rteValue = {
    markup: `<p>seeded paragraph</p><umb-rte-block data-content-key="${SEEDED_BLOCK_KEY}"></umb-rte-block>`,
    blocks: {
      contentData: [
        {
          key: SEEDED_BLOCK_KEY,
          contentTypeKey: donor.elementTypeId,
          values: [
            { editorAlias: "Umbraco.TextBox", culture: null, segment: null, alias: donor.blockPropertyAlias, value: SEEDED_VALUE },
          ],
        },
      ],
      settingsData: [],
      layout: { "Umbraco.RichText": [{ contentKey: SEEDED_BLOCK_KEY }] },
      expose: [{ contentKey: SEEDED_BLOCK_KEY, culture: null, segment: null }],
    },
  };

  let builder = new ContentBuilder()
    .withName(name)
    .withDocumentType(donor.donorDocTypeId)
    .withValue(donor.propertyAlias, rteValue);
  if (parentId) builder = builder.withParent(parentId);
  const page = await builder.create();

  return {
    ...donor,
    page,
    pageId: page.getId(),
    seededBlockKey: SEEDED_BLOCK_KEY,
    cleanup: async () => {
      await ContentTestHelper.cleanupById(page.getId());
    },
  };
}
