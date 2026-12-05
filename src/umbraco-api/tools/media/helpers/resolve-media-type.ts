/**
 * Media Type Alias Resolution
 *
 * The Management API's media-item responses (`get-media-by-id`,
 * `get-media-children`, `get-media-root`, ...) carry a `mediaType` reference
 * shaped `{ id, icon, collection? }` — no `alias` or `name`. A tool that reads
 * `media.mediaType.alias` directly always gets `undefined`, so callers that
 * need the real alias (to show it, or to detect the built-in Folder type)
 * must resolve it separately via `get-media-type-by-id`.
 *
 * Extracted so `get-media.ts` and `list-media-children.ts` share one lookup
 * and stay in lockstep — see Umbraco-CMS-MCP-Editor#363.
 */

import { chainCms } from "../../../cms-chain.js";

/** Alias of Umbraco's built-in media folder type. */
export const FOLDER_MEDIA_TYPE_ALIAS = "Folder";

/** True when the given media type alias is Umbraco's built-in Folder type. */
export function isFolderAlias(alias: string): boolean {
  return alias === FOLDER_MEDIA_TYPE_ALIAS;
}

/** The shape of the `mediaType` reference as returned on a media item. */
export interface MediaTypeRef {
  id?: string;
  icon?: string;
  collection?: { id: string } | null;
}

/**
 * Resolve a batch of media type ids to their alias via `get-media-type-by-id`,
 * deduplicating repeated ids (e.g. many items of the same type in a
 * children/root listing) so each distinct type is only fetched once.
 *
 * A failed lookup resolves to an empty string rather than failing the whole
 * batch — callers list media items best-effort, same as before the alias was
 * resolvable at all.
 */
export async function resolveMediaTypeAliases(ids: (string | undefined)[]): Promise<Map<string, string>> {
  const uniqueIds = Array.from(
    new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0)),
  );
  const aliasesById = new Map<string, string>();

  await Promise.all(
    uniqueIds.map(async (id) => {
      const result = await chainCms("get-media-type-by-id", { id });
      if (!result.ok) {
        console.warn(
          `resolveMediaTypeAliases: get-media-type-by-id failed for id=${id}, falling back to empty alias:`,
          result.errorResult,
        );
        aliasesById.set(id, "");
        return;
      }
      if (!result.data.alias) {
        console.warn(
          `resolveMediaTypeAliases: get-media-type-by-id returned no alias for id=${id}, falling back to empty alias`,
        );
      }
      aliasesById.set(id, result.data.alias ?? "");
    }),
  );

  return aliasesById;
}

/** Resolve a single media type reference (or plain id) to its alias — empty string on failure or when there's nothing to resolve. */
export async function resolveMediaTypeAlias(mediaType: MediaTypeRef | string | undefined): Promise<string> {
  if (typeof mediaType === "string") return mediaType;
  const id = mediaType?.id;
  if (!id) return "";
  const aliases = await resolveMediaTypeAliases([id]);
  return aliases.get(id) ?? "";
}
