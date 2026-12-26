/**
 * Shared block-inspection primitives.
 *
 * `inspect-blocks` (documents) and `inspect-element-blocks` (Library elements)
 * present the same view over the same underlying value shapes — a BlockList /
 * BlockGrid value carries `contentData`, an RTE-with-blocks value nests the same
 * array under `blocks.contentData`. Only the entity fetched and the surrounding
 * output differ (documents carry a `previewUrl`, elements do not).
 *
 * Blocks are reported in display order. `contentData` is an unordered pool of
 * block content looked up by key; the order lives in the `layout` (BlockList /
 * BlockGrid) or in the `markup` (Rich Text), which is what `move-block` changes.
 *
 * The walk, the output schema for the block tree, and the shape predicates live
 * here so the two tools stay in lockstep. Predicates are re-exported from
 * `block-builder.ts`, which already owned them for the add/delete block tools.
 */

import { z } from "zod";
import { createToolResultError } from "@umbraco-cms/mcp-server-sdk";
import { chainCms, extractInnerProblemDetails } from "../../cms-chain.js";
import { isBlockListOrGridValue, isRteWithBlocks, type BlockDataEntry } from "./block-builder.js";

export { isBlockListOrGridValue, isRteWithBlocks };

/** A single block's flattened property. */
export interface InspectedBlockProperty {
  alias: string;
  value: unknown;
}

/** A block found inside a block-bearing property. */
export interface InspectedBlock {
  contentKey: string;
  contentTypeKey: string;
  /** Present only when the block's layout entry wires up a settings entry. */
  settingsKey?: string;
  /** The values of the block's settings entry. Present only alongside `settingsKey`
   * when that entry exists in `settingsData`. */
  settings?: InspectedBlockProperty[];
  /** BlockGrid only: the block whose area holds this block. Absent at the property root. */
  parentContentKey?: string;
  /** BlockGrid only: the area (within `parentContentKey`) that holds this block. Absent at the property root. */
  areaKey?: string;
  /** Present (true) only when nothing in the layout/markup references the block. */
  orphaned?: true;
  /** Present (true) only on an extra `contentData` entry that reuses another
   * entry's key. Umbraco renders the last entry for a key, so the earlier
   * copies are the ones marked. */
  duplicate?: true;
  properties: InspectedBlockProperty[];
}

/** Where a layout places a block: its key and, inside a BlockGrid area, its parent and area. */
export interface BlockPlacement {
  contentKey: string;
  parentContentKey?: string;
  areaKey?: string;
}

/**
 * A block that references a Library Element (Umbraco 19 reusable content)
 * instead of holding local content. Its layout entry carries
 * `isExternalContent: true` and its `contentKey` is the Element's id; there is
 * no `contentData` entry, so the content itself lives on the Element.
 */
export interface InspectedLibraryBlock {
  /** The Library Element's id (the layout entry's contentKey). */
  elementId: string;
  /** The layout entry's own key — disambiguates when one Element is used more than once. */
  layoutKey?: string;
  settingsKey?: string;
  /** Filled in by `enrichLibraryBlocks` from the Element itself. */
  elementName?: string;
  contentTypeKey?: string;
  /** Only for an Element that doesn't vary by culture — one state applies everywhere. */
  state?: string;
  /** Only for a culture-variant Element: each language's name and publish state. */
  elementVariants?: Array<{ culture: string; name: string; state: string }>;
}

/** A block-bearing property together with the blocks it contains. */
export interface InspectedBlockContainer {
  propertyAlias: string;
  editorAlias?: string;
  blocks: InspectedBlock[];
  /** Present only when the property has Library-linked blocks. */
  libraryBlocks?: InspectedLibraryBlock[];
}

/**
 * Output schema for the block tree, shared by both inspect tools so their
 * responses are structurally identical. `editTool` names the tool that consumes
 * `contentKey` for the entity in question (`edit-block` for documents,
 * `edit-element-block` for elements) so the description steers the LLM to the
 * right one.
 */
