/**
 * Poll `fn` until it returns a non-undefined value, or give up after `timeoutMs`
 * and return the last result (undefined).
 *
 * Search results can lag behind content changes: on a fresh database Umbraco
 * fills its search index in a deferred rebuild some time after start-up, so a
 * test that runs early (e.g. first in a CI shard) can search an index that does
 * not yet hold its fixture. Search tests use this to wait for their own fixture
 * to be indexed rather than asserting on the very first response.
 */
export async function waitFor<T>(
  fn: () => Promise<T | undefined>,
  { timeoutMs = 15000, intervalMs = 500 }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== undefined || Date.now() >= deadline) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
