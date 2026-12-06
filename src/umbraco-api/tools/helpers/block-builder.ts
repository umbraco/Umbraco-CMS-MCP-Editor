import { chainCms, extractInnerProblemDetails } from "../../cms-chain.js";
import { createToolResult, createToolResultError } from "@umbraco-cms/mcp-server-sdk";
import { fetchPreviewUrl } from "./preview-url.js";
import { validateDocumentState } from "./validate-document.js";
import { fetchPresetValues } from "./property-value-presets.js";
import { resolveDocumentTypeProperties } from "../content/helpers/resolve-document-type-properties.js";

export type BlockValue = { alias: string; value: unknown };

export type Position = {
  mode: "append" | "prepend" | "before" | "after";
  anchorContentKey?: string;
};

type BlockProperty ={ alias: string; value: unknown; culture: string | null; segment: string | null };

type BlockPropertiesResult =
  | { ok: true; properties: BlockProperty[] }
  | { ok: false; errorResult: ReturnType<typeof createToolResultError> };

/**
 * Maps editor-supplied block values onto create-document-block's property shape,
 * plus a property value preset (see property-value-presets.ts) for each element
 * property the caller left out — matching what the backoffice does for a new
 * block. The document's culture/segment is only stamped on element properties
 * that vary by it — create-document-block rejects a culture on an invariant
 * property.
 */
async function toBlockProperties(
  fieldName: "contentTypeKey" | "settingsTypeKey",
  elementTypeKey: string,
  values: ReadonlyArray<BlockValue>,
  culture: string | null,
  segment: string | null,
  applyPresets: boolean,
): Promise<BlockPropertiesResult> {
  const docTypeResult = await chainCms("get-document-type-by-id", { id: elementTypeKey });
  if (!docTypeResult.ok) {
    // A stale contentTypeKey/settingsTypeKey (the block's element type was
    // deleted, or the id came from an earlier inspect-blocks call whose data
    // has since moved on) surfaces here as a bare chained 404 — tell the
    // caller what to do about it instead of passing the raw ProblemDetails
    // through. Any other status (permissions, a real server error) is a
    // genuine failure, so it passes through unchanged. toBlockProperties is
    // called once for contentTypeKey and, separately, once for
    // settingsTypeKey — fieldName says which one actually failed, so the
    // caller isn't told to re-check the wrong argument.
    const problem = extractInnerProblemDetails(docTypeResult.errorResult as unknown as Record<string, unknown>);
    if (problem.status === 404) {
      return {
        ok: false,
        errorResult: createToolResultError({
          status: 404,
          title: "Element type not found",
          detail: `No element type found for ${fieldName} '${elementTypeKey}'. It may be stale — re-run inspect-blocks on the page to get a current element type id.`,
        }),
      };
    }
    return { ok: false, errorResult: docTypeResult.errorResult };
  }
  // Own + composition-inherited properties, so a preset (and culture/segment
  // stamping) also reaches a property the element type inherits. A composition
  // that fails to load only loses its presets — the caller's values are sent
  // regardless, exactly as before.
  const resolved = await resolveDocumentTypeProperties(elementTypeKey, docTypeResult.data);
  const allProperties = resolved.ok ? resolved.properties : docTypeResult.data.properties;
  const definitions = new Map(allProperties.map(p => [p.alias, p]));
  const toProperty = (alias: string, value: unknown): BlockProperty => {
    const def = definitions.get(alias);
    return {
      alias,
      value,
      culture: def?.variesByCulture ? culture : null,
      segment: def?.variesBySegment ? segment : null,
    };
  };

  const presets = applyPresets
    ? await fetchPresetValues(allProperties, new Set(values.map(v => v.alias)), { culture })
    : [];

  return {
    ok: true,
    properties: [
      ...values.map(v => toProperty(v.alias, v.value)),
      ...presets.map(p => toProperty(p.alias, p.value)),
    ],
  };
}

/** The document property a new block is being added to. */
export interface BlockHost {
  documentTypeId: string;
  propertyAlias: string;
}

/**
 * The settings element type the block editor on `host` configures for blocks of
 * `contentTypeKey` (the `blocks[].settingsElementTypeKey` of its BlockList /
 * BlockGrid / Rich Text data type), or `undefined` when there is none or it
 * can't be read.
 */
