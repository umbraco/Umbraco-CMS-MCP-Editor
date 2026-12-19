/**
 * Extended snapshot helpers for editor MCP tools.
 *
 * The SDK's createSnapshotResult normalizes standard date fields (createDate, updateDate, etc.)
 * but editor tools use additional fields like `lastModified` that also need normalization.
 * This helper also normalizes all UUIDs in nested property values (e.g. block list content
 * with mediaKey, key, contentTypeKey) so snapshots are stable across Umbraco instances.
 */

import { createSnapshotResult } from "@umbraco-cms/mcp-server-sdk/testing";

const NORMALIZED_DATE = "NORMALIZED_DATE";
const NORMALIZED_UUID = "00000000-0000-0000-0000-000000000000";
const NORMALIZED_VALUE = "[NORMALIZED_VALUE]";
const NORMALIZED_PREVIEW_URL = "<preview-url>";
const NORMALIZED_PUBLISHED_URL = "<published-url>";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Umbraco appends " (N)" to duplicate names — strip the suffix for stable snapshots */
const DUPLICATE_SUFFIX_REGEX = /^(_Test .+?) \(\d+\)$/;
/** Same pattern but for occurrences inside message strings */
const DUPLICATE_SUFFIX_IN_STRING_REGEX = /(_Test [^"]+?) \(\d+\)/g;

/** Date fields used by editor MCP tools that the SDK doesn't normalize */
const EDITOR_DATE_FIELDS = ["lastModified"];

/** Fields known to contain UUIDs in nested content (block lists, media pickers, versions, etc.) */
const UUID_FIELDS = ["key", "mediaKey", "contentTypeKey", "previousVersionId", "currentVersionId", "versionId"];

/**
 * Check if an object looks like a property value entry (has alias + editorAlias).
 * These contain mutable user content in the `value` field that changes between
 * test runs (e.g. when bulk-set-property modifies the Home page title).
 */
function isPropertyValueEntry(obj: object): boolean {
  return "alias" in obj && "editorAlias" in obj && "value" in obj;
}

function normalizeEditorFields(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map(normalizeEditorFields);
  if (typeof obj !== "object") return obj;

  const normalized: Record<string, unknown> = { ...obj };

  // Strip Umbraco's duplicate-name suffix " (N)" from test page names
  if (typeof normalized.name === "string") {
    const nameMatch = normalized.name.match(DUPLICATE_SUFFIX_REGEX);
    if (nameMatch) {
      normalized.name = nameMatch[1];
    }
  }

  // Strip duplicate suffix from message strings that mention test page names
  if (typeof normalized.message === "string") {
    normalized.message = normalized.message.replace(DUPLICATE_SUFFIX_IN_STRING_REGEX, "$1");
  }

  // Normalize extracted body content (mutable — depends on current page property values)
  if (typeof normalized.bodyContent === "string" && normalized.bodyContent.length > 0) {
    normalized.bodyContent = "[NORMALIZED_BODY]";
  }

  // Normalize mutable property values (objects with alias + editorAlias + value)
  if (isPropertyValueEntry(normalized)) {
    normalized.value = NORMALIZED_VALUE;
  }

  // Normalize the `url` string inside a previewUrl { url, requiresBackofficeAuth }
  // object to a placeholder — keeps snapshots port-independent across worktrees.
  if (typeof normalized.url === "string" && normalized.requiresBackofficeAuth === true) {
    normalized.url = NORMALIZED_PREVIEW_URL;
  }

  // Normalize each entry in a publishedUrls array to a placeholder — avoids
  // coupling snapshots to port or URL segment drift (names with " (N)" suffixes
  // yield different segments between runs).
  if (Array.isArray(normalized.publishedUrls)) {
    normalized.publishedUrls = normalized.publishedUrls.map((u: unknown) =>
      typeof u === "string" ? NORMALIZED_PUBLISHED_URL : u
    );
  }

  // Normalize a plain `url: string` field (reports/audits that surface a
  // single published URL rather than the publishedUrls array) to the same
  // placeholder — but only when it's non-empty, so a draft-only fixture's
  // `""` still round-trips untouched and stays meaningful in the snapshot.
  // Excludes the previewUrl `{ url, requiresBackofficeAuth: true }` shape,
  // which is normalized separately above.
  if (
    typeof normalized.url === "string" &&
    normalized.url.length > 0 &&
    normalized.requiresBackofficeAuth !== true
  ) {
    normalized.url = NORMALIZED_PUBLISHED_URL;
  }

  for (const field of EDITOR_DATE_FIELDS) {
    if (normalized[field] && typeof normalized[field] === "string") {
      normalized[field] = NORMALIZED_DATE;
    }
  }

  for (const field of UUID_FIELDS) {
    const fieldValue = normalized[field];
    if (fieldValue && typeof fieldValue === "string" && UUID_REGEX.test(fieldValue)) {
      normalized[field] = NORMALIZED_UUID;
    }
  }

  for (const key of Object.keys(normalized)) {
    if (typeof normalized[key] === "object" && normalized[key] !== null) {
      normalized[key] = normalizeEditorFields(normalized[key]);
    }
  }

  return normalized;
}

/**
 * Extended createSnapshotResult that also normalizes editor-specific date fields
 * and nested UUIDs in property values.
 * Use this instead of the SDK's createSnapshotResult in editor MCP tests.
 */
/**
 * Fields the SDK normalizer expects to be objects with { id } but editor tools
 * may return as plain strings (e.g. get-page returns documentType as an alias string).
 * We wrap these in an object before SDK normalization to prevent string spreading.
 */
const SDK_ID_REFERENCE_FIELDS = ["documentType", "mediaType", "parent", "document", "user"];

function wrapStringIdRefFields(obj: unknown): unknown {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  const result: Record<string, unknown> = { ...obj };
  for (const field of SDK_ID_REFERENCE_FIELDS) {
    if (typeof result[field] === "string") {
      result[field] = { alias: result[field] };
    }
  }
  return result;
}

/** A tool result after snapshot normalization. */
export type SnapshotResult = { structuredContent?: unknown; [key: string]: unknown };

export function createEditorSnapshotResult(result: unknown, idToReplace?: string): SnapshotResult {
  // Wrap string ID-reference fields before SDK normalization to prevent
  // the SDK from spreading strings into { "0": "u", "1": "n", ... }
  const input = result as SnapshotResult | null | undefined;
  const safeResult = input?.structuredContent
    ? { ...input, structuredContent: wrapStringIdRefFields(input.structuredContent) }
    : input;

  const sdkNormalized: SnapshotResult = createSnapshotResult(safeResult, idToReplace);

  if (sdkNormalized?.structuredContent) {
    sdkNormalized.structuredContent = normalizeEditorFields(sdkNormalized.structuredContent);
  }

  return sdkNormalized;
}
