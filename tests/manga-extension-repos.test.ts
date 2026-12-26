import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { normalizeExtensionRepoUrl } from "../src/lib/manga/sources/suwayomi/base-url.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

type Element = { type: unknown; props: Record<string, any> };

const element = (type: unknown, props: Record<string, any>): Element => ({ type, props });

/** Every element a view returned, outermost first. */
function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== "object") return [];
  const one = node as Element;
  return [one, ...nodes(one.props.children)];
}

/** Every text a view returned. */
function texts(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(texts);
  if (typeof node === "string") return [node];
  return node && typeof node === "object" ? texts((node as Element).props.children) : [];
}

const saved = { name: "Mine", indexUrl: "https://saved.test/index.min.json", isLegacy: false };

async function openPanel() {
  const added: string[] = [];
  const panel = hookHarness(
    "src/views/manga/manga-sources-panel/suwayomi/extension-repos.tsx",
    "ExtensionRepos",
    {
      "react/jsx-runtime": { jsx: element, jsxs: element },
      "lucide-react": { Library: "Library", Loader2: "Loader2", Plus: "Plus", Trash2: "Trash2" },
      "@/lib/i18n": { useT: () => (key: string) => `t:${key}` },
      "../shared": { CARD: "card", INPUT: "input" },
      "@/lib/manga/sources/suwayomi/provider": {
        reposSupported: async () => true,
        listExtensionRepos: async () => [saved],
        addExtensionRepo: async (_config: unknown, url: string) => added.push(url),
      },
    },
  );
  const props = { config: { baseUrl: "http://srv" }, onChanged: () => {} };
  const render = () => panel.render(props);
  render();
  await flushPromises();
  return { added, render, all: () => nodes(render()) };
}

test("extension repositories come only from the user", async () => {
  const { added, render, all } = await openPanel();
  const own = texts(render()).filter((text) => !text.startsWith("t:"));
  assert.deepEqual(own, ["Mine", "saved.test"], "only the saved repository is shown");
  assert.equal(all().filter((n) => n.type === "button").length, 2, "one to remove it, one to add");
  assert.ok(all().every((n) => n.props.href === undefined));
  const input = all().find((n) => n.type === "input")!;
  assert.equal(new URL(input.props.placeholder).host, "example.com");

  input.props.onChange({ target: { value: "https://mine.test/index.min.json" } });
  all()
    .filter((n) => n.type === "button")
    .at(-1)!
    .props.onClick();
  await flushPromises();
  assert.deepEqual(added, ["https://mine.test/index.min.json"]);
});

test("the field has a name and the panel says what to paste", async () => {
  const { all } = await openPanel();
  const input = all().find((n) => n.type === "input")!;
  assert.match(input.props["aria-label"], /^t:./);
  const hint = all().filter((n) => n.type === "p");
  assert.equal(hint.length, 1);
  assert.match(texts(hint[0]).join(""), /^t:./);
});

test("a repository address is understood the way a browser shows it", () => {
  const raw = "https://raw.githubusercontent.com/owner/repo";
  for (const [typed, expected] of [
    ["https://github.com/owner/repo", `${raw}/repo/index.min.json`],
    ["https://github.com/owner/repo/tree/main", `${raw}/main/index.min.json`],
    ["github.com/owner/repo", `${raw}/repo/index.min.json`],
    ["www.github.com/owner/repo", `${raw}/repo/index.min.json`],
    ["https://github.com/owner/repo/blob/repo/index.min.json", `${raw}/repo/index.min.json`],
    ["https://github.com/owner/repo/blob/a/b/index.json#L1", `${raw}/a/b/index.json`],
    ["https://github.com/owner/repo/blob/main/index.json?raw=true", `${raw}/main/index.json`],
    ["mine.test/index.min.json", "https://mine.test/index.min.json"],
    ["mine.test:8443/manga/", "https://mine.test:8443/manga/index.min.json"],
    ["http://192.168.1.10:8080/index.json", "http://192.168.1.10:8080/index.json"],
    ["https://mine.test/index.json?key=1", "https://mine.test/index.json?key=1"],
  ]) {
    assert.equal(normalizeExtensionRepoUrl(typed), expected, typed);
  }
  for (const typed of ["", "manga", "index.min.json", "ftp://mine.test/index.json", "owner/repo"]) {
    assert.equal(normalizeExtensionRepoUrl(typed), null, typed);
  }
});

test("the guide and a foreign repository's card do not promise a large catalogue", async () => {
  const keys = new Set<string>();
  const t = (key: string) => {
    keys.add(key);
    return key;
  };
  const imports = quietImports({
    "@/lib/i18n": { useT: () => t },
    "@/lib/manga/plugins": {
      browseRepo: async () => ({ plugins: [], foreign: { kind: "mangayomi", count: 3 } }),
      installedPluginsSync: () => [],
    },
  });
  const panel = "src/views/manga/manga-sources-panel";
  const { SetupGuide } = evaluateModule(`${panel}/setup-guide.tsx`, imports);
  const { RepoCard } = evaluateModule(`${panel}/extensions/repo-card.tsx`, imports);
  await withDomPage(async (page) => {
    await page.render(createElement(SetupGuide));
    await page.act(() => page.document.querySelector("button")!.click());
    await page.render(createElement(RepoCard, { url: "https://mine.test/index.json" }));
    await page.act(flushPromises);
  });
  const help = [...keys].filter((key) => /suwayomi|sources/i.test(key));
  assert.ok(help.length > 8, `only ${help.length} texts were shown`);
  assert.deepEqual(
    help.filter((key) => /hundreds|largest/i.test(key)),
    [],
  );
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    const { default: words } = await import(`../src/lib/i18n/locales/${code}.ts`);
    const missing = help.filter((key) => !words[key] || words[key] === key);
    assert.deepEqual(missing, [], code);
  }
});
