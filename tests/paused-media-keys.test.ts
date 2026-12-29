import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";

function player(mediaKeysInBackground: boolean) {
  const settings = { mediaKeysInBackground };
  const asked: { leftPaused: () => boolean; stopped: boolean }[] = [];
  const snapRef = { current: { status: "paused" } };
  const caps = { external: false };
  const bridgeRef = { current: { capabilities: () => caps } };
  const h = hookHarness("src/views/player/hooks/use-paused-media-keys.ts", "usePausedMediaKeys", {
    "@/lib/media-session": {
      leavePausedVideoKeys: (leftPaused: () => boolean) => {
        const one = { leftPaused, stopped: false };
        asked.push(one);
        return () => {
          one.stopped = true;
        };
      },
    },
    "@/lib/settings": { useSettings: () => ({ settings }) },
  });
  const show = (casting = false) => h.render({ bridgeRef, snapRef, casting });
  return { asked, settings, snapRef, caps, show };
}

test("only a paused video that plays in Harbor itself counts as left", () => {
  const p = player(false);
  p.show();
  assert.equal(p.asked.length, 1);
  const { leftPaused } = p.asked[0];
  assert.equal(leftPaused(), true);
  for (const status of ["playing", "loading", "ready"]) {
    p.snapRef.current.status = status;
    assert.equal(leftPaused(), false, status);
  }
  p.snapRef.current.status = "paused";
  p.show(true);
  assert.equal(leftPaused(), false, "it plays on the TV");
  p.show(false);
  p.caps.external = true;
  assert.equal(leftPaused(), false, "it plays in a window of its own");
  assert.equal(p.asked.length, 1, "casting does not start it again");
});

test("the setting switches it while a video is open", () => {
  const p = player(true);
  p.show();
  assert.equal(p.asked.length, 0);
  p.settings.mediaKeysInBackground = false;
  p.show();
  assert.equal(p.asked.length, 1);
  p.settings.mediaKeysInBackground = true;
  p.show();
  assert.equal(p.asked[0].stopped, true);
});

test("the player clears its session before it lets go of the keys", () => {
  const source = readFileSync(new URL("../src/views/player.tsx", import.meta.url), "utf8");
  const cleared = source.lastIndexOf("clearMediaControls();");
  assert.ok(cleared > 0 && source.indexOf("usePausedMediaKeys({") > cleared);
});
