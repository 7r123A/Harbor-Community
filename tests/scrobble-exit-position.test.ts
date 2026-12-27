import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

// The furthest point decides whether a title was watched. A pause must carry the place itself,
// since "Continue watching" goes on from what the tracker says.

type Report = { action: string; progress: number };

function run(path: string, hook: string, mocks: Record<string, unknown>, reports: Report[]) {
  const refs: any[] = [];
  const effects: any[] = [];
  let ri = 0;
  let ei = 0;
  let pending: any[] = [];
  const same = (a: any[], b: any[]) =>
    a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useRef(value: any) {
      const i = ri++;
      return (refs[i] ??= { current: value });
    },
    useCallback: (fn: any) => fn,
    useEffect(fn: any, deps: any[]) {
      const i = ei++;
      if (!effects[i] || !same(effects[i].deps, deps)) pending.push({ i, fn, deps });
    },
  };
  const js = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: Record<string, any> = {};
  const pageHide = new Set<() => void>();
  const win = {
    addEventListener: (_: string, fn: () => void) => pageHide.add(fn),
    removeEventListener: (_: string, fn: () => void) => pageHide.delete(fn),
    setInterval: () => 0,
    clearInterval: () => {},
  };
  new Function("require", "exports", "window", "fetch", js)(
    (name: string) => {
      if (name === "react") return react;
      assert.ok(name in mocks, `Unexpected ${name} in ${path}`);
      return mocks[name];
    },
    exports,
    win,
    (url: string, init: { body: string }) => {
      const action = new URL(url).pathname.split("/").at(-1)!;
      reports.push({ action, progress: JSON.parse(init.body).progress });
      return Promise.resolve({ ok: true });
    },
  );
  return {
    render(args: any) {
      ri = ei = 0;
      pending = [];
      exports[hook](args);
      for (const { i } of pending) effects[i]?.cleanup?.();
      for (const { i, fn, deps } of pending) effects[i] = { deps, cleanup: fn() };
    },
    unmount() {
      for (const effect of effects) effect?.cleanup?.();
    },
    quit() {
      for (const fn of pageHide) fn();
    },
  };
}

function setup(tracker: "trakt" | "simkl") {
  const reports: Report[] = [];
  const clock = { position: 0, listeners: new Set<() => void>() };
  const shared = {
    "@/lib/player/playback-end": { isEndPromptCompletion: () => false },
    "@/lib/player/playback-clock": {
      getPlaybackPosition: () => clock.position,
      subscribePlaybackCompletion: () => () => {},
      subscribePlaybackClock: (fn: () => void) => {
        clock.listeners.add(fn);
        return () => clock.listeners.delete(fn);
      },
    },
    "@/lib/settings": { useSettings: () => ({ settings: { simklScrobbleEnabled: true } }) },
    "@/lib/watched-threshold": {
      configuredWatchedThreshold: () => null,
      isAnimePlayback: () => false,
      watchedThreshold: () => 90,
    },
    "./session": { getSession: () => ({ accessToken: "fake" }) },
  };
  const target = { kind: "movie", ids: { imdb: "tt1" } };
  const provider = {
    isConnected: true,
    resolveTarget: () => target,
    scrobble: async (action: string, args: { progress: number }) => {
      reports.push({ action, progress: args.progress });
    },
  };
  const player =
    tracker === "trakt"
      ? run(
          "src/lib/trakt/scrobble-hook.ts",
          "useTraktScrobble",
          {
            ...shared,
            "./provider": { useTrakt: () => provider },
            "./config": { TRAKT_API_BASE: "https://trakt.example" },
          },
          reports,
        )
      : run(
          "src/lib/simkl/scrobble-hook.ts",
          "useSimklScrobble",
          {
            ...shared,
            "@/lib/active-profile-id": { activeProfileId: () => "fixture" },
            "./provider": { useSimkl: () => ({ isConnected: true }) },
            "./scrobble": {
              simklScrobble: async (action: string, _id: string, _ep: unknown, pct: number) => {
                reports.push({ action, progress: pct });
                return true;
              },
              buildBody: (_id: string, _ep: unknown, progress: number) => ({ progress }),
            },
            "./scrobble-body": { animeIdentity: () => null },
            "./pending-sync": { recordPendingWatch: () => {}, clearPendingWatch: () => {} },
            "./record-watched": { recordWatchedFallback: async () => true },
            "./config": { SIMKL_API_BASE: "https://simkl.example" },
          },
          reports,
        );
  const src = {
    meta: { id: "tt1", type: "movie", name: "Film" },
    url: "https://video.example/film",
  };
  return {
    ...player,
    reports,
    show: (status: string, over: Record<string, unknown> = {}) =>
      player.render({
        src: { ...src, ...over },
        snap: { status, positionSec: clock.position, durationSec: 10_800 },
      }),
    to(minute: number) {
      clock.position = minute * 60;
      for (const fn of clock.listeners) fn();
    },
  };
}

const twentyOfThreeHours = (100 * 20) / 180;
const near = (report: Report | undefined, action: string, progress: number) => {
  assert.equal(report?.action, action);
  assert.ok(
    Math.abs((report?.progress ?? -1) - progress) < 0.01,
    `${report?.progress} is not ${progress}`,
  );
};

for (const tracker of ["trakt", "simkl"] as const) {
  function rewound() {
    const h = setup(tracker);
    h.to(1);
    h.show("playing");
    h.to(108);
    h.to(20);
    return h;
  }

  test(`${tracker}: closing reports where playback stopped, not the furthest point`, () => {
    const h = rewound();
    h.unmount();
    near(h.reports.at(-1), "pause", twentyOfThreeHours);
  });

  test(`${tracker}: the clock is back at zero before the player closes`, () => {
    const h = rewound();
    h.to(0);
    h.unmount();
    near(h.reports.at(-1), "pause", twentyOfThreeHours);
  });

  test(`${tracker}: quitting the app reports where playback stopped`, () => {
    const h = rewound();
    h.quit();
    near(h.reports.at(-1), "pause", twentyOfThreeHours);
  });

  test(`${tracker}: switching the title reports where the old one stopped`, () => {
    const h = rewound();
    h.to(0);
    h.show("loading", { meta: { id: "tt2", type: "movie", name: "Other" } });
    near(h.reports.at(-1), "pause", twentyOfThreeHours);
  });

  test(`${tracker}: a stream that breaks off reports the place`, () => {
    const h = rewound();
    h.show("ended");
    near(h.reports.at(-1), "pause", twentyOfThreeHours);
  });

  test(`${tracker}: the furthest point still decides that it was watched`, () => {
    const h = setup(tracker);
    h.to(1);
    h.show("playing");
    h.to(175);
    h.to(20);
    h.quit();
    assert.ok(h.reports.some(({ action, progress }) => action === "stop" && progress === 100));
    assert.ok(!h.reports.some(({ action }) => action === "pause"));
  });
}
