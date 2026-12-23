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

/**
 * Warns (once per distinct bad value, mirroring mcp-dev's own `configureBase64MaxKb`
 * dedup) when a *supplied* `UMBRACO_BASE64_MAX_KB` fails to parse — unset/blank is not
 * a warning, it's the documented way to accept the default. Without this, an operator's
 * typo (e.g. "5mb" instead of "5120") silently keeps the description quoting 10 KiB with
 * no trace anywhere in this repo's own logs.
 */
let lastWarnedBase64MaxKib: string | undefined;
function resolveBase64MaxKib(raw: string | number | undefined): number {
  if (raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
    return DEFAULT_BASE64_MAX_KIB;
  }
  const kib = parseBase64MaxKib(raw);
  if (kib === undefined) {
    const shown = typeof raw === "string" ? JSON.stringify(raw) : String(raw);
    if (shown !== lastWarnedBase64MaxKib) {
      lastWarnedBase64MaxKib = shown;
      console.warn(
        `Ignoring UMBRACO_BASE64_MAX_KB=${shown}: expected a whole number of KiB above zero. Using the default of ${DEFAULT_BASE64_MAX_KIB} KiB.`,
      );
    }
    return DEFAULT_BASE64_MAX_KIB;
  }
  return kib;
}

let base64MaxKib = resolveBase64MaxKib(
  typeof process !== "undefined" ? process.env?.UMBRACO_BASE64_MAX_KB : undefined,
);

/** Called from worker.ts's init(), before createPerRequestServer builds that session's tools. */
export function configureUploadMediaBase64MaxKib(raw: string | number | undefined): void {
  base64MaxKib = resolveBase64MaxKib(raw);
}

export function getUploadMediaBase64MaxKib(): number {
  return base64MaxKib;
}
