import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/views/detail.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile(
  "detail.tsx",
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
let playBody = "";
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(ast) === "smartPlay") {
    playBody = (node.initializer as ts.CallExpression).arguments[0].getText(ast);
  }
  ts.forEachChild(node, visit);
}
visit(ast);

function smartPlayCallback(context: Record<string, unknown>) {
  assert.ok(playBody, "real detail smartPlay callback was found");
  const compiled = ts.transpileModule(`return (${playBody});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return new Function(...Object.keys(context), compiled)(...Object.values(context)) as (
    forcePicker?: boolean,
  ) => Promise<void>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function context(prepared: Array<ReturnType<typeof deferred<Record<string, unknown>>>>) {
  let call = 0;
  const opened: Array<Record<string, unknown>> = [];
  const meta = { id: "tt123", type: "movie", name: "Race" };
  const ctx = {
    isSeries: false,
    inSession: false,
    claimHost() {},
    settings: {
      instantPlay: true,
      playbackSourcePreference: "home-server",
      preferredMediaServerId: null,
    },
    meta,
    playMeta: meta,
    detail: { imdbId: "tt123" },
    activeRef: { current: true },
    launchGenerationRef: { current: 0 },
    capturePlaybackActor: () => ({ id: "one" }),
    isPlaybackActorCurrent: () => true,
    homeServerContinuityPreferenceAllows: () => true,
    readActualPlaybackForTarget: () => ({
      completed: false,
      positionMs: 1000,
      src: {
        meta,
        homeServer: {
          connectionId: "jellyfin",
          itemId: "item",
          versionId: "v1",
          quality: "original",
        },
      },
    }),
    readResumeEntry: () => null,
    prepareHomeServerSrc: async () => prepared[call++].promise,
    continuationFor: () => ({ id: "continuation" }),
    openPlayer: (src: Record<string, unknown>) => opened.push(src),
    openPicker() {},
  };
  return { ctx, opened };
}

test("a slower earlier home-server resume cannot override a newer title play", async () => {
  const first = deferred<Record<string, unknown>>();
  const second = deferred<Record<string, unknown>>();
  const { ctx, opened } = context([first, second]);
  const smartPlay = smartPlayCallback(ctx);
  const firstLaunch = smartPlay();
  const secondLaunch = smartPlay();
  second.resolve({ url: "https://server/second", title: "second" });
  await secondLaunch;
  first.resolve({ url: "https://server/first", title: "first" });
  await firstLaunch;
  assert.deepEqual(
    opened.map((src) => src.title),
    ["second"],
  );
});

test("a retained title page that loses active status does not open the player", async () => {
  const pending = deferred<Record<string, unknown>>();
  const { ctx, opened } = context([pending]);
  const smartPlay = smartPlayCallback(ctx);
  const launch = smartPlay();
  // The detail page stays mounted under a newer episode/picker view, so it is
  // no longer the active page while the slow server preparation finishes.
  ctx.activeRef.current = false;
  ctx.launchGenerationRef.current += 1;
  pending.resolve({ url: "https://server/late-episode-3", title: "late" });
  await launch;
  assert.deepEqual(opened, [], "a newer episode selection is not overridden by episode 3");
});

test("a pending launch that loses active status through re-render alone is ignored", async () => {
  const pending = deferred<Record<string, unknown>>();
  const { ctx, opened } = context([pending]);
  const smartPlay = smartPlayCallback(ctx);
  const launch = smartPlay();
  ctx.activeRef.current = false;
  pending.resolve({ url: "https://server/late", title: "late" });
  await launch;
  assert.deepEqual(opened, []);
});

test("an unmounted title page does not open the player from a pending launch", async () => {
  const pending = deferred<Record<string, unknown>>();
  const { ctx, opened } = context([pending]);
  const smartPlay = smartPlayCallback(ctx);
  const launch = smartPlay();
  // What the unmount cleanup does while the health probe / preparation is still running.
  ctx.launchGenerationRef.current += 1;
  pending.resolve({ url: "https://server/late", title: "late" });
  await launch;
  assert.deepEqual(opened, []);
});
