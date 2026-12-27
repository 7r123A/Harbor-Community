import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { evaluateModule, withDomPage } from "./helpers/module-dom.ts";
import * as steps from "../src/lib/seek-step.ts";

const nothing = new Proxy({}, { get: (_, key) => (key === "__esModule" ? true : () => null) });

test("the speed menu steps finely and lets a title go back to the default speed", async () => {
  const prefs: { rate?: number } = { rate: 1.35 };
  const mocks: Record<string, unknown> = {
    "@/lib/i18n": { useT: () => (key: string) => key },
    "@/lib/settings": {
      useSettings: () => ({
        settings: { customPlaybackSpeeds: [], customSleepMinutes: [], defaultPlaybackSpeed: 1.25 },
        update() {},
      }),
    },
    "@/lib/seek-step": steps,
    "@/lib/player-prefs": {
      readPlayerPrefs: () => prefs,
      writePlayerPrefs: (_id: string, patch: object) => Object.assign(prefs, patch),
    },
    "@/views/player/hooks/use-sleep-timer": { SLEEP_PRESETS: [] },
    "@/lib/player/overlay-dismiss": { watchMenuDismiss: () => () => {} },
    "../menu-side": { useMenuSide: () => ({ measure() {} }) },
    "./tooltip": { Tooltip: ({ children }: any) => children },
  };
  const { SpeedMenu } = evaluateModule(
    "src/components/player/transport/speed-menu.tsx",
    new Proxy(mocks, {
      has: () => true,
      get: (known, name: string) => known[name] ?? nothing,
    }),
  );
  function Player() {
    const [rate, setRate] = React.useState(1.35);
    const onRate = (next: number) => {
      prefs.rate = next;
      setRate(next);
    };
    return React.createElement(SpeedMenu, { rate, onRate, metaId: "tt1" });
  }
  await withDomPage(async (page: any) => {
    await page.render(React.createElement(Player));
    const press = (find: string) => {
      const button = [...page.document.querySelectorAll("button")].find(
        (b: any) => b.getAttribute("aria-label") === find || b.textContent === find,
      ) as HTMLElement | undefined;
      assert.ok(button, find);
      return page.act(() => button.click());
    };
    await press("Speed and sleep timer");
    await press("Speed up");
    assert.equal(prefs.rate, 1.4);
    await press("Speed down");
    assert.equal(prefs.rate, 1.35, "the menu stays open for more steps");
    await press("Use default");
    assert.equal(prefs.rate, undefined);
    assert.match(page.document.body.textContent, /1\.25×/);
    assert.doesNotMatch(page.document.body.textContent, /player\.speedSaved/);
  });
});
