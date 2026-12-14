// Per player and account/line. Reusing a result never extends its original lifetime.
export function playbackRequests<K, V>(limit: number, lifetimeMs: number) {
  const entries = new Map<K, { promise: Promise<V>; expires: number; preloaded: boolean }>();
  function request(key: K, load: () => Promise<V>, preload = false) {
    const current = entries.get(key);
    if (current && current.expires > Date.now()) {
      entries.delete(key);
      entries.set(key, current);
      return { promise: current.promise, source: current.preloaded ? "preloaded" as const : "retained" as const };
    }
    entries.delete(key);
    const promise = load();
    const entry = { promise, expires: Date.now() + lifetimeMs, preloaded: preload };
    entries.set(key, entry);
    if (entries.size > limit) entries.delete(entries.keys().next().value!);
    void promise.catch(() => {
      if (entries.get(key) === entry) entries.delete(key);
    });
    return { promise, source: "fresh" as const };
  }
  return { request, invalidate: (key: K) => entries.delete(key) };
}
