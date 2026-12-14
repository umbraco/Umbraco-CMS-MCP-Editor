import { z } from "zod";
import { withStandardDecorators, createToolResult, ToolDefinition } from "@umbraco-cms/mcp-server-sdk";
import { chainCms } from "../../../cms-chain.js";
import { fetchPreviewUrl, previewUrlSchema } from "../../helpers/preview-url.js";
import { validateDocumentState, validationResultSchema, describeValidationOutcome } from "../../helpers/validate-document.js";
import { resolveEditorAliases, type ResolvedPageValue } from "../../content/helpers/resolve-editor-aliases.js";
import { resolvePageCulture } from "../../content/helpers/resolve-page-culture.js";

const inputSchema = {
  blueprintId: z.guid().describe("The ID of the blueprint to start from. Call list-blueprints to find one."),
  name: z.string().describe("The name of the new page"),
  parentId: z.guid().optional().describe("The ID of the parent page. If omitted, the page is created at the root"),
  culture: z.string().optional().describe("Culture (ISO code, e.g. en-US) to create the page in. Only used when the blueprint's document type varies by culture; defaults to the site's default language. Call list-languages for the available cultures."),
  values: z.array(z.object({
    alias: z.string().describe("The property alias"),
    value: z.any().describe("The property value"),
    culture: z.string().nullable().optional().describe("The culture code for variant content"),
    segment: z.string().nullable().optional().describe("The segment for segmented content"),
  })).optional().describe("Optional property values that replace the blueprint's value for the same property. Keep these to a few simple values; edit blocks afterwards with the block tools."),
};

const outputSchema = z.object({
  message: z.string(),
  id: z.string(),
  name: z.string(),
  blueprint: z.object({
    id: z.string(),
    name: z.string(),
  }).describe("The blueprint the page was created from"),
  documentTypeId: z.string().describe("The blueprint's document type, which the new page uses"),
  culture: z.string().nullable().describe("The culture the page was created in. Null when the document type does not vary by culture."),
  previewUrl: previewUrlSchema,
  validation: validationResultSchema,
});

type BlueprintValue = {
  alias: string;
  value?: unknown;
  culture?: string | null;
  segment?: string | null;
  editorAlias: string;
};

const sameCulture = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

const valueKey = (v: { alias: string; culture: string | null; segment: string | null }) =>
  `${v.alias}\u0000${(v.culture ?? "").toLowerCase()}\u0000${v.segment ?? ""}`;

const tool: ToolDefinition<typeof inputSchema, typeof outputSchema> = {
  name: "create-page-from-blueprint",
  description: "Create a new draft page from a blueprint, the same as Create > choose blueprint in the backoffice. The page gets the blueprint's document type and a copy of all its content, including blocks, block settings and layouts, so prefer this over rebuilding a blueprint by hand with create-page and the add-block tools. The page is NOT published. Call list-blueprints first to find a blueprintId. Pass `name` and an optional `parentId` (the blueprint's document type must be allowed there). Optional `values` replace the blueprint's value for those properties; change anything else afterwards with edit-page, edit-block and the add-block tools. On a multilingual site the page is created in `culture` (default: the site's default language); the blueprint's content in that culture is used, or its first culture's content when it has none in that culture.",
  inputSchema,
  outputSchema,
  slices: ["create"],
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  handler: async ({ blueprintId, name, parentId, culture, values }) => {
    // The scaffold endpoint is what the backoffice uses: it returns the
    // blueprint's values ready to become a new document, unlike
    // get-document-blueprint which returns them as stored. Each page created
    // this way gets its own block and settings keys (asserted in the tests).
    const scaffoldResult = await chainCms("get-document-blueprint-scaffold", { id: blueprintId });
    if (!scaffoldResult.ok) return scaffoldResult.errorResult;
    const scaffold = scaffoldResult.data;
    const documentTypeId = scaffold.documentType.id;
    const blueprintName = scaffold.variants?.[0]?.name ?? blueprintId;

    const cultureResult = await resolvePageCulture(documentTypeId, culture);
    if (!cultureResult.ok) return cultureResult.errorResult;
    const { culture: pageCulture, documentType, siteCultures } = cultureResult;

    // A culture-variant blueprint holds content per culture, but the page is
    // created in one. Take the blueprint's content in that culture, or in its
    // first culture when it has none there, and store it in the page's culture.
    const blueprintValues = (scaffold.values ?? []) as BlueprintValue[];
    let sourceCulture: string | null = null;
    if (pageCulture) {
      const blueprintCultures = [
        ...(scaffold.variants ?? []).map((v) => v.culture),
        ...blueprintValues.map((v) => v.culture),
      ].filter((c): c is string => typeof c === "string" && c.length > 0);
      sourceCulture = blueprintCultures.find((c) => sameCulture(c, pageCulture)) ?? blueprintCultures[0] ?? null;
    }
    const startingValues: ResolvedPageValue[] = blueprintValues
      .filter((v) => !v.culture || sameCulture(v.culture, sourceCulture))
      .map((v) => ({
        alias: v.alias,
        value: v.value,
        culture: v.culture ? pageCulture : null,
        segment: v.segment ?? null,
        editorAlias: v.editorAlias,
      }));

    // Overrides get the same editorAlias/culture resolution as create-page.
    // resolveEditorAliases appends property presets after the caller's values;
    // they're dropped here, since the blueprint supplies the starting content.
    let overrides: ResolvedPageValue[] = [];
    if (values?.length) {
      const resolved = await resolveEditorAliases(documentTypeId, values, { defaultCulture: pageCulture, documentType, siteCultures });
      if (!resolved.ok) return resolved.errorResult;
      overrides = resolved.values.slice(0, values.length);
    }
    const overrideKeys = new Set(overrides.map(valueKey));
    const mergedValues = [
      ...startingValues.filter((v) => !overrideKeys.has(valueKey(v))),
      ...overrides,
    ];

    const createResult = await chainCms("create-document", {
      documentTypeId,
      name,
      values: mergedValues,
      ...(pageCulture ? { cultures: [pageCulture] } : {}),
      ...(parentId ? { parentId } : {}),
    });
    if (!createResult.ok) return createResult.errorResult;
    const createdId = createResult.data.id;

    const validation = createdId
      ? await validateDocumentState(createdId)
      : { valid: true, errors: [] };
    let baseMessage = `Created draft page "${name}" from blueprint "${blueprintName}"`;
    if (pageCulture && sourceCulture && !sameCulture(sourceCulture, pageCulture)) {
      baseMessage += ` using the blueprint's ${sourceCulture} content (it has none in ${pageCulture})`;
    }
    const message = describeValidationOutcome(baseMessage, validation);

    return createToolResult({
      message,
      id: createdId,
      name,
      blueprint: { id: blueprintId, name: blueprintName },
      documentTypeId,
      culture: pageCulture,
      previewUrl: createdId ? await fetchPreviewUrl(createdId) : null,
      validation,
    });
  },
};

export default withStandardDecorators(tool);
