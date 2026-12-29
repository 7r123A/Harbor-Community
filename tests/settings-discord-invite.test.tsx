import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { HARBOR_DISCORD_INVITE } from "@/lib/config/endpoints";
import { evaluateModule, quietImports, withDomPage } from "./helpers/module-dom.ts";

const read = (file: string) => readFile(new URL(`../${file}`, import.meta.url), "utf8");
const words = (text: string) => text;

test("Join in the account settings opens the server the readme invites to", async () => {
  const opened: string[] = [];
  const { JoinDiscordCard } = evaluateModule(
    "src/views/account/join-discord-card.tsx",
    quietImports({
      "@/lib/config/endpoints": { HARBOR_DISCORD_INVITE },
      "@/lib/i18n": { useT: () => words },
      "@/lib/window": { openUrl: (url: string) => opened.push(url) },
      "@/views/settings/kit": { SettingRow: "div" },
      "@/views/settings/ui": { SButton: "button" },
    }),
  );
  await withDomPage(async (page) => {
    await page.render(<JoinDiscordCard />);
    page.document.querySelector("button")!.click();
  });
  assert.deepEqual(opened, [HARBOR_DISCORD_INVITE]);
  assert.ok((await read("README.md")).includes(HARBOR_DISCORD_INVITE));
});

// discord.gg/harbor belongs to another server that is called Harbor as well.
test("no invite of ours is a short name that somebody else can hold", async () => {
  const pages = await Promise.all(["README.md", "installer/ui/screens/start.js"].map(read));
  const invites = [HARBOR_DISCORD_INVITE, ...pages].flatMap((page) =>
    [...page.matchAll(/discord\.gg\/([\w-]+)/g)].map(([, code]) => code),
  );
  assert.ok(invites.length > 2);
  for (const code of invites) assert.match(code, /^(?=.*[A-Z\d])\w{8,}$/, code);
});