export function blockPropertiesSchema(editTool: string) {
  return z.array(z.object({
    propertyAlias: z.string().describe("The property containing these blocks"),
    editorAlias: z.string().optional(),
    blocks: z.array(z.object({
      contentKey: z.string().describe(`The block's unique key — use this with ${editTool}`),
      contentTypeKey: z.string().describe("The block's element type ID"),
      settingsKey: z.string().optional().describe("The key of the block's settings entry. Absent when the block has no settings."),
      settings: z.array(z.object({
        alias: z.string(),
        value: z.any(),
      })).optional().describe(`The block's current settings values (appearance, visibility rules and the like). Present when the block has a settings entry. Change them with ${editTool} and blockType 'settings'.`),
      parentContentKey: z.string().optional().describe("Block Grid only: the contentKey of the block whose area holds this block. Absent for blocks at the property root."),
      areaKey: z.string().optional().describe("Block Grid only: the key of the area (inside parentContentKey) that holds this block. Absent for blocks at the property root."),
      orphaned: z.literal(true).optional().describe("Present (true) only when the block's content exists but nothing in the layout/markup places it, so it isn't displayed. Orphaned blocks are listed after the displayed ones."),
      duplicate: z.literal(true).optional().describe("Present (true) only on an extra content entry that reuses another block's contentKey. Umbraco displays the last entry for a key; marked copies aren't displayed and can't be targeted separately by contentKey."),
      properties: z.array(z.object({
        alias: z.string(),
        value: z.any(),
      })),
    })).describe("The blocks in display order (BlockGrid: each block, then the blocks in its areas, each carrying parentContentKey/areaKey), followed by any orphaned or duplicate entries. Library-linked blocks are listed under libraryBlocks, not here."),
    libraryBlocks: z.array(z.object({
      elementId: z.string().describe("The Library Element's id. Pass it to disconnect-block-from-library (elementId) or delete-block (contentKey); edit the shared content itself with edit-element."),
      layoutKey: z.string().optional().describe("The layout entry's own key — use it instead of contentKey when the same Element appears more than once in this property"),
      settingsKey: z.string().optional().describe("The key of this placement's settings entry (settings stay local to the page)"),
      elementName: z.string().optional().describe("The Library Element's name"),
      contentTypeKey: z.string().optional().describe("The Element's element type ID"),
      state: z.string().optional().describe("The Element's publish state (e.g. Published, Draft), for an Element that doesn't vary by culture. A Library block only renders once its Element is published."),
      elementVariants: z.array(z.object({
        culture: z.string(),
        name: z.string(),
        state: z.string(),
      })).optional().describe("For an Element that varies by culture: each language's name and publish state. The block only renders in languages where the Element is published."),
    })).optional().describe("Blocks linked to a Library Element (reusable content shared across pages). Their content is not in `blocks`; it lives on the Element. Absent when the property has none."),
  }));
}

/** Flatten a `contentData` array into the inspected-block shape. */
export function extractBlocks(contentData: unknown[]): InspectedBlock[] {
  return (contentData as (BlockDataEntry | null | undefined)[]).map((block) => ({
    contentKey: block?.key ?? "",
    contentTypeKey: block?.contentTypeKey ?? "",
    properties: Array.isArray(block?.values)
      ? block.values.map((v) => ({ alias: v?.alias ?? "", value: v?.value }))
      : [],
  }));
}

/**
 * Find the settings entry key paired with a block's content key.
 *
 * A block's settings live in a *separate* `settingsData` entry with its own key;
 * the pairing is only recorded in the layout (`{ contentKey, settingsKey }`).
 * BlockGrid nests layout entries inside `areas[].items[]`, so the search walks
 * every layout list recursively rather than assuming a flat array.
 *
 * Returns undefined when the block has no settings entry.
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

/** A property value as returned by get-document-by-id / get-element-by-id. */
export interface WalkableValue {
  alias: string;
  editorAlias?: string | null;
  value?: unknown;
}

/**
 * Walk an entity's property values and return only those that carry blocks,
 * flattened. Pass `propertyAlias` to restrict the walk to a single property.
 *
 * RTE-with-blocks values are reported with editorAlias `Umbraco.RichText` even
 * when the payload omits it, since the blocks live under `blocks.contentData`
 * rather than at the top level and callers branch on that.
 */
