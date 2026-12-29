import { recentFailures } from "@/lib/recent-failures";
import { fetchUserRatings } from "@/lib/social/ratings-api";

const TTL = 5 * 60_000;

const cache = new Map<string, { at: number; value: boolean }>();
const inflight = new Map<string, Promise<boolean>>();
const failures = recentFailures();

/**
 * Whether someone's ratings can be quoted: their list has to be readable and hold at least one
 * rating, so people who hide their ratings never show up as a person to quote. A refused request
 * is remembered. A request the server could not answer is not a refusal, so a flaky connection
 * or a busy server cannot pin a "hidden" verdict on someone for five minutes.
 */
export function ratingsVisible(handle: string): Promise<boolean> {
  const key = handle.trim().toLowerCase();
  if (!key) return Promise.resolve(false);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.value);
  if (failures.has(key)) return Promise.resolve(true);
  const running = inflight.get(key);
  if (running) return running;
  const p = fetchUserRatings(handle)
    .then((page) => {
      const visible = page.items.length > 0;
      failures.answered(key);
      cache.set(key, { at: Date.now(), value: visible });
      return visible;
    })
    .catch((err: unknown) => {
      const status = (err as { status?: number }).status;
      if (typeof status !== "number" || status === 429 || status >= 500) {
        failures.add(key);
        return true;
      }
      cache.set(key, { at: Date.now(), value: false });
      return false;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, p);
  return p;
}
