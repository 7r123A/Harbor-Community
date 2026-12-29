import assert from "node:assert/strict";
import test from "node:test";
import type { ComponentType } from "react";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

type Props = Record<string, unknown>;

let found: { id: string; label: string }[] | null = null;
const groups = evaluateModule("src/views/settings/groups.ts", {});
const registry = evaluateModule(
  "src/views/settings/tab-registry.ts",
  new Proxy({}, { get: () => ({ default: "logo.png" }), has: () => true }),
);
const { SettingsSidebar } = evaluateModule(
  "src/views/settings/settings-sidebar.tsx",
  quietImports({
    "./groups": groups,
    "./tab-registry": registry,
    "./nav": {
      useNavSearch: () => ({ matches: found, optionMatches: null }),
      phoneSectionAvailable: () => true,
    },
    "./section-icons": { SECTION_ICONS: {} },
    "@/assets/nav-icons/download.svg?raw": { default: "" },
    "@/lib/i18n": { useT: () => (text: string) => text },
    "@/lib/auth": { useAuth: () => ({ user: null }) },
    "@/lib/theme-auth": { currentAuthor: () => null, subscribeAuthor: () => () => {} },
    "@/lib/profiles": { useProfiles: () => ({ activeProfile: null, updateProfile() {} }) },
    "@/lib/settings": { useSettings: () => ({ settings: {}, update() {} }) },
  }),
) as { SettingsSidebar: ComponentType<Props> };

const meta = new Proxy({}, { get: (_, id) => ({ label: String(id), sub: "" }) });
const TOP = 200;
const HEIGHT = 400;
const ROW = 40;

/**
 * The menu in a window of 400 pixels, every shown button 40 high. Says after each step how far
 * the list is scrolled and whether the marked row is in sight.
 */
async function menu(
  run: (tools: {
    open: (props: Props) => Promise<void>;
    press: (find: (button: HTMLElement) => boolean) => Promise<void>;
    scrollTo: (top: number) => void;
    state: () => { marked: string | undefined; inSight: boolean; top: number };
  }) => Promise<void>,
) {
  await withDomPage(async ({ document, window, render, act }) => {
    let drawn = true;
    const list = () => document.querySelector<HTMLElement>(".hset-rail-nav")!;
    const rows = () =>
      [...list().querySelectorAll<HTMLElement>("button")].filter((row) => !row.closest("[hidden]"));
    const box = (top: number, height: number) =>
      drawn ? { top, bottom: top + height, height } : { top: 0, bottom: 0, height: 0 };
    window.HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this === list()) return box(TOP, HEIGHT) as DOMRect;
      const at = rows().indexOf(this);
      return (at < 0 ? box(0, 0) : box(TOP + at * ROW - list().scrollTop, ROW)) as DOMRect;
    };
    const marked = () => list().querySelector<HTMLElement>("[aria-current=page]");
    await run({
      open: (props) => {
        drawn = props.shown !== false;
        return render(
          <SettingsSidebar meta={meta} activeTab={null} onSelect={() => {}} {...props} />,
        );
      },
      press: (find) => act(() => rows().find(find)!.click()),
      scrollTo: (top) => {
        list().scrollTop = top;
      },
      state: () => {
        const row = marked();
        const at = row?.getBoundingClientRect();
        return {
          marked: row?.textContent ?? undefined,
          inSight: !!at && at.height > 0 && at.top >= TOP && at.bottom <= TOP + HEIGHT,
          top: list().scrollTop,
        };
      },
    });
  });
}

test("Settings opened at a page far down the menu shows that page in it", () =>
  menu(async ({ open, state }) => {
    await open({ active: "library", activeTab: "providers", shown: true });
    assert.deepEqual([state().marked, state().inSight], ["Metadata providers", true]);
  }));

test("the menu follows when a link leads to another page or tab", () =>
  menu(async ({ open, scrollTo, state }) => {
    await open({ active: "account", shown: true });
    assert.equal(state().top, 0, "what is in sight does not move");
    await open({ active: "advanced", activeTab: "system", shown: true });
    assert.equal(state().inSight, true);
    await open({ active: "account", shown: true });
    assert.equal(state().inSight, true, "and back up");
    await open({ active: "library", activeTab: "cards", shown: true });
    scrollTo(0);
    await open({ active: "library", activeTab: "providers", shown: true });
    assert.equal(state().inSight, true, "another tab of the same page");
  }));

test("opening or closing a group by hand never moves the menu", () =>
  menu(async ({ open, press, scrollTo, state }) => {
    await open({ active: "account", shown: true });
    await press((button) => button.textContent!.includes("Appearance"));
    scrollTo(300);
    await press((button) => button.textContent!.includes("Sources & library"));
    assert.equal(state().top, 300);
  }));

test("a link that comes while Settings is hidden shows its place once it is seen", () =>
  menu(async ({ open, scrollTo, state }) => {
    await open({ active: "library", activeTab: "providers", shown: false });
    assert.equal(state().top, 0);
    await open({ active: "library", activeTab: "providers", shown: true });
    assert.equal(state().inSight, true);
    scrollTo(0);
    await open({ active: "library", activeTab: "providers", shown: false });
    await open({ active: "library", activeTab: "providers", shown: true });
    assert.equal(state().inSight, true, "the same page asked for again");
  }));

