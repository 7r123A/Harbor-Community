import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { readGameCollectionCover, replaceCollectionPreview } from "@/lib/games/collection-cover";
import { isCoverPreview, libraryPreferenceKey } from "@/lib/games/library-preferences";
import { personalCollectionsKey } from "@/lib/games/personal-collections";
import { readJson } from "@/lib/profile-sync/keys";
import { requestSyncPull } from "@/lib/profile-sync/scheduler";
import { array, id, object, type Group, type Row } from "./storage-groups";

const previews = new Map<string, string | null>();
const loading = new Set<string>();
// Draw only validated, locally selected artwork. No source filename, image
// metadata, or original file bytes are needed by the other device.
async function thumbnail(src: string) {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  await image.decode();
  const size = image.naturalWidth * image.naturalHeight;
  if (!size || size > 40_000_000) return null;
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 480 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const data = canvas.toDataURL("image/webp", 0.8);
  return isCoverPreview(data) ? data : null;
}

function ready(key: string, source: () => Promise<string>) {
  if (previews.has(key) || !isTauri()) return true;
  if (!loading.has(key)) {
    loading.add(key);
    void source()
      .then(thumbnail)
      .catch(() => null)
      .then((value) => {
        previews.set(key, value);
        loading.delete(key);
        if (!loading.size) requestSyncPull();
      });
  }
  return false;
}

export function localPreview(path: unknown) {
  if (typeof path !== "string") return;
  return isCoverPreview(path) ? path : (previews.get(path) ?? undefined);
}

export function prepareCovers(profile: string, valid: (k: string) => boolean): Group | null {
  const entries = object(readJson<Row>(libraryPreferenceKey(profile), {}).entries);
  let complete = true;
  for (const [key, r] of Object.entries(entries)) {
    const path = object(r).cover;
    if (!valid(key) || !path || typeof path !== "string" || isCoverPreview(path)) continue;
    if (
      !ready(path, async () => {
        const canonical = await invoke<string>("games_validate_custom_artwork", { path });
        return convertFileSrc(canonical);
      })
    )
      complete = false;
  }
  const index = readJson<Row>("harbor.games.collection-covers.v1", {});
  const covers: Row = {};
  for (const collection of array(readJson<Row>(personalCollectionsKey(profile), {}).collections)) {
    const key = object(collection).id;
    if (!id(key)) continue;
    const r = object(index[key]);
    if (isCoverPreview(r.preview)) covers[key] = r.preview;
    else if (r.file === "game-store/covers/" + key.slice(0, 60) + ".webp") {
      const cacheKey = "collection:" + key + ":" + String(r.at);
      if (!ready(cacheKey, () => readGameCollectionCover(key))) complete = false;
      const preview = previews.get(cacheKey);
      if (preview) covers[key] = preview;
    }
  }
  if (!complete) return null;
  return {
    read: () => covers,
    write: (rows) => {
      const owned = new Set(
        array(readJson<Row>(personalCollectionsKey(profile), {}).collections).map(
          (v) => object(v).id,
        ),
      );
      for (const key of new Set([...Object.keys(rows), ...Object.keys(covers)])) {
        if (!id(key) || !owned.has(key) || rows[key] === covers[key]) continue;
        const value = rows[key];
        if (value !== undefined && !isCoverPreview(value)) return false;
        replaceCollectionPreview(key, value);
      }
      return true;
    },
  };
}