export function collectBlockProperties(
  values: ReadonlyArray<WalkableValue>,
  propertyAlias?: string,
): InspectedBlockContainer[] {
  const filtered = propertyAlias
    ? values.filter((v) => v.alias === propertyAlias)
    : values;

  return filtered
    .filter((v) => isBlockListOrGridValue(v.value) || isRteWithBlocks(v.value))
    .map((v) => {
      const value = v.value as { markup?: string; contentData?: unknown[]; blocks?: { contentData?: unknown[] } };
      // RTE-with-blocks nests the block container (contentData + layout) one
      // level down under `blocks`; BlockList/BlockGrid carry it at the top.
      const isRte = isRteWithBlocks(value);
      const container = isRte ? value.blocks! : value;
      const displayOrder = isRte ? rteMarkupBlockOrder(value.markup) : layoutBlockPlacements(container);
      const libraryBlocks = collectLibraryBlocks(container);
      return {
        propertyAlias: v.alias,
        editorAlias: isRte ? "Umbraco.RichText" : (v.editorAlias ?? undefined),
        blocks: withSettings(inDisplayOrder(extractBlocks(container.contentData!), displayOrder), container),
        ...(libraryBlocks.length > 0 ? { libraryBlocks } : {}),
      };
    });
}

/**
 * Collect the Library-linked layout entries (`isExternalContent: true`) of a
 * block container, walking BlockGrid `areas[].items[]` so nested placements are
 * found too. These have no `contentData` entry, so `extractBlocks` never sees
 * them — without this walk a transferred block would be invisible.
 */
export function collectLibraryBlocks(container: unknown): InspectedLibraryBlock[] {
  const layout = (container as { layout?: Record<string, unknown> } | null)?.layout;
  if (!layout || typeof layout !== "object") return [];
  const found: InspectedLibraryBlock[] = [];
  const walk = (entries: unknown) => {
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as { contentKey?: unknown; key?: unknown; settingsKey?: unknown; isExternalContent?: unknown; areas?: unknown[] };
      if (e.isExternalContent === true && typeof e.contentKey === "string") {
        found.push({
          elementId: e.contentKey,
          ...(typeof e.key === "string" ? { layoutKey: e.key } : {}),
          ...(typeof e.settingsKey === "string" && e.settingsKey.length > 0 ? { settingsKey: e.settingsKey } : {}),
        });
      }
      for (const area of e.areas ?? []) {
        walk((area as { items?: unknown[] } | null)?.items);
      }
    }
  };
  for (const entries of Object.values(layout)) walk(entries);
  return found;
}

/**
 * Add each Library block's Element name, element type and publish state, with
 * one `get-element-batch` call for the whole tree. Best-effort: if the lookup
 * fails (e.g. no Library access), the blocks are returned with just their keys.
 */
export async function enrichLibraryBlocks(containers: InspectedBlockContainer[]): Promise<InspectedBlockContainer[]> {
  const ids = [...new Set(containers.flatMap((c) => (c.libraryBlocks ?? []).map((b) => b.elementId)))];
  if (ids.length === 0) return containers;
  const batch = await chainCms("get-element-batch", { id: ids });
  if (!batch.ok) return containers;
  const byId = new Map(batch.data.items.map((item) => [item.id, item]));
  return containers.map((c) => c.libraryBlocks
    ? {
        ...c,
        libraryBlocks: c.libraryBlocks.map((b) => {
          const element = byId.get(b.elementId);
          if (!element) return b;
          const variants = element.variants ?? [];
          const cultureVariants = variants.filter((v): v is typeof v & { culture: string } => typeof v.culture === "string" && v.culture.length > 0);
          const first = variants[0];
          return {
            ...b,
            ...(first?.name ? { elementName: first.name } : {}),
            contentTypeKey: element.documentType.id,
            // A culture-variant Element has a state per language, so a single
            // `state` (whichever variant came first) would be misleading.
            ...(cultureVariants.length > 0
              ? { elementVariants: cultureVariants.map((v) => ({ culture: v.culture, name: v.name, state: v.state })) }
              : (first?.state ? { state: first.state } : {})),
          };
        }),
      }
    : c);
}

/**
 * `<umb-rte-block>` / `<umb-rte-block-inline>` elements carry the block's
 * content key; their order in the markup is the order the blocks display in.
 * Same pattern as the chained CMS move tool's own markup reader.
 */
