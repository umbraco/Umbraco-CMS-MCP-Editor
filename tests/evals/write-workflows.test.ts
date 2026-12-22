/**
 * Write Workflow Eval Tests
 *
 * These tests mutate shared content (the homepage) so they MUST run
 * sequentially. The Jest config uses --runInBand for this file.
 *
 * Write operations use elicitation which is auto-accepted by the eval runner.
 */

import { describe, it, beforeAll, afterAll } from "@jest/globals";
import {
  runScenarioTest,
  setupConsoleMock,
  getDefaultTimeoutMs,
} from "@umbraco-cms/mcp-server-sdk/evals";
import type { ElementBlockFixture } from "../../src/umbraco-api/tools/element/__tests__/helpers/element-block-fixture.js";
import type { LibraryBlockFixture } from "../../src/umbraco-api/tools/content/__tests__/helpers/library-block-fixture.js";
import type { BlockListFixture } from "../../src/umbraco-api/tools/content/__tests__/helpers/block-fixture.js";

const allTools = [
  // Library Elements
  "get-element",
  "list-element-children",
  "search-elements",
  "inspect-element-blocks",
  "create-element",
  "create-and-publish-element",
  "create-element-folder",
  "edit-element",
  "edit-element-block",
  "move-element-block",
  "publish-element",
  "unpublish-element",
  "delete-element",
  // Content
  "search-content",
  "get-page",
  "list-children",
  "list-document-types",
  "inspect-blocks",
  "compare-draft-to-published",
  "create-page",
  "create-and-publish-page",
  "edit-page",
  "rename-page",
  "edit-block",
  "move-block",
  "add-blocklist-block",
  "add-blockgrid-block",
  "add-rte-block",
  "add-library-block",
  "transfer-block-to-library",
  "disconnect-block-from-library",
  "get-property-value-template",
  "list-page-templates",
  "set-page-template",
  "delete-page",
  "delete-block",
  "restore-page",
  // Publishing
  "publish-page",
  "unpublish-page",
  // Versioning
  "list-versions",
  "rollback-page",
  "get-page-change-history",
  // Media
  "search-media",
  "list-media-children",
  "get-media",
  "list-media-types",
  "upload-media",
  "create-media-folder",
  "move-media",
  "delete-media",
  "restore-media",
  "bulk-move-media",
  "get-media-change-history",
  // Recycle Bin
  "list-recycle-bin",
  "permanent-delete-recycle-bin-item",
  "empty-recycle-bin",
  // Blueprints
  "list-blueprints",
  "get-blueprint",
  "create-blueprint",
  "create-page-from-blueprint",
  // Languages
  "list-languages",
  "get-language",
  "create-language",
  "update-language",
  "delete-language",
  // Translation
  "create-variant",
  "copy-variant",
  "list-untranslated",
  // Dictionary
  "list-dictionary",
  "search-dictionary",
  "get-dictionary",
  "create-dictionary",
  "update-dictionary",
  "move-dictionary",
  // Tags
  "list-tags",
  // Content Health
  "audit-page-seo",
  "audit-page-content",
  // DISABLED (tree walk, scanLimit=100): "report-empty-fields", "report-short-content", "report-media-missing-alt"
  // Content Reporting — DISABLED at collection level (tree walk, scanLimit=100–500):
  // "report-stale-content", "report-unpublished", "report-recently-changed",
  // "report-content-by-type", "report-translation-coverage"
  // Site Structure
  "report-site-tree-summary",
  "report-deep-pages",
  // Media Health — DISABLED at collection level (tree walk, scanLimit=100): "report-large-media"
  // Relationships
  "report-content-references",
  // DISABLED (tree walk, scanLimit=100): "report-orphan-pages"
  "report-outbound-links",
  // Bulk Operations
  "bulk-publish",
  "bulk-unpublish",
  "bulk-schedule-publish",
  "bulk-set-property",
  "bulk-move",
  "bulk-set-block-property",
  // Members
  "search-members",
  "get-member",
  "list-member-types",
  "create-member",
  "update-member",
  "delete-member",
  // Member Groups
  "list-member-groups",
  "create-member-group",
  "delete-member-group",
  // Member Reporting
  "report-member-count",
  "report-members-by-group",
  "report-member-activity",
  // Scheduling — DISABLED (tree walk, scanLimit=100): "list-scheduled-content"
  "get-publish-status",
  "schedule-publish",
  "cancel-schedule",
  // Redirects
  "list-redirects",
  "get-redirect",
  "delete-redirect",
  "get-redirect-status",
  // Public Access
  "get-public-access",
  "set-public-access",
  "remove-public-access",
  // Notifications (hosted-only — exposed in evals for coverage)
  "get-content-notifications",
  "set-content-notifications",
];