async function fetchConfiguredSettingsTypeKey(host: BlockHost, contentTypeKey: string): Promise<string | undefined> {
  const docType = await resolveDocumentTypeProperties(host.documentTypeId);
  if (!docType.ok) return undefined;
  const dataTypeId = docType.properties.find(p => p.alias === host.propertyAlias)?.dataType?.id;
  if (!dataTypeId) return undefined;
  const batch = await chainCms("get-data-type-batch", { id: [dataTypeId] });
  if (!batch.ok) return undefined;
  const blocks = batch.data.items[0]?.values?.find(v => v.alias === "blocks")?.value;
  if (!Array.isArray(blocks)) return undefined;
  const block = blocks.find(
    (b): b is { settingsElementTypeKey?: unknown } =>
      typeof b === "object" && b !== null && (b as { contentElementTypeKey?: unknown }).contentElementTypeKey === contentTypeKey,
  );
  return typeof block?.settingsElementTypeKey === "string" ? block.settingsElementTypeKey : undefined;
}

type NewBlockPropertiesResult =
  | { ok: true; properties: BlockProperty[]; settings?: { properties: BlockProperty[] } }
  | { ok: false; errorResult: ReturnType<typeof createToolResultError> };

/**
 * Builds create-document-block's `properties` and `settings` from the editor
 * tools' values/settingsValues. The settings element type itself comes from the
 * data type configuration on the CMS side; settingsTypeKey is only used to
 * resolve which settings properties vary by culture/segment.
 *
 * Settings get presets only when `settingsTypeKey` is the settings element type
 * the block editor on `host` actually configures for `contentTypeKey` — a
 * mistaken settingsTypeKey must not pull another element type's preset aliases
 * into the block's settings. Without `host`, or when the configuration can't be
 * read, settings get no presets and are sent exactly as supplied.
 */
export async function toNewBlockProperties(
  contentTypeKey: string,
  values: ReadonlyArray<BlockValue>,
  settingsTypeKey: string | undefined,
  settingsValues: ReadonlyArray<BlockValue> | undefined,
  culture: string | null,
  segment: string | null,
  host?: BlockHost,
): Promise<NewBlockPropertiesResult> {
  const content = await toBlockProperties("contentTypeKey", contentTypeKey, values, culture, segment, true);
  if (!content.ok) return content;
  if (!settingsTypeKey) return { ok: true, properties: content.properties };
  const settingsPresets = host !== undefined && (await fetchConfiguredSettingsTypeKey(host, contentTypeKey)) === settingsTypeKey;
  const settings = await toBlockProperties("settingsTypeKey", settingsTypeKey, settingsValues ?? [], culture, segment, settingsPresets);
  if (!settings.ok) return settings;
  return { ok: true, properties: content.properties, settings: { properties: settings.properties } };
}

export function toPlacement(position: Position): { position: Position["mode"]; contentKey?: string } {
  return position.mode === "before" || position.mode === "after"
    ? { position: position.mode, contentKey: position.anchorContentKey }
    : { position: position.mode };
}

/**
 * Shared response for the block write tools once the chained CMS write has
 * succeeded: re-validates the document and attaches the preview URL.
 */
export async function buildBlockWriteResult(id: string, pageName: string, contentKey: string, baseMessage: string) {
  const validation = await validateDocumentState(id);
  const message = validation.valid
    ? baseMessage
    : `${baseMessage} — but ${validation.errors.length} validation error(s) must be resolved before this page can be published`;

  return createToolResult({
    message,
    id,
    name: pageName,
    contentKey,
    previewUrl: await fetchPreviewUrl(id),
    validation,
  });
}

export function isBlockListOrGridValue(value: any): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Array.isArray(value.contentData)
  );
}

export function isRteWithBlocks(value: any): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof value.markup === "string" &&
    value.blocks !== null &&
    typeof value.blocks === "object" &&
    Array.isArray(value.blocks?.contentData)
  );
}

/**
 * A block's settings live in a separate `settingsData` entry under their own
 * key, paired with the content only via the layout. Returns the settingsKey
 * for `contentKey`, recursing through BlockGrid `areas[].items[]`.
 */
export function findSettingsKey(container: unknown, contentKey: string): string | undefined {
  const layout = (container as { layout?: Record<string, unknown> } | null)?.layout;
  if (!layout || typeof layout !== "object") return undefined;
  return searchLayout(Object.values(layout), contentKey);
}

function searchLayout(entries: unknown[], contentKey: string): string | undefined {
  for (const entry of entries) {
    if (Array.isArray(entry)) {
      const found = searchLayout(entry, contentKey);
      if (found) return found;
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const candidate = entry as { contentKey?: string; settingsKey?: unknown; areas?: unknown[]; items?: unknown[] };
    if (candidate.contentKey === contentKey) {
      return typeof candidate.settingsKey === "string" && candidate.settingsKey.length > 0
        ? candidate.settingsKey
        : undefined;
    }
    for (const nested of [candidate.areas, candidate.items]) {
      if (Array.isArray(nested)) {
        const found = searchLayout(nested, contentKey);
        if (found) return found;
      }
    }
  }
  return undefined;
}
