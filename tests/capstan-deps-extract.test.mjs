import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { installDeps } from "./helpers/capstan-deps.mjs";

const posix = (path) => path.replaceAll("\\", "/");

function gitShell() {
  if (process.platform !== "win32") return null;
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  const shell = resolve((git.stdout ?? "").trim(), "../../../usr/bin/sh.exe");
  return git.status === 0 && existsSync(shell) ? shell : null;
}

const shell = gitShell();
const windowsTar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
const skip = !shell || !existsSync(windowsTar) ? "needs Git for Windows and tar.exe" : false;

function extract(t, folder, { stubs = {}, env: extraEnv = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), "capstan-deps-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  const lib = join(root, "zip", "dex-tools-v2.4", "lib");
  const layer = join(root, folder);
  for (const dir of [bin, lib]) mkdirSync(dir, { recursive: true });

  const dexTools = { "asm-9.6.jar": "asm jar", "dex-tools-v2.4.jar": "main jar" };
  for (const [name, content] of Object.entries(dexTools)) writeFileSync(join(lib, name), content);
  writeFileSync(join(lib, "notes.txt"), "not a jar");
  const zip = join(root, "dex-tools.zip");
  execFileSync(windowsTar, ["--format", "zip", "-cf", zip, "-C", join(root, "zip"), "."]);
  installDeps(layer, { jar: "jar\n", zip: readFileSync(zip), dexTools });

  const stub = (name, body) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
  for (const name of ["cp", "cut", "dirname", "mkdir", "mv", "rm", "sha256sum", "tar"]) {
    stub(name, `exec /usr/bin/${name} "$@"`);
  }
  stub(
    "curl",
    `while [ "$1" != "-o" ]; do shift; done
case "$2" in *.zip) /usr/bin/cp "${posix(zip)}" "$2" ;; *) echo jar > "$2" ;; esac`,
  );
  for (const [name, body] of Object.entries(stubs)) stub(name, body);

  const env = { ...process.env, ...extraEnv };
  for (const key of Object.keys(env)) if (key.toUpperCase() === "PATH") delete env[key];
  env.PATH = bin;
  const run = spawnSync(shell, ["tools/deps.sh"], { cwd: layer, env, encoding: "utf8" });

  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  const unpacked = join(layer, "tools", "dex-tools");
  assert.deepEqual(readdirSync(unpacked), ["lib"]);
  assert.deepEqual(readdirSync(join(unpacked, "lib")).sort(), Object.keys(dexTools));
  assert.equal(readFileSync(join(unpacked, "lib", "dex-tools-v2.4.jar"), "utf8"), "main jar");
  return run.stdout;
}

test("deps.sh extracts dex-tools on a Windows runner without unzip", { skip }, (t) => {
  extract(t, "layer with space");
});

test("deps.sh extracts dex-tools from a folder Git Bash can't translate", { skip }, (t) => {
  extract(t, "layer's copy [1]");
});

test("deps.sh extracts dex-tools with Git Bash path translation off", { skip }, (t) => {
  extract(t, "layer", { env: { MSYS_NO_PATHCONV: "1" } });
});

test("deps.sh prefers a bsdtar on the path to Windows' tar", { skip }, (t) => {
  const bsdtar = 'echo "own bsdtar"\nexec "$SYSTEMROOT/System32/tar.exe" "$@"';
  assert.match(extract(t, "layer", { stubs: { bsdtar } }), /^own bsdtar$/m);
});
