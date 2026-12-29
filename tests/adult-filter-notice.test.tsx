import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { evaluateModule, withDomPage } from "./helpers/module-dom";

test("the notice links to the filter and disappears at zero", async () => {
  await withDomPage(async ({ render, document, act }) => {
    const visits: string[][] = [];
    const { AdultFilterNotice } = evaluateModule("src/components/adult-filter-notice.tsx", {
      "lucide-react": { EyeOff: () => null },
      "@/lib/i18n": {
        useT: () => (key: string, params?: { count: number }) => params?.count ?? key,
      },
      "@/lib/view": { useView: () => ({ openSettings: (...args: string[]) => visits.push(args) }) },
    });
    await render(<AdultFilterNotice count={3} />);
    assert.equal(document.querySelector('[role="status"]')?.textContent, "3");
    await act(() => document.querySelector("button")!.click());
    assert.deepEqual(visits, [["library", "library", "Content filters"]]);
    await render(<AdultFilterNotice count={0} />);
    assert.equal(document.querySelector("button"), null);
  });
});

test("a fully filtered Plugins tab remains reachable without running hidden extensions", () => {
  const extension = { format: "android-extension", enabled: true, listed: true, nsfw: true };
  const plugins = [extension, { ...extension, enabled: false }, { ...extension, autoPaused: true }];
  let hidden = true;
  const runnable = evaluateModule("src/lib/streams/plugins/runnable.ts", {
    "@/lib/addons-store/adult-filter": { adultContentHidden: () => hidden },
    "@/lib/features/install": { getInstallFeatures: () => ({ plugins: true }) },
    "./extension/bridge": { extensionsSupported: () => true },
    "./store": { installedStreamPluginsSync: () => plugins },
  });
  const { usePluginCataloguesAvailable } = evaluateModule("src/lib/streams/plugins/available.ts", {
    "./runnable": runnable,
    "./store": {},
  });
  function Tab() {
    return usePluginCataloguesAvailable() ? <nav /> : null;
  }
  assert.ok(renderToStaticMarkup(<Tab />));
  assert.equal(runnable.hiddenPluginCatalogueCount(), 1);
  assert.deepEqual(runnable.pluginCatalogueSources(), []);
  hidden = false;
  assert.equal(runnable.hiddenPluginCatalogueCount(), 0);
  assert.deepEqual(runnable.pluginCatalogueSources(), [extension]);
  extension.enabled = false;
  assert.equal(renderToStaticMarkup(<Tab />), "");
});
