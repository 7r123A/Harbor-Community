import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { evaluateModule } from "./helpers/module-dom";

const { SpeedMenu } = evaluateModule("src/components/player/transport/speed-menu.tsx", {
  "lucide-react": Object.fromEntries(
    ["Clock", "Gauge", "Minus", "Pin", "Plus", "Settings2", "X"].map((name) => [name, () => null]),
  ),
  "@/views/player/hooks/use-sleep-timer": { SLEEP_PRESETS: [] },
  "@/lib/settings": {
    useSettings: () => ({
      settings: { customPlaybackSpeeds: [], customSleepMinutes: [], speedUpStep: 0.1 },
      update: () => {},
    }),
  },
  "@/lib/i18n": {
    useT: () => (key: string, params?: { n: number }) => key.replace("{n}", String(params?.n)),
  },
  "../menu-keys": { PlayerMenuKeys: () => null },
  "../menu-side": { useMenuSide: () => ({ measure: () => {} }) },
  "./tooltip": { Tooltip: ({ children }: { children: React.ReactNode }) => children },
  "./hotkey-label": { KeyChips: () => null },
  "@/lib/player/overlay-dismiss": { watchMenuDismiss: () => () => {} },
  "@/lib/player-prefs": { readPlayerPrefs: () => ({}), writePlayerPrefs: () => {} },
  "@/lib/seek-step": { PLAYBACK_RATE_MAX: 4, stepPlaybackRate: (rate: number) => rate },
});

function label(mode: object, remainingMs: number | null = null) {
  const html = renderToStaticMarkup(
    <SpeedMenu rate={1} onRate={() => {}} sleep={{ mode, remainingMs }} />,
  );
  return {
    short: html.match(/data-short="([^"]*)"/)?.[1],
    text: html.match(/<span[^>]*>([^<]*)<\/span>/)?.[1],
  };
}

test("a sleep timer that counts episodes has a short sign that needs no translation", () => {
  assert.deepEqual(label({ kind: "end_episode" }), { short: "|", text: "End ep" });
  assert.deepEqual(label({ kind: "end_next_episode", remaining: 2 }), {
    short: "+2",
    text: "+2 ep",
  });
});

test("a sleep timer in minutes keeps its time", () => {
  assert.deepEqual(label({ kind: "minutes", total: 30, firesAt: 0 }, 1_800_000), {
    short: undefined,
    text: "30:00",
  });
});
