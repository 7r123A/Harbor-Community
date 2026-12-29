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
import { delimiter, dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { installDeps } from "./helpers/capstan-deps.mjs";

const stage = fileURLToPath(new URL("../scripts/capstan-stage.mjs", import.meta.url));

function posixTools() {
  if (process.platform !== "win32") return "/bin";
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  const tools = resolve((git.stdout ?? "").trim(), "../../../usr/bin");
  return git.status === 0 && existsSync(join(tools, "sh.exe")) ? tools : null;
}

const tools = posixTools();
const skip = tools ? false : "needs Git for Windows";

const DEX_TOOLS = { "asm-9.5.jar": "asm jar\n", "dex-tools-v2.4.jar": "main jar\n" };
const unpackTo = (dir) =>
  Object.entries(DEX_TOOLS)
    .map(([name, content]) => `echo "${content.trim()}" > "${dir}/${name}"`)
    .join("; ");
const UNZIP = `for dir; do :; done; ${unpackTo("$dir")}`;
const BSDTAR = `mkdir -p dex-tools-v2.4/lib; ${unpackTo("dex-tools-v2.4/lib")}`;

/** A checkout whose downloads come from `curl`, a shell snippet that is given `$out` and `$name`. */
function checkout(t) {
  const root = mkdtempSync(join(tmpdir(), "capstan-recovery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  const layer = join(root, "layer");
  const downloads = join(root, "downloads");
  mkdirSync(bin);
  const listed = installDeps(layer, { jar: "good\n", zip: "good\n", dexTools: DEX_TOOLS });
  const stub = (name, body) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };

  const env = { ...process.env, DOWNLOADS: downloads };
  const path = Object.keys(env).find((key) => key.toUpperCase() === "PATH");
  const inherited = env[path];
  delete env[path];
  env.PATH = [bin, tools, inherited].join(delimiter);

  const write = (path, content) => {
    mkdirSync(dirname(join(layer, path)), { recursive: true });
    writeFileSync(join(layer, path), content);
  };
  return {
    layer,
    env,
    listed,
    write,
    /** Every jar in place, as a finished run leaves them. */
    complete() {
      for (const [path, content] of listed) write(path, content);
    },
    /** The jars on disk, path to content, to compare with `listed`. */
    jars() {
      const found = new Map();
      for (const dir of ["libs", "tools", "tools/dex-tools/lib"]) {
        if (!existsSync(join(layer, dir))) continue;
        for (const name of readdirSync(join(layer, dir)).filter((name) => name.endsWith(".jar"))) {
          found.set(`${dir}/${name}`, readFileSync(join(layer, dir, name), "utf8"));
        }
      }
      return found;
    },
    run({ curl = "", unzip = UNZIP, bsdtar = BSDTAR } = {}) {
      writeFileSync(downloads, "");
      stub(
        "curl",
        `while [ "$1" != "-o" ]; do shift; done
out="$2"; name=\${2##*/}
echo "$name" >> "$DOWNLOADS"
${curl}
echo good > "$out"`,
      );
      stub("unzip", unzip);
      stub("bsdtar", bsdtar);
      const { status, stdout, stderr } = spawnSync("sh", ["tools/deps.sh"], {
        cwd: layer,
        env,
        encoding: "utf8",
      });
      const fetched = readFileSync(downloads, "utf8").split("\n").filter(Boolean);
      return { status, output: stdout + stderr, fetched };
    },
  };
}

test("a fresh clone ends up with exactly the listed jars", { skip }, (t) => {
  const { run, jars, listed } = checkout(t);
  const { status, output } = run();
  assert.equal(status, 0, output);
  assert.deepEqual(jars(), listed);
});

test("a run killed during a download does not leave half a jar behind", { skip }, (t) => {
  const { complete, run, layer, jars, listed } = checkout(t);
  complete();
  rmSync(join(layer, "libs", "gson-2.11.0.jar"));
  run({ curl: 'echo half > "$out"; kill -9 $PPID; exit 1' });
  assert.equal(jars().has("libs/gson-2.11.0.jar"), false);
  assert.equal(run().status, 0);
  assert.deepEqual(jars(), listed);
});

test("what an older script left damaged is replaced, and nothing else", { skip }, (t) => {
  const { complete, run, write, jars, listed } = checkout(t);
  complete();
  assert.deepEqual(run().fetched, [], "a complete checkout downloads nothing");

  write("libs/gson-2.11.0.jar", "half");
  write("tools/kotlin-stdlib-2.2.20.jar", "half");
  write("tools/dex-tools/lib/dex-tools-v2.4.jar", "");
  const { status, output, fetched } = run();
  assert.equal(status, 0, output);
  assert.deepEqual(fetched, ["gson-2.11.0.jar", "dex-tools-v2.4.zip"]);
  assert.deepEqual(jars(), listed);
});

test("dex-tools is unpacked again when only its main jar is there", { skip }, (t) => {
  const { complete, run, layer, jars, listed } = checkout(t);
  complete();
  rmSync(join(layer, "tools", "dex-tools", "lib", "asm-9.5.jar"));
  assert.equal(run().status, 0);
  assert.deepEqual(jars(), listed);
});

test("an archive that unpacks only in part does not replace dex-tools", { skip }, (t) => {
  const { complete, run, write, jars } = checkout(t);
  complete();
  write("tools/dex-tools/lib/asm-9.5.jar", "half");
  const before = jars();
  const { status } = run({
    unzip: 'for dir; do :; done; echo "main jar" > "$dir/dex-tools-v2.4.jar"',
  });
  assert.equal(status, 1);
  assert.deepEqual(jars(), before);
});

test("a download that does not match its checksum is not put in place", { skip }, (t) => {
  const { complete, run, layer, jars, listed } = checkout(t);
  complete();
  rmSync(join(layer, "libs", "gson-2.11.0.jar"));
  assert.equal(run({ curl: 'echo wrong > "$out"; exit 0' }).status, 1);
  assert.equal(jars().has("libs/gson-2.11.0.jar"), false);
  assert.equal(run().status, 0);
  assert.deepEqual(jars(), listed);
});

test("a jar that has no recorded checksum is refused before it is downloaded", { skip }, (t) => {
  const { complete, run, layer } = checkout(t);
  complete();
  const list = join(layer, "tools", "deps.sha256");
  writeFileSync(list, readFileSync(list, "utf8").replace(/^.*jsoup.*\n/m, ""));
  const { status, fetched } = run();
  assert.equal(status, 1);
  assert.deepEqual(fetched, []);
});

test("an unzip that cannot read the archive gives way to bsdtar", { skip }, (t) => {
  const { complete, run, layer, jars, listed } = checkout(t);
  complete();
  rmSync(join(layer, "tools", "dex-tools"), { recursive: true });
  const { status, output } = run({ unzip: "exit 9" });
  assert.equal(status, 0, output);
  assert.deepEqual(readdirSync(join(layer, "tools", "dex-tools")), ["lib"]);
  assert.deepEqual(jars(), listed);
});

test("a jar of an older version does not stay on a class path", { skip }, (t) => {
  const { complete, run, write, jars, listed } = checkout(t);
  complete();
  write("libs/gson-2.10.0.jar", "old");
  write("tools/kotlin-compiler-embeddable-2.1.0.jar", "old");
  assert.equal(run().status, 0);
  assert.deepEqual(jars(), listed);
});

test("staging runs deps.sh whenever a jar is not the listed one", { skip }, (t) => {
  const { layer, env, complete, write } = checkout(t);
  const jdk = join(layer, "jdk");
  mkdirSync(join(layer, "src"));
  write("jdk/jmods/java.base.jmod", "");
  write(process.platform === "win32" ? "jdk/bin/jlink.exe" : "jdk/bin/jlink", "");
  write("tools/deps.sh", "echo fetching jars\n");
  write("tools/build.sh", "echo building layer; exit 1\n");
  const listedPath = /libs\/gson-[\d.]+\.jar/;
  const run = (...args) => {
    const { stdout, stderr } = spawnSync(process.execPath, [stage, ...args], {
      env: { ...env, HARBOR_CAPSTAN_SRC: layer, HARBOR_CAPSTAN_JDK: jdk },
      encoding: "utf8",
    });
    const lines = stdout.split(/\r?\n/);
    return {
      ran: ["fetching jars", "building layer"].filter((line) => lines.includes(line)),
      named: listedPath.exec(stderr)?.[0],
    };
  };

  assert.deepEqual(run().ran, ["fetching jars"], "and stops, as the script did not bring any");
  complete();
  assert.deepEqual(run().ran, ["building layer"]);
  assert.equal(run("--check").named, undefined);

  write("libs/gson-2.11.0.jar", "damaged later");
  assert.deepEqual(run(), { ran: ["fetching jars"], named: "libs/gson-2.11.0.jar" });
  assert.deepEqual(run("--check"), { ran: [], named: "libs/gson-2.11.0.jar" });
  complete();
  write("libs/gson-2.10.0.jar", "old");
  assert.deepEqual(run(), { ran: ["fetching jars"], named: "libs/gson-2.10.0.jar" });

  rmSync(join(layer, "tools", "deps.sha256"));
  rmSync(join(layer, "tools", "deps.sh"));
  assert.deepEqual(run().ran, ["building layer"], "a layer from before the list still builds");
});
