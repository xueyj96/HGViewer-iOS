import type { OfflineState } from "./api";

type OfflineSnapshot = { state?: OfflineState; readError: string };
type Scheduler = {
  set: (callback: () => void, delay: number) => number;
  clear: (timer: number) => void;
};

/** One read owner for every cache screen. It observes downloads; it never owns their lifetime. */
export function createOfflineStatusStore(read: () => Promise<OfflineState>, scheduler: Scheduler = {
  set: (callback, delay) => window.setTimeout(callback, delay),
  clear: (timer) => window.clearTimeout(timer),
}) {
  let snapshot: OfflineSnapshot = { readError: "" };
  const listeners = new Set<() => void>();
  let revision = 0;
  let inFlight: { revision: number; promise: Promise<void> } | undefined;
  let readers = 0;
  let timer: number | undefined;
  let polling = false;

  const publish = (next: OfflineSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  function readLatest(automatic = false): Promise<void> {
    if (automatic && (!readers || document.hidden)) return Promise.resolve();
    if (inFlight) {
      // A mutation invalidates a read already sent to native. Wait for it, then read anew.
      return inFlight.revision === revision ? inFlight.promise
        : inFlight.promise.catch(() => {}).then(() => readLatest(automatic));
    }
    const requestRevision = revision;
    const promise = Promise.resolve().then(read).then((state) => {
      if (requestRevision === revision) publish({ state, readError: "" });
    }, (error: unknown) => {
      if (requestRevision === revision) {
        publish({ ...snapshot, readError: error instanceof Error && error.message || "无法读取本地缓存" });
      }
      throw error;
    }).finally(() => {
      if (inFlight?.promise === promise) inFlight = undefined;
    });
    inFlight = { revision: requestRevision, promise };
    return promise;
  }

  function cancelTimer() {
    if (timer !== undefined) scheduler.clear(timer);
    timer = undefined;
  }

  function schedule() {
    cancelTimer();
    if (!readers || document.hidden) return;
    const active = snapshot.state?.jobs.some(job => job.running || job.queued);
    const delay = snapshot.readError ? 1800 : active ? 700 : 6000;
    timer = scheduler.set(poll, delay);
  }

  function poll() {
    cancelTimer();
    if (!readers || document.hidden || polling) return;
    polling = true;
    void readLatest(true).catch(() => {}).finally(() => {
      polling = false;
      schedule();
    });
  }

  function visibilityChanged() {
    cancelTimer();
    if (document.hidden) {
      ++revision;
    } else {
      // Join a pending native read only after invalidating its pre-background result.
      void readLatest(true).catch(() => {}).finally(schedule);
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** Call after a native mutation, or for an explicit retry; never reuse a pre-mutation read. */
    refresh() {
      ++revision;
      return readLatest().finally(schedule);
    },
    retain() {
      if (++readers === 1) {
        document.addEventListener("visibilitychange", visibilityChanged);
        poll();
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--readers === 0) {
          document.removeEventListener("visibilitychange", visibilityChanged);
          cancelTimer();
        }
      };
    },
  };
}
