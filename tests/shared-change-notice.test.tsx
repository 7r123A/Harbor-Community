import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";
import "./_indexeddb-stub.ts";
import "./helpers/harbor-page.tsx";
import { act } from "./helpers/picker-dom.tsx";
import { settle } from "./helpers/window-keys.tsx";

const { createRoot } = await import("react-dom/client");
const { inApp } = await import("./helpers/in-app.tsx");
const { ListToastHost } = await import("@/components/lists/list-toast");
const { activeProfileId } = await import("@/lib/active-profile-id");
const { getUiLanguage } = await import("@/lib/i18n");
const { settingsOwner } = await import("@/lib/layout-sync/owner");
const { writeSettingsFor } = await import("@/lib/layout-sync/store");
const { setMapping } = await import("@/lib/profile-sync/id-map");
const { markHydrated } = await import("@/lib/profile-sync/revs");
const { docKey } = await import("@/lib/profile-sync/sections");
const { patchSyncStatus } = await import("@/lib/profile-sync/status");
const { useSettings } = await import("@/lib/settings");
const { prefsSection } = await import("@/lib/settings-sync/platform");
const { writeRemotePrefs } = await import("@/lib/settings-sync/prefs-sections");
const { AudioLanguageTab } = await import("@/views/settings/language-panel/audio-tab");
const { DisplayLanguageSection } =
  await import("@/views/settings/language-panel/display-language-section");
const { SharedChangeNotice } = await import("@/views/settings/shared-change-notice");

const TEXT = "This changes all your devices";

let page!: ReturnType<typeof useSettings>;
function Read() {
  page = useSettings();
  return null;
}

/** The settings page of a device that syncs with a computer. */
async function open(t: TestContext, { agent = "iPhone", part }: Partial<Opened> = {}) {
  const own = Object.getOwnPropertyDescriptor(navigator, "userAgent");
  Object.defineProperty(navigator, "userAgent", { configurable: true, value: agent });
  localStorage.clear();
  const root = createRoot(document.getElementById("root")!);
  t.after(async () => {
    await act(() => root.unmount());
    patchSyncStatus({ armed: false });
    if (own) Object.defineProperty(navigator, "userAgent", own);
    else delete (navigator as { userAgent?: string }).userAgent;
  });
  await act(() =>
    root.render(
      inApp(
        <>
          <SharedChangeNotice>
            <Read />
            {part}
          </SharedChangeNotice>
          <ListToastHost />
        </>,
      ),
    ),
  );
  await settle();
  const profile = settingsOwner(activeProfileId());
  setMapping(profile, "sync-id");
  for (const platform of ["phone", "desktop"] as const)
    markHydrated(docKey(prefsSection(platform), "sync-id"));
  account({ theme: "harbor" });
  await act(() => patchSyncStatus({ armed: true }));
}
type Opened = { agent: string; part: ReactNode };

/** What the account holds of a computer. */
function account(fields: Record<string, unknown>) {
  const profile = settingsOwner(activeProfileId());
  const doc = { v: 1, fields } as Parameters<typeof writeRemotePrefs>[2];
  writeRemotePrefs(profile, "desktop", doc);
}

const shown = () => document.body.textContent!.includes(TEXT);
const buttons = () => [...document.querySelectorAll("button")];
async function press(text: string) {
  const found = buttons().find((el) => el.textContent!.includes(text));
  assert.ok(found, text);
  await act(() => found.click());
}

test("a shared setting changed on the phone says so, and Undo takes it back", async (t) => {
  await open(t);
  await act(() => page.update({ hideSpoilers: true }));
  assert.equal(page.settings.hideSpoilers, true, "the change is made at once");
  assert.ok(shown());
  await press("Undo");
  assert.equal(page.settings.hideSpoilers, false);
  assert.ok(!shown(), "Undo itself says nothing");
});

test("the phone's own settings and a value that stays the same say nothing", async (t) => {
  await open(t);
  await act(() => page.update({ uiScale: 1.2 }));
  await act(() => page.update({ hideSpoilers: page.settings.hideSpoilers }));
  assert.ok(!shown());
});

test("what another device sends says nothing", async (t) => {
  await open(t);
  await act(() => void writeSettingsFor(activeProfileId(), { hideSpoilers: true }));
  assert.equal(page.settings.hideSpoilers, true);
  assert.ok(!shown());
});

test("Undo keeps what another device changed in the meantime", async (t) => {
  await open(t);
  await act(() => page.update({ region: "DE" }));
  await act(() => void writeSettingsFor(activeProfileId(), { region: "FR" }));
  await press("Undo");
  assert.equal(page.settings.region, "FR");
});

test("Undo takes back only the last of two changes", async (t) => {
  await open(t);
  await act(() => page.update({ hideSpoilers: true }));
  await act(() => page.update({ blurComments: !page.settings.blurComments }));
  const { blurComments } = page.settings;
  await press("Undo");
  assert.equal(page.settings.blurComments, !blurComments);
  assert.equal(page.settings.hideSpoilers, true);
});

test("a field that saves every letter is undone as a whole", async (t) => {
  await open(t, { part: <AudioLanguageTab /> });
  await act(() => page.update({ trackBlockWords: ["old"] }));
  const later = Date.now() + 10_000;
  t.mock.method(Date, "now", () => later);
  const field = document.querySelector<HTMLInputElement>("input[type=text][placeholder]")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  assert.equal(field.value, "old");
  for (const text of ["old,", "old, n", "old, ne", "old, new"])
    await act(() => {
      setValue.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  assert.equal(field.value, "old, new");
  assert.deepEqual(page.settings.trackBlockWords, ["old", "new"]);
  await press("Undo");
  assert.deepEqual(page.settings.trackBlockWords, ["old"]);
  assert.equal(field.value, "old", "the field follows");
});

test("switched on and off again, Undo switches it on", async (t) => {
  await open(t);
  await act(() => page.update({ hideSpoilers: true }));
  await act(() => page.update({ hideSpoilers: false }));
  await press("Undo");
  assert.equal(page.settings.hideSpoilers, true);
});

test("a streaming service can be undone too", async (t) => {
  await open(t);
  const { netflix } = page.settings.streaming;
  await act(() => page.toggleStreaming("netflix"));
  assert.equal(page.settings.streaming.netflix, !netflix);
  await press("Undo");
  assert.equal(page.settings.streaming.netflix, netflix);
});

test("undoing the display language brings the app's language back", async (t) => {
  await open(t, { part: <DisplayLanguageSection /> });
  await press("Deutsch");
  assert.equal(getUiLanguage(), "de");
  await act(() => (document.querySelector('[role="status"] button') as HTMLElement).click());
  assert.equal(page.settings.uiLanguage, "en");
  assert.equal(getUiLanguage(), "en");
});

test("nothing is said on a computer, without sync, or with no other device", async (t) => {
  await open(t, { agent: "Windows" });
  await act(() => page.update({ hideSpoilers: true }));
  assert.ok(!shown(), "computer");

  Object.defineProperty(navigator, "userAgent", { configurable: true, value: "iPhone" });
  await act(() => patchSyncStatus({ armed: false }));
  await act(() => page.update({ hideSpoilers: false }));
  assert.ok(!shown(), "no sync");

  await act(() => patchSyncStatus({ armed: true }));
  account({});
  await act(() => page.update({ hideSpoilers: true }));
  assert.ok(!shown(), "alone");

  account({ theme: "harbor" });
  await act(() => page.update({ hideSpoilers: false }));
  assert.ok(shown(), "and with all three it does");
});
