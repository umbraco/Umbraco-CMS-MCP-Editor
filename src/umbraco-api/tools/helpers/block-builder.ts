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

  const presetResult = await fetchPresetValues(allProperties, new Set(values.map(v => v.alias)));
  if (!presetResult.ok) return presetResult;

  return {
    ok: true,
    properties: [
      ...values.map(v => toProperty(v.alias, v.value)),
      ...presetResult.presets.map(p => toProperty(p.alias, p.value)),
    ],
  };
}

type NewBlockPropertiesResult =
  | { ok: true; properties: BlockProperty[]; settings?: { properties: BlockProperty[] } }
  | { ok: false; errorResult: ReturnType<typeof createToolResultError> };

/**
 * Builds create-document-block's `properties` and `settings` from the editor
 * tools' values/settingsValues. The settings element type itself comes from the
 * data type configuration on the CMS side; settingsTypeKey is only used to
 * resolve which settings properties vary by culture/segment.
 */
export async function toNewBlockProperties(
  contentTypeKey: string,
  values: ReadonlyArray<BlockValue>,
  settingsTypeKey: string | undefined,
  settingsValues: ReadonlyArray<BlockValue> | undefined,
  culture: string | null,
  segment: string | null,
): Promise<NewBlockPropertiesResult> {
  const content = await toBlockProperties("contentTypeKey", contentTypeKey, values, culture, segment);
  if (!content.ok) return content;
  if (!settingsTypeKey) return { ok: true, properties: content.properties };
  const settings = await toBlockProperties("settingsTypeKey", settingsTypeKey, settingsValues ?? [], culture, segment);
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
