import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const tools = fileURLToPath(new URL("../../android-extension-compat/tools", import.meta.url));
const sha = (content) => createHash("sha256").update(content).digest("hex");

/**
 * Puts the real deps.sh and its list of jars into `layer`, with the checksums of the fixtures that
 * a test serves: `jar` for every single jar, `zip` for the dex-tools archive and `dexTools`, by
 * name, for what is unpacked from it. Returns the listed files, path to content.
 */
export function installDeps(layer, { jar, zip, dexTools }) {
  mkdirSync(join(layer, "tools"), { recursive: true });
  const script = readFileSync(join(tools, "deps.sh"), "utf8");
  assert.equal(script.match(/\b[0-9a-f]{64}\b/g)?.length, 1, "only the archive is not in the list");
  writeFileSync(
    join(layer, "tools", "deps.sh"),
    script.replace(/\b[0-9a-f]{64}\b/, () => sha(zip)),
  );

  const files = new Map();
  for (const line of readFileSync(join(tools, "deps.sha256"), "utf8").trim().split("\n")) {
    const path = line.trim().split(/\s+/)[1];
    if (!path.startsWith("tools/dex-tools/")) files.set(path, jar);
  }
  for (const [name, content] of Object.entries(dexTools)) {
    files.set(`tools/dex-tools/lib/${name}`, content);
  }
  const list = [...files].map(([path, content]) => `${sha(content)}  ${path}\n`).join("");
  writeFileSync(join(layer, "tools", "deps.sha256"), list);
  return files;
}