const RTE_BLOCK_KEY_PATTERN = /<umb-rte-block(?:-inline)?\b[^>]*\bdata-content-key=["']([^"']+)["']/gi;

/** Content keys in the order the RTE markup places them. */
export function rteMarkupBlockOrder(markup: string | null | undefined): string[] {
  return Array.from((markup ?? "").matchAll(RTE_BLOCK_KEY_PATTERN), (m) => m[1]);
}

/**
 * Content keys in display order, read from a BlockList/BlockGrid container's
 * `layout`. See `layoutBlockPlacements` for the walk and the null/empty
 * distinction.
 */
export function layoutBlockOrder(container: unknown): string[] | null {
  return layoutBlockPlacements(container)?.map((p) => p.contentKey) ?? null;
}

/**
 * Blocks in display order, read from a BlockList/BlockGrid container's
 * `layout`, with each block's place in the BlockGrid tree. Entries are walked
 * depth-first: a block comes before the blocks in its `areas[].items[]`,
 * matching how the grid reads top to bottom. A block inside an area carries
 * `parentContentKey` (the block owning the area) and `areaKey`; a root block
 * carries neither.
 *
 * Returns null when the container has no layout object at all — there is then
 * no order to apply, and callers keep `contentData` order. This is distinct
 * from an empty array (a layout object present but placing nothing), so never
 * collapse the two with `?? []` / `|| []` before passing the result on —
 * that would turn "no layout, trust contentData" into "layout empty, orphan
 * everything."
 */
export function layoutBlockPlacements(container: unknown): BlockPlacement[] | null {
  const layout = (container as { layout?: unknown } | null)?.layout;
  if (!layout || typeof layout !== "object") return null;
  const placements: BlockPlacement[] = [];
  // Each editor-alias key holds the root list itself, so it starts at depth 0.
  for (const root of Object.values(layout as Record<string, unknown>)) {
    walkLayout(Array.isArray(root) ? root : [root], placements, 0, {});
  }
  return placements;
}

/**
 * `depth` counts BlockGrid nesting levels: one step per area's `items` (and per
 * bare nested array, so a layout built from plain arrays can't bypass the cap).
 * Descending into a block's `areas` and then that area's `items` is a single
 * level, so `MAX_BLOCK_WALK_DEPTH` grid levels are walked in full.
 */
