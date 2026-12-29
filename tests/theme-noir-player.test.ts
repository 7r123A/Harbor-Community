import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import { cssRules } from "./helpers/css-rules.ts";

/** The custom properties of a rule that lead back to themselves, also by way of others in the rule. */
function circular(body: string): string[] {
  const uses = new Map(
    [...body.matchAll(/(?:^|[;\s])(--[\w-]+)\s*:([^;]*)/g)].map(([, name, value]) => [
      name,
      [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map((used) => used[1]),
    ]),
  );
  return [...uses.keys()].filter((name) => {
    const seen = new Set<string>();
    const next = [...uses.get(name)!];
    for (let used = next.pop(); used; used = next.pop()) {
      if (used === name) return true;
      if (seen.has(used)) continue;
      seen.add(used);
      next.push(...(uses.get(used) ?? []));
    }
    return false;
  });
}

// A browser drops a custom property that is made from itself, so everything painted with it turns see-through.
test("no stylesheet makes a custom property from itself", () => {
  assert.deepEqual(circular("--a: var(--a); --b: 1px"), ["--a"]);
  assert.deepEqual(circular("--a: var(--b); --b: calc(1px + var(--c)); --c: var(--a)"), [
    "--a",
    "--b",
    "--c",
  ]);
  assert.deepEqual(circular("--a: var(--b); --b: var(--d)"), []);

  const files = globSync("src/**/*.css");
  assert.ok(files.length > 0);
  const found = files.flatMap((file) =>
    cssRules(readFileSync(file, "utf8")).flatMap(({ selectors, body }) =>
      circular(body).map((name) => `${file}: ${selectors.join(", ")} { ${name} }`),
    ),
  );
  assert.deepEqual(found, []);
});
