import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import * as issues from "../src/lib/addon-issues.ts";
import { fetchAddonMeta, loadAddonCatalogPage } from "../src/lib/addons.ts";
import { fetchAddonStreams } from "../src/lib/streams/addons.ts";
import { loadSource } from "./helpers/load-source.ts";

const base = "https://addon.example/config?key=fixture-private";
const transportUrl = "https://addon.example/config/manifest.json?key=fixture-private";
const addon = {
  transportUrl,
  manifest: { name: "Fixture", id: "fixture", resources: ["stream"], types: ["movie"] },
};

function installedRow(enabled = true) {
  const empty = () => null;
  const { InstalledPane } = loadSource("src/views/addons/installed-pane.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "lucide-react": { Columns2: empty, Rows3: empty },
    "@/components/addon-logo": { AddonLogo: empty, resolveAddonLogo: empty },
    "@/components/hover-tooltip": { HoverTooltip: empty },
    "@/lib/addon-store": { isAddonEnabled: () => enabled },
    "@/lib/addon-issues": issues,
    "@/lib/i18n": { useT: () => (key: string, vars?: { reason: string }) => vars?.reason ?? key },
    "./addons-utils": {
      addonKey: () => "fixture",
      idOf: () => "fixture",
      nameOf: () => "Fixture",
      subtitleFromManifest: empty,
    },
  }) as { InstalledPane: React.ComponentType<{ installed: (typeof addon)[] }> };
  return renderToStaticMarkup(<InstalledPane installed={[addon]} />);
}

test("installed add-on issues follow the configuration and recover independently", async (t) => {
  const key = issues.addonIssueKey(transportUrl);
  assert.ok(key && !key.includes("fixture-private"));
  assert.equal(issues.addonIssueKey(base), key);
  let answer = () =>
    new Response("This service has been suspended. fixture-private", { status: 401 });
  t.mock.method(globalThis, "fetch", async () => answer());
  const stream = () =>
    fetchAddonStreams([addon], { type: "movie", ids: ["tt1"] }, new AbortController().signal);
  const catalog = () => loadAddonCatalogPage(base, "movie", "new", 0);
  assert.equal((await catalog()).failed, true);
  answer = () => new Response("fixture-private", { status: 429 });
  await stream();
  assert.deepEqual(issues.addonIssues(key), { catalog: "suspended", stream: "http:429" });
  assert.equal(issues.addonIssues(issues.addonIssueKey(base + "2")), undefined);
  const markup = installedRow();
  assert.ok(markup.includes("Service suspended") && markup.includes("HTTP 429"));
  assert.ok(!markup.includes("fixture-private"));
  assert.ok(!installedRow(false).includes("HTTP 429"));

  answer = () => Response.json({ metas: [] });
  assert.equal((await catalog()).failed, false);
  assert.deepEqual(issues.addonIssues(key), { stream: "http:429" });
  answer = () => Response.json({ streams: [] });
  await stream();
  assert.equal(issues.addonIssues(key), undefined);
  answer = () => new Response("", { status: 404 });
  assert.equal((await catalog()).failed, false);
  assert.equal(await fetchAddonMeta(base, "movie", "tt2"), null);
  assert.equal(issues.addonIssues(key), undefined);
});

test("an add-on can mention the notice in legitimate JSON", async () => {
  const data = { metas: [{ name: "This service has been suspended." }] };
  assert.deepEqual(await issues.readAddonJson(new Response(JSON.stringify(data))), { data });
});

test("a split error page and a mislabeled success still identify a suspended service", async () => {
  const body = new ReadableStream({
    start(controller) {
      for (const part of ["<html>This service has", " been suspended.</html>"]) {
        controller.enqueue(new TextEncoder().encode(part));
      }
      controller.close();
    },
  });
  const error = new Response(body, { status: 403 });
  const success = new Response("This service has been suspended.", {
    headers: { "Content-Type": "application/json" },
  });
  for (const response of [error, success]) {
    assert.deepEqual(await issues.readAddonJson(response), { failure: "suspended" });
  }
});
