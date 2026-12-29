import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

function load(windowValue: object) {
  const titles: string[] = [];
  const js = ts.transpileModule(
    readFileSync(new URL("../src/lib/window-title.ts", import.meta.url), "utf8"),
    {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    },
  ).outputText;
  const exports: {
    setMusicWindowTitle?: (title: string | null, artist: string | null) => void;
    setVideoWindowTitle?: (title: string | null, subtitle?: string | null) => void;
  } = {};
  new Function("require", "exports", "window", js)(
    (name: string) => {
      if (name === "@tauri-apps/api/window")
        return {
          getCurrentWindow: () => ({
            setTitle: (title: string) => {
              titles.push(title);
              return Promise.resolve();
            },
          }),
        };
      throw Error(name);
    },
    exports,
    windowValue,
  );
  return { ...exports, titles };
}

test("video playback owns the window title over music and restores music afterwards", () => {
  const win = load({ __TAURI_INTERNALS__: {} });
  win.setMusicWindowTitle!("Song", "Artist");
  win.setVideoWindowTitle!("Movie");
  win.setMusicWindowTitle!("Next song", "Artist");
  assert.deepEqual(win.titles, ["Song · Artist", "Movie"]);

  win.setVideoWindowTitle!("Series", "S1 E2 · Episode name");
  win.setVideoWindowTitle!(null);
  win.setMusicWindowTitle!(null, null);
  win.setMusicWindowTitle!(null, null);
  assert.deepEqual(win.titles, [
    "Song · Artist",
    "Movie",
    "Series · S1 E2 · Episode name",
    "Next song · Artist",
    "Harbor",
  ]);
});

test("window title is not touched outside Tauri", () => {
  const win = load({});
  win.setMusicWindowTitle!("Song", "Artist");
  win.setVideoWindowTitle!("Movie");
  win.setVideoWindowTitle!(null);
  assert.deepEqual(win.titles, []);
});
