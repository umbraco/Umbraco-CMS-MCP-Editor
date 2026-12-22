/**
 * Scheduling and Redirect Workflow Eval Tests
 *
 * These tests cover scheduled publishing (checking publish status, listing
 * scheduled content, scheduling a page, and cancelling schedules) and URL
 * redirect management (listing redirects, fetching a single redirect, deleting
 * a redirect, and checking redirect tracking status).
 *
 * Write operations use elicitation which is auto-accepted by the eval runner.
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
  // DISABLED — global tree-walking collections are not registered (see #20). Do not
  // add scenarios that require these until the collections are re-enabled:
  //   Content Reporting: report-stale-content, report-unpublished, report-recently-changed,
  //                      report-content-by-type, report-translation-coverage
  //   Content Health (dropped in #46): report-empty-fields, report-short-content, report-media-missing-alt
  //   Media Health: report-large-media
  // Site Structure
  "report-site-tree-summary",
  "report-deep-pages",
  // Relationships
  "report-content-references",
  // DISABLED (tree walk): report-orphan-pages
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
  // Dropped from the product (#46) — not registered: "list-scheduled-content"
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

describe("Scheduling and Redirect Workflows", () => {
  setupConsoleMock();

  const timeout = getDefaultTimeoutMs();

  it(
    "check publish status",
    runScenarioTest({
      prompt:
        "Use get-publish-status to check the publish state of the homepage. First find the homepage with list-children.",
      tools: allTools,
      requiredTools: ["get-publish-status"],
      successPattern: /publish|state|status|schedule|variant/i,
      verbose: true,
    }),
    timeout
  );

  // Removed: "list scheduled content" required list-scheduled-content, which was
  // dropped from the product in #46 (not registered). See issue #20.

  it(
    "schedule a page",
    runScenarioTest({
      prompt:
        "Schedule the homepage to publish on 2099-01-01T09:00:00Z. First find the homepage with list-children.",
      tools: allTools,
      requiredTools: ["schedule-publish"],
      successPattern: /schedule|publish|confirm|2099/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "list redirects",
    runScenarioTest({
      prompt:
        "What URL redirects are configured on the site? Use list-redirects.",
      tools: ["list-redirects", "get-redirect-status"],
      requiredTools: ["list-redirects"],
      successPattern: /redirect|url|none|found/i,
      verbose: true,
    }),
    timeout
  );

  it(
    "check redirect tracking",
    runScenarioTest({
      prompt:
        "Is URL redirect tracking enabled? Use get-redirect-status.",
      tools: ["get-redirect-status"],
      requiredTools: ["get-redirect-status"],
      successPattern: /redirect|tracking|enabled|disabled/i,
      verbose: true,
    }),
    timeout
  );
});