function walkLayout(
  entries: unknown[],
  into: BlockPlacement[],
  depth: number,
  place: { parentContentKey?: string; areaKey?: string },
): void {
  if (depth > MAX_BLOCK_WALK_DEPTH) return;
  for (const entry of entries) {
    if (Array.isArray(entry)) {
      walkLayout(entry, into, depth + 1, place);
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const candidate = entry as { contentKey?: unknown; key?: unknown; areas?: unknown; items?: unknown };
    const contentKey = typeof candidate.contentKey === "string" && candidate.contentKey.length > 0
      ? candidate.contentKey
      : undefined;
    if (contentKey) into.push({ contentKey, ...place });

    if (Array.isArray(candidate.areas)) {
      for (const area of candidate.areas) {
        if (!area || typeof area !== "object") continue;
        const { key, items } = area as { key?: unknown; items?: unknown };
        if (!Array.isArray(items)) continue;
        walkLayout(items, into, depth + 1, {
          ...(contentKey ? { parentContentKey: contentKey } : pick(place, "parentContentKey")),
          ...(typeof key === "string" && key.length > 0 ? { areaKey: key } : {}),
        });
      }
    }
    // An area-shaped object (`{ key, items }`) met directly rather than via a
    // block's `areas` — keep walking so its blocks still get ordered.
    if (!contentKey && Array.isArray(candidate.items)) {
      walkLayout(candidate.items, into, depth + 1, {
        ...pick(place, "parentContentKey"),
        ...(typeof candidate.key === "string" && candidate.key.length > 0 ? { areaKey: candidate.key } : pick(place, "areaKey")),
      });
    }
  }
}

function pick<K extends "parentContentKey" | "areaKey">(place: Partial<Record<K, string>>, key: K): Partial<Record<K, string>> {
  return place[key] ? { [key]: place[key] } as Partial<Record<K, string>> : {};
}

/**
 * Put blocks in display order. Blocks the order places come first, in that
 * order, carrying their BlockGrid `parentContentKey`/`areaKey`; the rest
 * follow in `contentData` order:
 *
 * - a block nothing places (content with no layout entry / markup element) is
 *   marked `orphaned` rather than dropped, so a caller can still see — and
 *   clean up — the data;
 * - when `contentData` holds the same key more than once, the last entry is
 *   the block (Umbraco's value converter keys content by key, last write
 *   wins) and every earlier copy is marked `duplicate`.
 *
 * A key the order lists more than once, or one with no content, is skipped.
 * A null order (no layout at all) leaves `contentData` order untouched.
 */
export function inDisplayOrder(
  blocks: InspectedBlock[],
  order: ReadonlyArray<string | BlockPlacement> | null,
): InspectedBlock[] {
  if (order === null) return blocks;
  const byKey = new Map<string, InspectedBlock>();
  for (const block of blocks) {
    if (block.contentKey) byKey.set(block.contentKey, block);
  }
  const placed = new Set<InspectedBlock>();
  const ordered: InspectedBlock[] = [];
  for (const item of order) {
    const { contentKey, ...place } = typeof item === "string" ? { contentKey: item } : item;
    const block = byKey.get(contentKey);
    if (!block || placed.has(block)) continue;
    placed.add(block);
    ordered.push({ ...block, ...place });
  }
  const rest = blocks
    .filter((b) => !placed.has(b))
    .map((b): InspectedBlock =>
      b.contentKey && byKey.get(b.contentKey) !== b ? { ...b, duplicate: true } : { ...b, orphaned: true });
  return [...ordered, ...rest];
}

/** Cap on how many `availableBlocks` entries get enriched/returned — a page
 * with a huge block tree shouldn't dump hundreds of entries into an error. */
const MAX_ENRICHED_BLOCKS = 50;

/** Cap on how many levels of block-in-block nesting `collectBlockEntryTypes`
 * will descend into — comfortably covers any real-world block tree, and bounds
 * the walk's cost against a pathologically deep (but still JSON-finite, so
 * never cyclic) nested structure before it reaches `availableBlocks`'s own
 * output cap. Same guard-a-tree-walk convention as `report-site-tree-summary`'s
 * `maxDepth`. */
const MAX_BLOCK_WALK_DEPTH = 20;

interface BlockDataContainer {
  contentData?: unknown[];
  settingsData?: unknown[];
}

/**
 * Enrich a "Blocks not found" error from `update-block-property` /
 * `update-element-block-property` with each available block's
 * `contentTypeKey`, cross-referenced from the already-fetched entity's raw
 * property values. The chained tool's `availableBlocks` extension only lists
 * `{key, type, path}` — no element-type information — so the model can't tell
 * which key is which kind of block without an extra lookup. Both `edit-block`
 * and `bulk-set-block-property` already have the document fetched by the time
 * they see this error, so this is a free enrichment rather than a new chained
 * call.
 *
 * Walks both `contentData` and `settingsData` (a block's settings live in a
 * separate entry with its own key) and recurses into any block-in-block
 * property, so a settings key or a nested block's key resolves too — not just
 * top-level content blocks.
 *
 * `move-document-block` / `move-element-block` report the valid keys as a bare
 * string list instead — `availableContentKeys` (unknown block) or
 * `blocksInSameContainer` (unknown relative block, or one in another BlockGrid
 * area). When `availableBlocks` is absent, that list is turned into
 * `availableBlocks` (`{ key, contentTypeKey }`) the same way; the original
 * field is kept as-is.
 *
 * Returns the error result unchanged when it isn't one of these shapes — e.g.
 * "Property not found", which is left as-is per the issue's scope.
 */
export function enrichBlockNotFoundError(
  errorResult: ReturnType<typeof createToolResultError>,
  values: ReadonlyArray<WalkableValue>,
  options: { propertyAlias?: string; note?: string } = {},
): ReturnType<typeof createToolResultError> {
  const problem = extractInnerProblemDetails(errorResult as Record<string, unknown>);
  const availableBlocks = Array.isArray(problem.availableBlocks)
    ? problem.availableBlocks
    : bareKeyList(problem.availableContentKeys ?? problem.blocksInSameContainer)?.map((key) => ({ key }));
  if (!availableBlocks) return errorResult;

  const { propertyAlias, note } = options;
  const filtered = propertyAlias ? values.filter((v) => v.alias === propertyAlias) : values;
  const typeByKey = new Map<string, string>();
  for (const v of filtered) {
    const container = isRteWithBlocks(v.value) ? (v.value as { blocks: unknown }).blocks : v.value;
    if (isBlockListOrGridValue(container)) {
      collectBlockEntryTypes(container as BlockDataContainer, typeByKey, 0);
    }
  }

  const truncated = availableBlocks.length > MAX_ENRICHED_BLOCKS;
  const limitedBlocks = truncated ? availableBlocks.slice(0, MAX_ENRICHED_BLOCKS) : availableBlocks;
  const enrichedBlocks = limitedBlocks.map((b) =>
    b && typeof b === "object" && typeof (b as { key?: unknown }).key === "string"
      ? { ...b, contentTypeKey: typeByKey.get((b as { key: string }).key) ?? null }
      : b,
  );

  return createToolResultError({
    ...problem,
    ...(problem.title === CROSS_CONTAINER_ERROR_TITLE ? { detail: CROSS_CONTAINER_ERROR_DETAIL } : {}),
    availableBlocks: enrichedBlocks,
    ...(truncated
      ? { availableBlocksNote: `Showing ${MAX_ENRICHED_BLOCKS} of ${availableBlocks.length} available blocks — use inspect-blocks for the full list.` }
      : {}),
    ...(note ? { note } : {}),
  });
}

/**
 * mcp-dev 19.0.1 reworded this error's detail to tell the caller to retry with
 * `target.parentContentKey`/`target.areaKey` (it added cross-container moves at
 * its own level, umbraco/Umbraco-CMS-MCP-Dev#795). Neither move-block nor
 * move-element-block exposes those as inputs, so that advice is a dead end for
 * whatever calls them — override it with wording that matches what these two
 * tools actually support (#475).
 */
const CROSS_CONTAINER_ERROR_TITLE = "Target in a different container";
const CROSS_CONTAINER_ERROR_DETAIL =
  "The target block is in a different container (the property root, or a different Block Grid area). This tool only moves a block within its own container — use inspect-blocks to find a target in the same one.";

function bareKeyList(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((k) => typeof k === "string") ? value : undefined;
}

/**
 * Recursively collect every block entry's key → contentTypeKey across a
 * BlockList/BlockGrid container's content AND settings data, descending into
 * any block-in-block property so a nested block's type is found too. A
 * block's settings live in a separate `settingsData` array under their own
 * key, and a block can itself carry a block-bearing property, so a walk of
 * top-level `contentData` alone misses both.
 *
 * `depth` bounds the recursion at `MAX_BLOCK_WALK_DEPTH` — the parsed JSON
 * this walks can't be cyclic, but it can in principle nest block-in-block
 * arbitrarily deep, and this runs synchronously on every "Blocks not found"
 * error, so an unbounded walk would be a real cost on a pathological document.
 */
function collectBlockEntryTypes(container: BlockDataContainer, into: Map<string, string>, depth: number): void {
  if (depth > MAX_BLOCK_WALK_DEPTH) return;
  for (const list of [container.contentData, container.settingsData]) {
    if (!Array.isArray(list)) continue;
    for (const block of list) {
      if (!block || typeof block !== "object") continue;
      const key = (block as { key?: unknown }).key;
      const contentTypeKey = (block as { contentTypeKey?: unknown }).contentTypeKey;
      if (typeof key === "string" && typeof contentTypeKey === "string") into.set(key, contentTypeKey);

      const nestedValues = (block as { values?: unknown }).values;
      if (!Array.isArray(nestedValues)) continue;
      for (const nested of nestedValues as Array<{ value?: unknown }>) {
        const nestedRaw = nested?.value;
        const nestedContainer = isRteWithBlocks(nestedRaw) ? (nestedRaw as { blocks: unknown }).blocks : nestedRaw;
        if (isBlockListOrGridValue(nestedContainer)) {
          collectBlockEntryTypes(nestedContainer as BlockDataContainer, into, depth + 1);
        }
      }
    }
  }
}

/**
 * Attach each block's paired settings key, where the layout wires one up, and
 * the values of that settings entry. Settings live in a separate `settingsData`
 * entry under their own key, so without them an agent can write a block's
 * settings (edit-block, blockType 'settings') but never read them back (#457).
 */
function withSettings(blocks: InspectedBlock[], container: unknown): InspectedBlock[] {
  const settingsData = (container as { settingsData?: unknown } | null)?.settingsData;
  const settingsByKey = new Map(
    extractBlocks(Array.isArray(settingsData) ? settingsData : [])
      .filter((entry) => entry.contentKey)
      .map((entry) => [entry.contentKey, entry.properties]),
  );
  return blocks.map((block) => {
    // A duplicate copy shares the real block's key, so the layout's settings
    // pairing belongs to the displayed entry, not to it.
    if (block.duplicate) return block;
    const settingsKey = findSettingsKey(container, block.contentKey);
    if (!settingsKey) return block;
    const settings = settingsByKey.get(settingsKey);
    return settings ? { ...block, settingsKey, settings } : { ...block, settingsKey };
  });
}

/**
 * Schema for a property alias inside a block-update `values[]` entry
 * (`edit-block`, `edit-element-block`, `bulk-set-block-property`).
 *
 * Restricted to identifier characters — real Umbraco property aliases are
 * camelCase identifiers and never contain a quote. `classifyBlockUpdateResults`
 * tells a saved alias from a failed one by searching the chained tool's
 * free-text error/warning messages for the alias wrapped in single quotes
 * (`'alias'`); an alias allowed to contain its own quote could be crafted so
 * its quoted form embeds a *different*, legitimately-saved alias's quoted
 * form as a substring (e.g. alias `a', 'foo` makes upstream emit `Property
 * 'a', 'foo' does not exist...`, which contains the literal substring
 * `'foo'`), misclassifying that other alias as failed. Rejecting the
 * characters that make the escape possible closes it at the source rather
 * than trying to out-parse arbitrary free text.
 */
export const blockPropertyAliasSchema = z.string().regex(
  /^[A-Za-z_][A-Za-z0-9_]*$/,
  "Property alias must be a valid identifier (letters, digits, underscore; not starting with a digit)",
);

/** A single per-block/per-update result entry, as returned by the chained
 * `update-block-property` / `update-element-block-property` tools. */
export interface BlockUpdateResultEntry {
  success: boolean;
  message: string;
  updatedCount?: number;
  addedCount?: number;
  warnings?: string[];
  errors?: string[];
}

export type BlockUpdateOutcome = "clean" | "partial" | "failed";

export interface BlockUpdateClassification {
  /** "clean": every requested property was written. "partial": some were,
   * some weren't. "failed": nothing was written at all. */
  outcome: BlockUpdateOutcome;
  /** Sum of `updatedCount`/`addedCount` across every result — the only
   * reliable signal of what was actually written to the document. */
  processedCount: number;
  /** How many of the result entries individually wrote at least one property. */
  updatedEntryCount: number;
  /** Combined errors + warnings + per-entry messages, for reporting. */
  detail: string;
  /** Warnings across every result, for passing through to the caller even on
   * an otherwise-clean outcome. */
  warnings: string[];
  /** Requested aliases that were NOT named in any error/warning — i.e. they
   * were written and must not be retried. Empty when `requestedAliases` isn't
   * passed, or when `unresolvedBlockCount` is non-zero (see below). */
  savedFields: string[];
  /** Requested aliases named in at least one error or warning message. Empty
   * when `requestedAliases` isn't passed. */
  failedFields: string[];
  /** Count of block-level entries that can't be matched against a requested
   * alias at all: a result entry that failed before ever reaching the
   * per-property loop (e.g. "Block with contentKey 'x' not found in
   * contentData" — no `updatedCount`/`addedCount`/`errors`/`warnings`), PLUS
   * any block the caller expected a result for that the chained tool didn't
   * even return an entry for (see `expectedEntryCount`). A caller matching
   * multiple blocks (bulk-set-block-property) can have some blocks resolve
   * cleanly and others go missing entirely (e.g. a stale key from a
   * concurrent edit) in the same call; when that happens, `savedFields`
   * can't promise every requested alias was written to every matched block,
   * so it's left empty rather than overclaiming "nothing here needs
   * retrying". */
  unresolvedBlockCount: number;
}

/**
 * Classify a chained `update-block-property` / `update-element-block-property`
 * call's `results[]` against how many properties were actually requested.
 *
 * Upstream marks a result `success: true` whenever
 * `totalProcessed > 0 || errors.length === 0` — so `success`/`errors` alone
 * can't be trusted to tell a clean write from a partial or even a fully failed
 * one: a result with one saved alias and one invalid one still reads
 * `success: true` with `errors` populated, and a result where nothing was
 * processed and no error was recorded either (e.g. the alias only produced a
 * `warnings` entry because the block's element type couldn't be resolved)
 * still reads `success: true, errors: []`. Comparing the actual processed
 * count against how many properties were requested is the only check that
 * catches all of these — including the case where the chained tool returns
 * fewer result entries than blocks were requested, which silently lowers
 * `processedCount` below `requestedCount` the same way a per-property failure
 * would.
 *
 * Pass `requestedAliases` (the property aliases the caller asked to write) to
 * also split them into `savedFields`/`failedFields`. Upstream's error/warning
 * messages always wrap the alias in quotes verbatim (`Property 'alias' does
 * not exist on Element Type`, via its own `getPropertyKey`, which — for a
 * block property update — is just the alias; these tools never pass a
 * per-property culture/segment), so matching the quoted alias against the
 * combined error+warning text reliably tells saved aliases from failed ones
 * without a second chained call — *except* for a block-level entry that never
 * reached the per-property loop at all, or an expected block the chained
 * tool returned no entry for whatsoever (see `unresolvedBlockCount`'s doc
 * comment): neither carries an alias-naming error or a count. `savedFields`
 * is left empty whenever one of those is present, rather than reporting
 * every requested alias as saved when one or more matched blocks were never
 * actually written to. Pass `expectedEntryCount` — how many block-level
 * result entries the caller expects back (1 for a single-block update; the
 * number of matched blocks for a bulk update applying the same properties to
 * several) — to detect the "chained tool returned fewer entries than
 * expected" case; it defaults to 1, the single-block case.
 */
export function classifyBlockUpdateResults(
  results: ReadonlyArray<BlockUpdateResultEntry> | undefined,
  requestedCount: number,
  requestedAliases: ReadonlyArray<string> = [],
  expectedEntryCount: number = 1,
): BlockUpdateClassification {
  const list = results ?? [];
  const processedCount = list.reduce((sum, r) => sum + (r.updatedCount ?? 0) + (r.addedCount ?? 0), 0);
  const updatedEntryCount = list.filter((r) => (r.updatedCount ?? 0) + (r.addedCount ?? 0) > 0).length;
  const errors = list.flatMap((r) => r.errors ?? []);
  const warnings = list.flatMap((r) => r.warnings ?? []);
  const failureText = [...errors, ...warnings].join("; ");
  const unresolvedEntries = list.filter(
    (r) => (r.updatedCount ?? 0) + (r.addedCount ?? 0) === 0 && !(r.errors?.length) && !(r.warnings?.length),
  );
  const missingEntryCount = Math.max(0, expectedEntryCount - list.length);
  const unresolvedBlockCount = unresolvedEntries.length + missingEntryCount;
  const detail = [...errors, ...warnings, ...unresolvedEntries.map((r) => r.message).filter(Boolean)].join("; ")
    || list.map((r) => r.message).filter(Boolean).join("; ")
    || "no detail returned";
  const outcome: BlockUpdateOutcome =
    processedCount === 0 ? "failed" : processedCount < requestedCount ? "partial" : "clean";
  const failedFields = requestedAliases.filter((alias) => failureText.includes(`'${alias}'`));
  const savedFields = unresolvedBlockCount > 0
    ? []
    : requestedAliases.filter((alias) => !failedFields.includes(alias));
  return { outcome, processedCount, updatedEntryCount, detail, warnings, savedFields, failedFields, unresolvedBlockCount };
}
