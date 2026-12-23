/**
 * Mirrors @umbraco-cms/mcp-dev's `UMBRACO_BASE64_MAX_KB` semantics
 * (`parseBase64MaxKb` in its runtime-context module) so `upload-media`'s
 * description quotes the same limit mcp-dev actually enforces on the chained
 * `create-media` call.
 *
 * Stdio reads `UMBRACO_BASE64_MAX_KB` straight from `process.env` at module
 * load — env passthrough to the chained mcp-dev subprocess already makes the
 * two agree (see config/mcp-servers.ts), so this just has to read the same
 * var. The hosted Worker has no `process.env` populated from its own env
 * bindings, so worker.ts calls `configureUploadMediaBase64MaxKib(env.UMBRACO_BASE64_MAX_KB)`
 * per session, before `createPerRequestServer` builds that session's tool
 * list (collection `tools()` factories run fresh per session — see
 * media-management/index.ts and helpers/runtime.ts).
 */

const DEFAULT_BASE64_MAX_KIB = 10;

/**
 * Whole number of KiB above zero, same as mcp-dev's `parseBase64MaxKb` —
 * anything else (blank, fractional, negative, non-numeric) is invalid.
 */
export function parseBase64MaxKib(raw: string | number | undefined): number | undefined {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : undefined;
  }
  if (typeof raw !== "string" || raw.trim() === "") return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const kib = Number(trimmed);
  return Number.isSafeInteger(kib) && kib > 0 ? kib : undefined;
}

let base64MaxKib =
  parseBase64MaxKib(typeof process !== "undefined" ? process.env?.UMBRACO_BASE64_MAX_KB : undefined) ??
  DEFAULT_BASE64_MAX_KIB;

/** Called from worker.ts's init(), before createPerRequestServer builds that session's tools. */
export function configureUploadMediaBase64MaxKib(raw: string | number | undefined): void {
  base64MaxKib = parseBase64MaxKib(raw) ?? DEFAULT_BASE64_MAX_KIB;
}

export function getUploadMediaBase64MaxKib(): number {
  return base64MaxKib;
}
