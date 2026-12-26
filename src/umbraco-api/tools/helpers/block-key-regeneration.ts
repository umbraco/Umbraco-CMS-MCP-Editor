/**
 * Give every block nested inside a new block's property values a fresh key.
 *
 * A new block's values can hold block values of their own (a BlockGrid inside a
 * BlockGrid block, a Rich Text property with blocks). When an agent copies a
 * block by passing a nested value exactly as `inspect-blocks` returned it, those
 * nested keys are the ORIGINAL block's keys. Sent as-is, the copy and the
 * original then share them, and a later `edit-block` on that key edits the
 * original instead of the copy, with no error (#457).
 *
 * The backoffice regenerates every nested key when it pastes a block; this does
 * the same. Within each block container it maps every `contentData` and
 * `settingsData` key to a new one and rewrites everything that points at them:
 * the layout (`contentKey`, `settingsKey`, BlockGrid `areas[].items[]`), the
 * `expose` list, and a Rich Text value's `data-content-key` markup attributes.
 * It then recurses into each entry's own values, so blocks at any depth get new
 * keys.
 *
 * Left alone, because they aren't block identities:
 * - BlockGrid area keys (`areas[].key`) — they name an area the data type configures.
 * - A Library block's `contentKey` — it's the Element's id, which a reference must keep.
 *   (Its layout entry's own `key` is a placement identity, so that one is renewed.)
 */

const MAX_DEPTH = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isBlockContainer(value: unknown): value is Record<string, unknown> & { contentData: unknown[] } {
  return isRecord(value) && Array.isArray(value.contentData);
}

function isRteValue(value: unknown): value is Record<string, unknown> & { markup: string; blocks: Record<string, unknown> & { contentData: unknown[] } } {
  return isRecord(value) && typeof value.markup === "string" && isBlockContainer(value.blocks);
}

/**
 * Return a copy of `value` in which every nested block has a fresh key.
 * A value that holds no blocks is returned unchanged.
 */
export function withFreshNestedBlockKeys(value: unknown): unknown {
  return renew(value, 0);
}

function renew(value: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) return value;
  if (isRteValue(value)) {
    const keyMap = new Map<string, string>();
    const blocks = renewContainer(value.blocks, keyMap, depth);
    return { ...value, markup: rewriteMarkupKeys(value.markup, keyMap), blocks };
  }
  if (isBlockContainer(value)) {
    return renewContainer(value, new Map(), depth);
  }
  return value;
}

function renewContainer(
  container: Record<string, unknown> & { contentData: unknown[] },
  keyMap: Map<string, string>,
  depth: number,
): Record<string, unknown> {
  const dataLists = ["contentData", "settingsData"] as const;
  for (const list of dataLists) {
    const entries = container[list];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (isRecord(entry) && typeof entry.key === "string" && !keyMap.has(entry.key)) {
        keyMap.set(entry.key, crypto.randomUUID());
      }
    }
  }

  const mapKey = (key: unknown): unknown => (typeof key === "string" ? keyMap.get(key) ?? key : key);

  const result: Record<string, unknown> = { ...container };
  for (const list of dataLists) {
    const entries = container[list];
    if (!Array.isArray(entries)) continue;
    result[list] = entries.map((entry) => {
      if (!isRecord(entry)) return entry;
      const values = Array.isArray(entry.values)
        ? entry.values.map((v) => (isRecord(v) ? { ...v, value: renew(v.value, depth + 1) } : v))
        : entry.values;
      return { ...entry, key: mapKey(entry.key), ...(values !== undefined ? { values } : {}) };
    });
  }

  if (Array.isArray(container.expose)) {
    result.expose = container.expose.map((e) => (isRecord(e) ? { ...e, contentKey: mapKey(e.contentKey) } : e));
  }

  if (isRecord(container.layout)) {
    const layout: Record<string, unknown> = {};
    for (const [editorAlias, entries] of Object.entries(container.layout)) {
      layout[editorAlias] = Array.isArray(entries) ? entries.map((e) => renewLayoutEntry(e, mapKey)) : entries;
    }
    result.layout = layout;
  }

  return result;
}

function renewLayoutEntry(entry: unknown, mapKey: (key: unknown) => unknown): unknown {
  if (!isRecord(entry)) return entry;
  const renewed: Record<string, unknown> = { ...entry, contentKey: mapKey(entry.contentKey) };
  if ("settingsKey" in entry) renewed.settingsKey = mapKey(entry.settingsKey);
  if (typeof entry.key === "string") renewed.key = crypto.randomUUID();
  if (Array.isArray(entry.areas)) {
    renewed.areas = entry.areas.map((area) =>
      isRecord(area) && Array.isArray(area.items)
        ? { ...area, items: area.items.map((item) => renewLayoutEntry(item, mapKey)) }
        : area,
    );
  }
  return renewed;
}

function rewriteMarkupKeys(markup: string, keyMap: ReadonlyMap<string, string>): string {
  return markup.replace(/(data-content-key\s*=\s*["'])([^"']+)(["'])/gi, (match, open: string, key: string, close: string) => {
    const next = keyMap.get(key);
    return next ? `${open}${next}${close}` : match;
  });
}