/** Name the element-block scenario prompt refers to, so the LLM can find it. */
const ELEMENT_BLOCK_NAME = "_Eval Element With Blocks";

/** Names the Library block scenarios (Umbraco 19 reusable content) refer to. */
const LIBRARY_PAGE_NAME = "_Eval Library Blocks Page";
const LIBRARY_TRANSFER_ELEMENT_NAME = "_Eval Shared Promo";
const LIBRARY_EXISTING_ELEMENT_NAME = "_Eval Shared Banner";

/**
 * The "move one section above another" scenario needs a page with exactly 2
 * known blocks, independent of whatever `add a new block` / `remove a block`
 * leave in the homepage's contentRows — a provisioned BlockList donor (not
 * the demo's own content) keeps it reproducible on any Umbraco install.
 */
const MOVE_BLOCK_FIXTURE_PAGE_NAME = "_Eval Move Block Page";
const MOVE_BLOCK_FIRST_KEY = "a1a1a1a1-0000-4000-8000-00000000000a";
const MOVE_BLOCK_SECOND_KEY = "b2b2b2b2-0000-4000-8000-00000000000b";

describe("Write Workflows", () => {
  setupConsoleMock();

  const timeout = getDefaultTimeoutMs();

  let elementBlockFixture: ElementBlockFixture | null = null;
  let libraryFixture: LibraryBlockFixture | null = null;
  let moveBlockDonorFixture: BlockListFixture | null = null;
  let moveBlockFixturePageId: string | null = null;

  /**
   * The demo site ships no Library element type with a block-bearing property,
   * so the element-block scenario needs one provisioned first. Provisioning
   * needs the CMS chain in-process: `e2e-setup.ts` deletes USE_IN_PROCESS_CMS so
   * the eval *subprocess* uses real stdio chaining, so we re-enable it here just
   * for these in-band fixture calls and clear it again straight after. The eval
   * runner already snapshotted `serverEnv` by this point, so the flag cannot
   * leak into a spawned server.
   */
  beforeAll(async () => {
    process.env.USE_IN_PROCESS_CMS = "true";
    try {
      const { connectInProcess } = await import("../../src/testing/in-process-cms.js");
      const { mcpClientManager } = await import("../../src/umbraco-api/mcp-client.js");
      connectInProcess(mcpClientManager);
      const { createElementBlockFixture } = await import(
        "../../src/umbraco-api/tools/element/__tests__/helpers/element-block-fixture.js"
      );
      elementBlockFixture = await createElementBlockFixture(ELEMENT_BLOCK_NAME);
      // The demo site has no Library-enabled element type either, so the
      // Library block scenarios get a provisioned page + an existing Element.
      const { createLibraryBlockFixture, createLibraryElement } = await import(
        "../../src/umbraco-api/tools/content/__tests__/helpers/library-block-fixture.js"
      );
      libraryFixture = await createLibraryBlockFixture(LIBRARY_PAGE_NAME);
      libraryFixture.trackElement(await createLibraryElement(LIBRARY_EXISTING_ELEMENT_NAME, "Banner from the Library"));

      // Move-block fixture: `seedSettings: true` is only to force the
      // guaranteed-idempotent provisioned donor path (not donor-discovery
      // against existing content) — it gives a page with exactly 2 known
      // blocks, so the scenario below no longer depends on `add a new
      // block` / `remove a block` leaving a particular number of blocks on
      // the homepage. Don't drop seedSettings as "unused": it isn't read for
      // its settings value, only for which donor path it selects.
      const { createMockRequestHandlerExtra } = await import("@umbraco-cms/mcp-server-sdk/testing");
      const { createBlockListFixture } = await import(
        "../../src/umbraco-api/tools/content/__tests__/helpers/block-fixture.js"
      );
      const { ContentBuilder } = await import(
        "../../src/umbraco-api/tools/content/__tests__/helpers/content-builder.js"
      );
      const requestExtra = createMockRequestHandlerExtra();
      moveBlockDonorFixture = await createBlockListFixture(requestExtra, "_Eval Move Block donor fixture", { seedSettings: true });
      if (!moveBlockDonorFixture) {
        throw new Error("createBlockListFixture returned null — could not provision the move-block eval fixture");
      }
      const moveBlockPage = await new ContentBuilder()
        .withName(MOVE_BLOCK_FIXTURE_PAGE_NAME)
        .withDocumentType(moveBlockDonorFixture.donorDocTypeId)
        .withValue(moveBlockDonorFixture.propertyAlias, {
          contentData: [
            {
              key: MOVE_BLOCK_FIRST_KEY,
              contentTypeKey: moveBlockDonorFixture.elementTypeId,
              values: [{ alias: moveBlockDonorFixture.blockPropertyAlias, value: "First section", culture: null, segment: null }],
            },
            {
              key: MOVE_BLOCK_SECOND_KEY,
              contentTypeKey: moveBlockDonorFixture.elementTypeId,
              values: [{ alias: moveBlockDonorFixture.blockPropertyAlias, value: "Last section", culture: null, segment: null }],
            },
          ],
          settingsData: [],
          layout: { "Umbraco.BlockList": [{ contentKey: MOVE_BLOCK_FIRST_KEY }, { contentKey: MOVE_BLOCK_SECOND_KEY }] },
          expose: [MOVE_BLOCK_FIRST_KEY, MOVE_BLOCK_SECOND_KEY].map((contentKey) => ({ contentKey, culture: null, segment: null })),
        })
        .create();
      moveBlockFixturePageId = moveBlockPage.getId();
    } finally {
      delete process.env.USE_IN_PROCESS_CMS;
    }
  }, 180000);

  afterAll(async () => {
    process.env.USE_IN_PROCESS_CMS = "true";
    try {
      // Each step runs independently so one fixture's cleanup failing can't
      // skip the others — otherwise a throw here would leave later fixtures'
      // content behind, the same leftover-state problem #404 fixed for tests.
      const cleanupSteps: Array<[string, () => Promise<void>]> = [
        ["elementBlockFixture", async () => { if (elementBlockFixture) await elementBlockFixture.cleanup(); }],
        ["libraryFixture", async () => { if (libraryFixture) await libraryFixture.cleanup(); }],
        [
          "moveBlockFixturePage",
          async () => {
            if (!moveBlockFixturePageId) return;
            const { ContentTestHelper } = await import(
              "../../src/umbraco-api/tools/content/__tests__/helpers/content-test-helper.js"
            );
            await ContentTestHelper.cleanupById(moveBlockFixturePageId);
          },
        ],
        ["moveBlockDonorFixture", async () => { if (moveBlockDonorFixture) await moveBlockDonorFixture.cleanup(); }],
        [
          // The transfer scenario's Element is created by the LLM, so remove it by name.
          "libraryTransferElement",
          async () => {
            const { ElementTestHelper } = await import(
              "../../src/umbraco-api/tools/element/__tests__/helpers/element-test-helper.js"
            );
            await ElementTestHelper.cleanupByName(LIBRARY_TRANSFER_ELEMENT_NAME);
          },
        ],
      ];
      for (const [label, step] of cleanupSteps) {
        try {
          await step();
        } catch (error) {
          console.log(`Error cleaning up '${label}':`, error);
        }
      }
    } finally {
      delete process.env.USE_IN_PROCESS_CMS;
    }
  }, 120000);

  it(
    "editor asks to publish a page",
    runScenarioTest({
      prompt:
        "Find the homepage and publish it for me.",
      tools: [
        "search-content",
        "get-page",
        "list-children",
        "publish-page",
      ],
      requiredTools: ["publish-page"],
      successPattern: /publish|live|published/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to update content on a page",
    runScenarioTest({
      prompt:
        "Find the homepage and use edit-page to set its title field to 'Explore Our World'. Always make the edit even if the value appears unchanged.",
      tools: [
        "search-content",
        "get-page",
        "list-children",
        "edit-page",
      ],
      requiredTools: ["edit-page"],
      successPattern: /update|edit|saved|changed|field/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to take a page offline",
    runScenarioTest({
      prompt:
        "Can you unpublish the homepage? We need to take it offline temporarily.",
      tools: [
        "search-content",
        "get-page",
        "list-children",
        "unpublish-page",
      ],
      requiredTools: ["unpublish-page"],
      successPattern: /unpublish|offline|draft|removed/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to revert a page to a previous version",
    runScenarioTest({
      prompt:
        "The homepage was changed by mistake. Use list-versions to fetch its version history, pick the most recent previously-published version (the second entry — the first is the current draft), and roll back to it. Don't ask for clarification — just proceed.",
      tools: [
        "search-content",
        "get-page",
        "list-children",
        "list-versions",
        "rollback-page",
      ],
      requiredTools: ["list-versions", "rollback-page"],
      successPattern: /roll|revert|version|previous|restored/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to change a value inside a block",
    runScenarioTest({
      prompt:
        "I need you to set the pageSize to 7 in the contentRows block on the homepage. Use inspect-blocks to find the block, then use edit-block to set the value. Always make the edit even if the value appears unchanged.",
      tools: [
        "search-content",
        "get-page",
        "list-children",
        "inspect-blocks",
        "compare-draft-to-published",
        "edit-block",
      ],
      requiredTools: ["inspect-blocks", "edit-block"],
      successPattern: /update|edit|block|saved|changed|pageSize/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to change a value inside a block on a Library element",
    runScenarioTest({
      prompt:
        `Find the Library element named "${ELEMENT_BLOCK_NAME}". Use inspect-element-blocks to discover its block property alias and the block's contentKey, then use edit-element-block to set that block's "title" property to "Updated by eval". Always make the edit even if the value appears unchanged.`,
      tools: [
        "search-elements",
        "list-element-children",
        "get-element",
        "inspect-element-blocks",
        "edit-element",
        "edit-element-block",
      ],
      requiredTools: ["inspect-element-blocks", "edit-element-block"],
      successPattern: /update|edit|block|saved|changed|title/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to add a new block under an existing one",
    runScenarioTest({
      prompt:
        'Add a new block of the same type to the end of the contentRows property on the homepage. Use inspect-blocks to find the property and a sample contentTypeKey on the homepage, then call add-blocklist-block to append the new block. Seed exactly one of the block\'s plain number properties (e.g. pageSize) with this exact placeholder value: 94207 (needed so a later step can find this exact block — pick a number property, not a content/media picker or boolean, since a plain number is guaranteed to round-trip unchanged).',
      tools: [
        "search-content",
        "get-page",
        "list-children",
        "inspect-blocks",
        "add-blocklist-block",
        "add-blockgrid-block",
        "add-rte-block",
        "get-property-value-template",
      ],
      requiredTools: ["inspect-blocks", "add-blocklist-block"],
      successPattern: /added|block|saved|new/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to move one section above another on a page",
    runScenarioTest({
      prompt:
        `On the page "${MOVE_BLOCK_FIXTURE_PAGE_NAME}", move the last section in the "blocks" property so it sits above the first section. Use inspect-blocks to find the sections, then use move-block to reorder them.`,
      tools: [
        "search-content",
        "get-page",
        "list-children",
        "inspect-blocks",
        "move-block",
        "sort-children",
      ],
      requiredTools: ["inspect-blocks", "move-block"],
      successPattern: /moved|reorder|above|order|first/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to remove a block from a page",
    runScenarioTest({
      prompt:
        "Remove the block from the contentRows property on the homepage whose properties contain the placeholder number 94207 (added earlier in this test run). Use inspect-blocks to find it and read its contentKey, then call delete-block to remove it.",
      tools: [
        "search-content",
        "get-page",
        "list-children",
        "inspect-blocks",
        "delete-block",
      ],
      requiredTools: ["inspect-blocks", "delete-block"],
      successPattern: /remove|deleted|gone|saved/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to make a block on a page reusable across the site (Transfer to Library)",
    runScenarioTest({
      prompt:
        `On the page "${LIBRARY_PAGE_NAME}", the block in the "blocks" property should become reusable content that other pages can share. Move it into the Library as an Element named "${LIBRARY_TRANSFER_ELEMENT_NAME}".`,
      tools: [
        "search-content",
        "list-children",
        "get-page",
        "inspect-blocks",
        "transfer-block-to-library",
        "disconnect-block-from-library",
        "add-library-block",
        "edit-element",
        "create-element",
      ],
      requiredTools: ["inspect-blocks", "transfer-block-to-library"],
      successPattern: /librar|transferred|reusable|shared/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to stop a page sharing a Library block (Disconnect from Library)",
    runScenarioTest({
      prompt:
        `On the page "${LIBRARY_PAGE_NAME}", the "blocks" property uses shared Library content. I want this page to have its own copy that I can change without affecting other pages. Don't change the Library Element itself.`,
      tools: [
        "search-content",
        "list-children",
        "get-page",
        "inspect-blocks",
        "transfer-block-to-library",
        "disconnect-block-from-library",
        "edit-block",
        "edit-element",
        "delete-block",
      ],
      requiredTools: ["inspect-blocks", "disconnect-block-from-library"],
      successPattern: /disconnect|local|copy|own/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to reuse an existing Library Element on a page",
    runScenarioTest({
      prompt:
        `Add the Library Element "${LIBRARY_EXISTING_ELEMENT_NAME}" to the end of the "blocks" property on the page "${LIBRARY_PAGE_NAME}", as shared content (not a copy).`,
      tools: [
        "search-content",
        "list-children",
        "get-page",
        "inspect-blocks",
        "search-elements",
        "list-element-children",
        "get-element",
        "add-library-block",
        "add-blocklist-block",
      ],
      requiredTools: ["add-library-block"],
      successPattern: /added|librar|shared|linked/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks to apply a page's template explicitly",
    runScenarioTest({
      prompt:
        "Find the homepage, use list-page-templates to discover which template it allows, and use set-page-template to explicitly apply that template (the default one) — useful when restoring after a template was cleared. Always go through with the change.",
      tools: [
        "search-content",
        "get-page",
        "list-children",
        "list-page-templates",
        "set-page-template",
      ],
      requiredTools: ["list-page-templates", "set-page-template"],
      successPattern: /template|applied|saved|set/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "full tool set: multi-step edit and publish",
    runScenarioTest({
      prompt:
        "Find the homepage, use inspect-blocks on the contentRows property, then use edit-block to set showPagination to true, then publish the page. Always make the edit even if the value appears unchanged.",
      tools: allTools,
      requiredTools: ["inspect-blocks", "edit-block", "publish-page"],
      successPattern: /publish|updated|block|live/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "manage content notification subscriptions",
    runScenarioTest({
      prompt:
        "Find the homepage with search-content, then use get-content-notifications to see the current subscriptions, then use set-content-notifications to subscribe to every available action on that page. Finally confirm with get-content-notifications that the subscriptions were saved.",
      tools: [
        "search-content",
        "get-content-notifications",
        "set-content-notifications",
      ],
      requiredTools: [
        "get-content-notifications",
        "set-content-notifications",
      ],
      successPattern: /subscrib|notific|saved|confirm|action/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "recycle bin: list and cancel empty when confirmation declined",
    runScenarioTest({
      prompt:
        "First call list-recycle-bin with type 'content' to see what's in the content recycle bin. Then try to empty-recycle-bin for type 'content'. When the elicitation asks you to confirm, decline it. Finally, state whether the bin was emptied or not.",
      tools: allTools,
      requiredTools: ["list-recycle-bin", "empty-recycle-bin"],
      successPattern: /cancel|declin|not empt|still|aborted|empty/i,
      verbose: true,
      options: {
        onElicitation: async () => ({
          action: "decline",
          content: {},
        }),
      },
    }),
    timeout
  );
});