test("a search that is emptied, or a group that was closed, does not lose the place", () =>
  menu(async ({ open, press, state }) => {
    const place = { active: "library", activeTab: "providers" };
    await open({ ...place, query: "card", shown: true });
    await open({ ...place, query: "", shown: true });
    assert.equal(state().inSight, true, "after a search");
    await press((button) => button.textContent!.includes("Sources & library"));
    assert.equal(state().inSight, false);
    await open({ ...place, shown: false });
    await open({ ...place, shown: true });
    assert.equal(state().inSight, true, "after its group was closed");
  }));

test("a row cut by the edge of the list moves only as far as it must", () =>
  menu(async ({ open, scrollTo, state }) => {
    const row = { active: "library", activeTab: "providers", shown: true };
    await open(row);
    // The row was brought to the middle, so half a list away it lies half over an edge.
    const middle = state().top;
    for (const [edge, moved] of [
      [middle - HEIGHT / 2, ROW / 2],
      [middle + HEIGHT / 2, -ROW / 2],
    ]) {
      await open({ ...row, shown: false });
      scrollTo(edge);
      await open(row);
      assert.equal(state().top - edge, moved);
    }
  }));

test("the phone lists closed groups, and a group stays as it was left", () =>
  withDomPage(async ({ document, render, act }) => {
    const picked: string[] = [];
    const open = (active: string) =>
      render(
        <SettingsSidebar
          mobile
          meta={meta}
          active={active}
          activeTab={null}
          onSelect={(id: string, tab?: string) => picked.push(`${id}.${tab}`)}
        />,
      );
    const group = (name: string) =>
      [...document.querySelectorAll<HTMLElement>(".hset-rail-category")].find((button) =>
        button.textContent!.includes(name),
      )!;
    const rows = () => [...document.querySelectorAll<HTMLElement>(".hset-rail-row")];

    document.defaultView!.HTMLElement.prototype.scrollIntoView = () => {};
    await open("library");
    assert.equal(rows().length, 0, "the page of last time opens no group");

    await act(() => group("Sources & library").click());
    assert.equal(group("Sources & library").getAttribute("aria-expanded"), "true");
    await act(() =>
      rows()
        .find((row) => row.textContent === "Metadata providers")!
        .click(),
    );
    assert.deepEqual(picked, ["library.providers"]);

    await open("advanced");
    assert.equal(group("Sources & library").getAttribute("aria-expanded"), "true");
    assert.equal(group("System").getAttribute("aria-expanded"), "false");
    assert.equal(document.querySelector("[aria-current=page]"), null);
  }));

test("a closed group on the phone tells a screen reader what is inside", () =>
  withDomPage(async ({ document, render, act }) => {
    const open = (mobile: boolean) =>
      render(
        <SettingsSidebar
          mobile={mobile}
          meta={meta}
          active="account"
          activeTab={null}
          onSelect={() => {}}
        />,
      );
    const group = () =>
      [...document.querySelectorAll<HTMLElement>(".hset-rail-category")].find((button) =>
        button.textContent!.includes("Sources & library"),
      )!;
    const described = () => {
      const id = group().getAttribute("aria-describedby");
      return id && document.getElementById(id)?.textContent;
    };

    await open(true);
    const inside = group().querySelector(".mobile-settings-inside")!;
    assert.equal(described(), inside.textContent);
    assert.equal(inside.getAttribute("aria-hidden"), "true", "it is not part of the name too");

    const named = inside.textContent!.split(", ");
    assert.equal(group().parentElement!.tagName, "H2", "the groups can be reached as headings");

    const scrolled: Element[] = [];
    const band = group().closest(".hset-rail-band")!;
    band.scrollIntoView = () => void scrolled.push(band);
    await act(() => group().click());
    assert.equal(group().hasAttribute("aria-describedby"), false, "an open group shows its pages");
    const pages = [...band.querySelectorAll(".hset-rail-row")].map((row) => row.textContent);
    assert.ok(pages.length > 1);
    assert.deepEqual(named, pages, "the line named what the group opens to");
    assert.deepEqual(scrolled, [band], "it comes into sight");
    await act(() => group().click());
    assert.equal(scrolled.length, 1, "closing it moves nothing");
    await open(false);
    assert.equal(group().hasAttribute("aria-describedby"), false, "the computer has no such line");
  }));

test("search results mark the open page on the computer, and no page on the phone", async () => {
  found = [
    { id: "library", label: "Library" },
    { id: "advanced", label: "Advanced" },
  ];
  try {
    await withDomPage(async ({ document, render }) => {
      const marked = async (mobile: boolean) => {
        await render(
          <SettingsSidebar
            mobile={mobile}
            query="a"
            meta={meta}
            active="library"
            activeTab={null}
            onSelect={() => {}}
          />,
        );
        assert.equal(document.querySelectorAll(".hset-rail-row").length, 2);
        return [...document.querySelectorAll("[aria-current=page]")].map((row) => row.textContent);
      };
      assert.deepEqual(await marked(false), ["Library"]);
      assert.deepEqual(await marked(true), []);
    });
  } finally {
    found = null;
  }
});
