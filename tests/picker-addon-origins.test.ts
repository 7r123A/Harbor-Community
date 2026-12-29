import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { evaluateModule, withDomPage } from "./helpers/module-dom";

const addon = { transportUrl: "https://a.invalid/manifest.json", manifest: { id: "a", name: "a" } };

/** What the picker writes down as the add-ons of the Stremio account, and to the log. */
async function openPicker(account: () => Promise<unknown[]>, nuvio?: unknown[]) {
  let shown: (typeof addon)[] | null = null;
  const recorded: number[] = [];
  const log: string[] = [];
  const { useAddons } = evaluateModule("src/views/play-picker/use-addons.ts", {
    "@/lib/addon-store": {
      fetchInstalledAddons: async () => [],
      fetchManifestAt: async () => null,
      filterEnabled: (list: unknown[]) => list,
    },
    "@/lib/addons": { cachedUserAddons: account, withDebridKeys: (list: unknown[]) => list },
    "@/lib/auth": { resolveEffectiveStremioAuthKey: () => "made-up" },
    "@/lib/nuvio/nuvio-client": {
      isNuvioSignedIn: () => !!nuvio,
      isNuvioProviderActive: () => !!nuvio,
    },
    "@/lib/nuvio/nuvio-sync": { fetchNuvioAddons: async () => nuvio ?? [] },
    "@/lib/nuvio/nuvio-addon-registry": {
      recordStremioAddons: (list: unknown[]) => recorded.push(list.length),
      recordNuvioAddons: () => {},
    },
    "@/lib/addons-store/adult-filter": { filterAdultAddons: (list: unknown) => list },
    "@/lib/addons-store/reorder": { applyOrderToItems: () => {}, loadDisplayOrder: () => [] },
    "@/lib/updater/compare-versions": evaluateModule("src/lib/updater/compare-versions.ts", {}),
    "@/lib/streams/plugins": {
      loadStreamPlugins: async () => {},
      pluginAddons: () => [],
      pluginListKey: () => "",
      setStreamPluginConfig: () => {},
      subscribeStreamPluginList: () => () => {},
    },
  });
  const Picker = () => {
    const nuvioAddonMode = nuvio ? "combined" : "separate";
    shown = useAddons("made-up", {
      tbKey: "a-secret-key",
      hideContent: {},
      nuvioAddonMode,
    } as never).addons;
    return null;
  };
  const info = console.info;
  console.info = (...words) => log.push(words.join(" "));
  try {
    await withDomPage(({ render }) => render(createElement(Picker)));
  } finally {
    console.info = info;
  }
  return { recorded, log: log.join("\n"), shown: shown as (typeof addon)[] | null };
}

test("the picker does not remember a missed answer as an account without add-ons", async () => {
  assert.deepEqual((await openPicker(async () => [addon])).recorded, [1]);
  const missed = await openPicker(async () => {
    throw new Error("no answer");
  });
  assert.deepEqual(missed.recorded, []);
});

test("the picker's log says that a debrid key is set, not what it is", async () => {
  const { log } = await openPicker(async () => []);
  assert.match(log, /tbKey=set/);
  assert.doesNotMatch(log, /a-secret/);
});

test("with both accounts, the newer copy says what an add-on answers for", async () => {
  const copy = (version: string, name: string, types: string[]) => ({
    ...addon,
    manifest: { id: "a", name, version, resources: ["stream"], types, idPrefixes: ["tt"] },
  });
  const old = copy("1.9.0", "My name for it", ["movie"]);
  const updated = copy("1.10.0", "a", ["movie", "series"]);
  const { shown } = await openPicker(async () => [old], [updated]);
  assert.deepEqual(shown, [copy("1.10.0", "My name for it", ["movie", "series"])]);
  assert.deepEqual((await openPicker(async () => [updated], [old])).shown, [updated]);
});
