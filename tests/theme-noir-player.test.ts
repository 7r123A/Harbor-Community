import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import { cssRules } from "./helpers/css-rules.ts";

// A browser drops a custom property that is made from itself, so everything painted with it turns see-through.
test("no stylesheet makes a custom property from itself", () => {
  const files = globSync("src/**/*.css");
  assert.ok(files.length > 0);
  const circular = files.flatMap((file) =>
    cssRules(readFileSync(file, "utf8")).flatMap(({ selectors, body }) =>
      [...body.matchAll(/(?:^|[;\s])(--[\w-]+)\s*:([^;]*)/g)]
        .filter(([, name, value]) =>
          [...value.matchAll(/var\(\s*(--[\w-]+)/g)].some((used) => used[1] === name),
        )
        .map(([, name]) => `${file}: ${selectors.join(", ")} { ${name} }`),
    ),
  );
  assert.deepEqual(circular, []);
});
