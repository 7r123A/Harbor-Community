import { useEffect, useSyncExternalStore } from "react";
import { hiddenPluginCatalogueCount, pluginCatalogueSources } from "./runnable";
import { loadInstalledStreamPlugins, subscribeStreamPluginStore } from "./store";

/** The installed set starts empty and fills from disk, so the first look has to pull it in. Once
 * that has happened the store notifies this hook like any other reader. */
let ensured = false;

function ensureInstalledPlugins(): void {
  if (ensured) return;
  ensured = true;
  void loadInstalledStreamPlugins().catch(() => {
    ensured = false;
  });
}

function subscribeCatalogueSources(cb: () => void): () => void {
  const stop = subscribeStreamPluginStore(cb);
  window.addEventListener("harbor:addons-changed", cb);
  return () => {
    stop();
    window.removeEventListener("harbor:addons-changed", cb);
  };
}

function hasCatalogueSources(): boolean {
  // Keep the explanation reachable when the filter hides the last extension.
  return pluginCatalogueSources().length > 0 || hiddenPluginCatalogueCount() > 0;
}

export function usePluginCataloguesAvailable(): boolean {
  const available = useSyncExternalStore(
    subscribeCatalogueSources,
    hasCatalogueSources,
    hasCatalogueSources,
  );
  useEffect(ensureInstalledPlugins, []);
  return available;
}
