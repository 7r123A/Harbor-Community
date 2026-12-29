import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/linux-appimage-compat.sh", import.meta.url));
const posix = (path) => path.replaceAll("\\", "/");

function findBash() {
  if (process.platform !== "win32") return "bash";
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  const bash = resolve((git.stdout ?? "").trim(), "../../../usr/bin/bash.exe");
  return git.status === 0 && existsSync(bash) ? bash : null;
}

const bash = findBash();
const skip = bash ? false : "needs Git for Windows";

const APPRUN = `#! /usr/bin/env bash
set -e
this_dir="$(readlink -f "$(dirname "$0")")"
exec "$this_dir"/AppRun.wrapped "$@"
`;

/** Packs an AppImage holding `libraries` on a build system whose loader knows `installed`. */
function pack(t, { libraries = [], installed = ["libpipewire-0.3.so.0", "libjack.so.0"] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "appimage-compat-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin");
  const system = join(dir, "system");
  const tree = join(dir, "tree");
  const packed = join(dir, "packed");
  for (const path of [bin, system, join(tree, "usr", "lib"), join(tree, "apprun-hooks")]) {
    mkdirSync(path, { recursive: true });
  }
  const executable = (path, text) => {
    writeFileSync(path, text);
    chmodSync(path, 0o755);
  };
  const stub = (name, body) => executable(join(bin, name), `#!/bin/sh\n${body}\n`);
  const loader = (names) =>
    stub(
      "ldconfig",
      names
        .map((name) => `echo "	${name} (libc6,x86-64) => ${posix(join(system, name))}"`)
        .join("\n"),
    );

  executable(join(tree, "AppRun"), APPRUN);
  executable(join(tree, "AppRun.wrapped"), `#!/bin/sh\necho "$LD_LIBRARY_PATH"\n`);
  for (const name of libraries) writeFileSync(join(tree, "usr", "lib", name), "bundled");
  for (const name of installed) writeFileSync(join(system, name), "system");
  loader(installed);
  stub("unsquashfs", `cp -r "${posix(tree)}" root`);
  stub("mksquashfs", `cp -r root "${posix(packed)}"\necho squashed > "$2"`);
  stub("dpkg", 'echo "some-package:amd64: $2"');
  stub("install", ":");
  const image = join(dir, "Harbor_1.0.0_amd64.AppImage");
  executable(image, "#!/bin/sh\necho 4\n");

  const env = { ...process.env };
  const inherited = Object.keys(env).filter((key) => /^(path|ld_library_path)$/i.test(key));
  const path = process.platform === "win32" ? resolve(bash, "..") : process.env.PATH;
  for (const key of inherited) delete env[key];
  env.PATH = [bin, path].join(delimiter);
  const run = (args, extra = {}) =>
    spawnSync(bash, args, { cwd: dir, env: { ...env, ...extra }, encoding: "utf8" });

  const result = run([posix(script), posix(image)]);
  return {
    result,
    image,
    lib: (folder) => readdirSync(join(packed, "usr", "lib", folder)),
    /** The folders Harbor searches first when it starts on a system that has `names`. */
    startOn(names, extra) {
      loader(names);
      const started = run([posix(join(packed, "AppRun"))], extra);
      assert.equal(started.status, 0, started.stderr);
      return started.stdout.match(/[\w.-]+-fallback|mine/g) ?? [];
    },
  };
}

test("a system without PipeWire, JACK or libva gets the image's copies", { skip }, (t) => {
  const app = pack(t, { libraries: ["libva.so.2", "libmpv.so.2"] });
  assert.equal(app.result.status, 0, app.result.stderr);
  assert.deepEqual(app.startOn([]).sort(), [
    "libjack-fallback",
    "libpipewire-0.3-fallback",
    "libva-fallback",
  ]);
  assert.deepEqual(app.lib("libva-fallback"), ["libva.so.2"]);
  assert.deepEqual(app.lib("libjack-fallback"), ["libjack.so.0"]);
  assert.deepEqual(app.lib("libpipewire-0.3-fallback"), ["libpipewire-0.3.so.0"]);
  assert.ok(!app.lib("").includes("libva.so.2"), "the bundled copy no longer comes first");
  assert.match(readFileSync(app.image, "latin1"), /squashed/);
});

test("the system's own copies are used where they exist", { skip }, (t) => {
  const app = pack(t, { libraries: ["libva.so.2"] });
  assert.deepEqual(app.startOn(["libva.so.2", "libpipewire-0.3.so.0", "libjack.so.0"]), []);
  assert.deepEqual(app.startOn(["libva.so.2", "libpipewire-0.3.so.0"]), ["libjack-fallback"]);
  assert.deepEqual(app.startOn(["libva.so.2", "libjack.so.0"], { LD_LIBRARY_PATH: "/opt/mine" }), [
    "libpipewire-0.3-fallback",
    "mine",
  ]);
});

for (const library of ["libjack.so.0", "libpipewire-0.3.so.0.1005.0"]) {
  test(`an image that bundles ${library} is not shipped`, { skip }, (t) => {
    const { result, image } = pack(t, { libraries: [library] });
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(library.replaceAll(".", "\\.")));
    assert.doesNotMatch(readFileSync(image, "latin1"), /squashed/);
  });
}

test("a build system without JACK fails instead of shipping no copy", { skip }, (t) => {
  const { result } = pack(t, { installed: ["libpipewire-0.3.so.0"] });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /libjack\.so\.0/);
});
