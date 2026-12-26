import { mediaServerAdapter } from "./sync";
import type { MediaServerConnection } from "./types";

export type MediaServerHealth = "checking" | "active" | "inactive";

let snapshot: Record<string, MediaServerHealth> = {};
const listeners = new Set<() => void>();
const pending = new Map<
  string,
  { key: string; generation: number; promise: Promise<MediaServerHealth> }
>();
const generations = new Map<string, number>();
const probeKeys = new Map<string, string>();

function update(id: string, status: MediaServerHealth) {
  if (snapshot[id] === status) return;
  snapshot = { ...snapshot, [id]: status };
  listeners.forEach((listener) => listener());
}

export function getMediaServerHealthSnapshot() {
  return snapshot;
}
export function subscribeMediaServerHealth(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function probeKey(connection: MediaServerConnection): string {
  return [
    connection.id,
    connection.provider,
    connection.origin,
    connection.userId,
    connection.enabled ? "1" : "0",
  ].join("|");
}

export function markMediaServerInactive(connectionId: string) {
  // An already running probe belongs to the state being invalidated.
  generations.set(connectionId, (generations.get(connectionId) ?? 0) + 1);
  pending.delete(connectionId);
  update(connectionId, "inactive");
}

export function probeMediaServerHealth(
  connection: MediaServerConnection,
): Promise<MediaServerHealth> {
  const key = probeKey(connection);
  if (!connection.enabled) {
    generations.set(connection.id, (generations.get(connection.id) ?? 0) + 1);
    pending.delete(connection.id);
    probeKeys.set(connection.id, key);
    update(connection.id, "inactive");
    return Promise.resolve("inactive");
  }
  const existing = pending.get(connection.id);
  if (existing?.key === key) {
    if (snapshot[connection.id] !== "active") update(connection.id, "checking");
    return existing.promise;
  }
  // A previous "inactive" (or a result for an older server configuration) is
  // never trusted forever: show "checking" while the fresh probe runs. An
  // already active unchanged server stays active during background refreshes.
  if (snapshot[connection.id] !== "active" || probeKeys.get(connection.id) !== key) {
    update(connection.id, "checking");
  }
  probeKeys.set(connection.id, key);
  const generation = (generations.get(connection.id) ?? 0) + 1;
  generations.set(connection.id, generation);
  const request = mediaServerAdapter(connection)
    .libraries(connection)
    .then(
      () => "active" as const,
      () => "inactive" as const,
    )
    .then((status) => {
      const current = generations.get(connection.id) === generation;
      if (current) update(connection.id, status);
      // A superseded probe must never authorize playback against the connection
      // that replaced it.
      return current ? status : snapshot[connection.id] === "active" ? "active" : "inactive";
    })
    .finally(() => {
      if (pending.get(connection.id)?.generation === generation) pending.delete(connection.id);
    });
  pending.set(connection.id, { key, generation, promise: request });
  return request;
}
