/**
 * Read-Only Workflow Eval Tests
 *
 * These tests are safe to run in parallel — they only read content,
 * never mutate it. Split from write workflows to enable parallel execution.
 */

import { describe, it } from "@jest/globals";
import {
  runScenarioTest,
  setupConsoleMock,
  getDefaultTimeoutMs,
} from "@umbraco-cms/mcp-server-sdk/evals";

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

describe("Read-Only Workflows", () => {
  setupConsoleMock();

  const timeout = getDefaultTimeoutMs();

  it(
    "editor asks to find a specific page and see its content",
    runScenarioTest({
      prompt:
        "Can you find the homepage and show me what content is on it?",
      tools: ["search-content", "get-page", "list-children"],
      requiredTools: ["get-page"],
      successPattern: /home|content|field|value|page/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks what pages are on the site",
    runScenarioTest({
      prompt:
        "What pages do we have on the site? Give me an overview of the site structure.",
      tools: ["list-children", "get-page", "search-content"],
      requiredTools: ["list-children"],
      successPattern: /home|page|site|structure/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks about version history of a page",
    runScenarioTest({
      prompt:
        "Has anyone made changes to the homepage recently? Show me its version history.",
      tools: [
        "search-content",
        "get-page",
        "list-children",
        "list-versions",
      ],
      requiredTools: ["list-versions"],
      successPattern: /version|change|history|date|modified/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor searches for content by topic",
    runScenarioTest({
      prompt:
        "I'm looking for any pages that mention 'home' — can you find them for me?",
      tools: ["search-content", "get-page", "list-children"],
      requiredTools: ["search-content"],
      successPattern: /found|result|match|home|page/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor wants to drill into a section of the site",
    runScenarioTest({
      prompt:
        "Show me the top-level pages, then drill into whichever one has child pages so I can see what's underneath it.",
      tools: ["list-children", "get-page"],
      requiredTools: ["list-children"],
      successPattern: /child|under|page|section/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks what page types are available",
    runScenarioTest({
      prompt:
        "What types of pages can I create on this site?",
      tools: ["list-document-types", "list-children", "get-page"],
      requiredTools: ["list-document-types"],
      successPattern: /type|document|template|content/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "editor asks what blocks are on a page",
    runScenarioTest({
      prompt:
        "Show me the block content structure of the homepage — I want to see what blocks are on the page and what's in them.",
      tools: [
        "search-content",
        "get-page",
        "list-children",
        "inspect-blocks",
        "compare-draft-to-published",
      ],
      requiredTools: ["inspect-blocks"],
      successPattern: /block|content|property|structure|no block/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "full tool set: simple read doesn't trigger writes",
    runScenarioTest({
      prompt:
        "What's on the homepage? Just show me what content it has.",
      tools: allTools,
      requiredTools: ["get-page"],
      successPattern: /home|content|field|value|page/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "full tool set: block summary guides to inspect-blocks",
    runScenarioTest({
      prompt:
        "Get the homepage details, and if there are any blocks on it, show me what's inside them.",
      tools: allTools,
      requiredTools: ["get-page", "inspect-blocks"],
      successPattern: /block|content|property|inspect/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "full tool set: site structure uses tree tools",
    runScenarioTest({
      prompt:
        "Give me the full site tree — use report-site-tree-summary to show the structure.",
      tools: allTools,
      requiredTools: ["report-site-tree-summary"],
      successPattern: /page|site|tree|structure|child/i,
      verbose: true,
    }),
    timeout
  );
});
