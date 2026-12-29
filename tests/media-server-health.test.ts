import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

function loadHealth() {
  const source = readFileSync(
    new URL("../src/lib/media-server/health.ts", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const calls: Array<{
    connection: any;
    resolve: (libraries: unknown[]) => void;
    reject: (error: unknown) => void;
  }> = [];
  const sync = {
    mediaServerAdapter: (connection: any) => ({
      libraries: () =>
        new Promise((resolve, reject) => {
          calls.push({ connection, resolve, reject });
        }),
    }),
  };
  const exports: any = {};
  new Function("require", "exports", code)((id: string) => {
    assert.equal(id, "./sync");
    return sync;
  }, exports);
  return { exports, calls };
}

const connection = {
  id: "server-a",
  provider: "jellyfin",
  origin: "http://first.invalid:8096",
  userId: "user-a",
  enabled: true,
} as any;

test("a reconfigured server starts a fresh health probe instead of reusing the old one", async () => {
  const { exports, calls } = loadHealth();
  const first = exports.probeMediaServerHealth(connection);
  assert.equal(calls.length, 1);
  assert.equal(exports.getMediaServerHealthSnapshot()["server-a"], "checking");

  const reconfigured = { ...connection, origin: "http://second.invalid:8096" };
  const second = exports.probeMediaServerHealth(reconfigured);
  assert.notEqual(second, first, "the old configuration's pending probe is not reused");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].connection.origin, "http://second.invalid:8096");
  assert.equal(exports.getMediaServerHealthSnapshot()["server-a"], "checking");

  // The old server answering after the reconfiguration must not mark the new one active.
  calls[0].resolve([]);
  assert.equal(await first, "inactive");
  assert.equal(exports.getMediaServerHealthSnapshot()["server-a"], "checking");

  // Same-configuration callers still share one in-flight probe.
  const secondSame = exports.probeMediaServerHealth(reconfigured);
  assert.equal(secondSame, second);
  assert.equal(calls.length, 2);

  calls[1].reject(new Error("unreachable"));
  assert.equal(await second, "inactive");
  assert.equal(exports.getMediaServerHealthSnapshot()["server-a"], "inactive");
});

test("a stored inactive health is rechecked and becomes active again", async () => {
  const { exports, calls } = loadHealth();
  const failed = exports.probeMediaServerHealth(connection);
  assert.equal(calls.length, 1);
  calls[0].reject(new Error("offline"));
  assert.equal(await failed, "inactive");

  const recheck = exports.probeMediaServerHealth(connection);
  assert.equal(calls.length, 2, "an inactive server is probed again");
  assert.equal(exports.getMediaServerHealthSnapshot()["server-a"], "checking");
  calls[1].resolve([]);
  assert.equal(await recheck, "active");
  assert.equal(exports.getMediaServerHealthSnapshot()["server-a"], "active");
});
