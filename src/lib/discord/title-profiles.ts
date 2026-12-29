import type { UiLanguage } from "@/lib/i18n/languages";

/**
 * Per-title Discord settings. A profile owns every card choice for one show or movie,
 * so a title can be hidden completely or keep only some parts of the card.
 */

export type DiscordTitleKind = "movie" | "series" | "anime";
export const DISCORD_LINK_SITES = [
  { value: "harbor", label: "Harbor" },
  { value: "imdb", label: "IMDb" },
  { value: "simkl", label: "SIMKL" },
  { value: "tmdb", label: "TMDB" },
] as const;
export type DiscordLinkSite = (typeof DISCORD_LINK_SITES)[number]["value"];

export function discordLinkSite(value: unknown) {
  return DISCORD_LINK_SITES.find((site) => site.value === value) ?? DISCORD_LINK_SITES[0];
}

export type DiscordTitleProfile = {
  /** Meta id of the title ("tt0903747", "kitsu:1", "tmdb:tv:1396"). */
  id: string;
  /** Every meta id of the same title, so an anime matches its IMDb and Kitsu ids. */
  ids: string[];
  name: string;
  poster?: string;
  year?: string;
  type?: DiscordTitleKind;
  /** Never show this title on the card. */
  hidden: boolean;
  /** Show the card while the title is paused. */
  showWhenPaused: boolean;
  /** Show the poster. */
  showPoster: boolean;
  /** Put the whole poster in a square frame. Unset follows the global setting. */
  squarePosters?: boolean;
  /** Show the title name. Off keeps "Watching something". */
  showName: boolean;
  /** Show the episode description. */
  showDescription: boolean;
  /** Show the title and episode link buttons. */
  showLinks: boolean;
  /** Show the title link button. Defaults to showLinks. */
  showTitleLink?: boolean;
  /** Show the episode link button. Defaults to showLinks. */
  showEpisodeLink?: boolean;
  /** Show the progress bar. */
  showTimestamp: boolean;
  /** Add the Get Harbor button. */
  showWebsiteButton: boolean;
  /** Add the wishlist line for a browsed title on the watchlist. */
  showWishlist: boolean;
  /** "app" follows the global card language, else a language code. */
  language: "app" | UiLanguage;
  /** The site the title and episode buttons open. */
  linkSite: DiscordLinkSite;
};

type ProfileDefaults = Omit<DiscordTitleProfile, "id" | "ids" | "name">;

/** The whole card, nothing hidden. */
export const PROFILE_DEFAULTS: ProfileDefaults = {
  hidden: false,
  showWhenPaused: true,
  showPoster: true,
  showName: true,
  showDescription: false,
  showLinks: true,
  showTitleLink: true,
  showEpisodeLink: true,
  showTimestamp: true,
  showWebsiteButton: true,
  showWishlist: false,
  language: "app",
  linkSite: "harbor",
};

type GlobalCard = {
  discordShowWhenPaused: boolean;
  discordShowPoster: boolean;
  discordShowDescription: boolean;
  discordShowLinkButton: boolean;
  discordShowEpisodeLinkButton: boolean;
  discordShowTimestamp: boolean;
  discordShowWebsiteButton: boolean;
  discordShowWishlist: boolean;
  discordLinkSite: DiscordLinkSite;
};

/** A profile starts from the global choices, so adding a title never reveals more of it. */
export function newTitleProfile(
  title: Pick<DiscordTitleProfile, "id" | "ids" | "name" | "poster" | "year" | "type">,
  global: GlobalCard,
): DiscordTitleProfile {
  return {
    ...PROFILE_DEFAULTS,
    showWhenPaused: global.discordShowWhenPaused,
    showPoster: global.discordShowPoster,
    showDescription: global.discordShowDescription,
    showLinks: global.discordShowLinkButton || global.discordShowEpisodeLinkButton,
    showTitleLink: global.discordShowLinkButton,
    showEpisodeLink: global.discordShowEpisodeLinkButton,
    showTimestamp: global.discordShowTimestamp,
    showWebsiteButton: global.discordShowWebsiteButton,
    showWishlist: global.discordShowWishlist,
    linkSite: global.discordLinkSite,
    ...title,
  };
}

/** Compared form of a title: ignore case and repeated spaces. */
export function titleKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** An id without its season:episode suffix.
 * "tt0903747:1:2" becomes "tt0903747", "kitsu:1:2" becomes "kitsu:1", TMDB ids stay whole. */
export function baseId(id: string | undefined): string {
  if (!id) return "";
  const value = id.trim();
  if (/^tt\d+/.test(value)) return value.split(":")[0];
  if (/^(kitsu|mal|anilist|anidb):\d+/.test(value)) return value.split(":").slice(0, 2).join(":");
  return value;
}

/** Every id the profile answers to, in a compared form. */
function profileIds(profile: DiscordTitleProfile): string[] {
  const out = new Set<string>();
  const primary = baseId(profile.id);
  if (primary) out.add(primary);
  for (const id of profile.ids ?? []) {
    const key = baseId(id);
    if (key) out.add(key);
  }
  return [...out];
}

/** The catalogue an id belongs to, so two ids can be told apart only within one of them. */
function idScheme(id: string): string {
  return id.startsWith("tt") ? "tt" : id.split(":")[0];
}

/** A path segment that only picks a size: "large", "w500", "w600_and_h900_bestv2", "300x450". */
const SIZE_SEGMENT = /^(?:tiny|small|medium|large|original|[wh]\d+(?:_and_h\d+\w*)?|\d+x\d+)$/;

/**
 * The part of a poster URL that names the artwork, not its size. Two sizes of the same
 * poster give the same key, so a localized title still finds its own entry. The whole path
 * counts: sites such as Kitsu name every file "large.jpg" and keep the id in a folder.
 */
export function posterKey(url: string | undefined): string | undefined {
  const match = /^https?:\/\/([^/?#]+)\/([^?#]*)(\?[^#]*)?/i.exec(url ?? "");
  if (!match) return undefined;
  // media.kitsu.io and media.kitsu.app serve the same files.
  const site = match[1].toLowerCase().split(".").slice(-2)[0];
  const parts = match[2]
    .split("/")
    .map((part) => part.replace(/\.[a-z0-9]+$/i, ""))
    .filter((part) => part && !SIZE_SEGMENT.test(part.toLowerCase()));
  const path = parts.join("/");
  // A route such as "/poster?id=12" names the artwork in its query.
  if (!/\d/.test(path) && match[3]) return `${site}/${path}${match[3]}`;
  return path ? `${site}/${path}` : undefined;
}

/** An IMDb id inside an image URL, so a poster names its own title. */
function imdbIdInUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const match = /(tt\d{6,})/.exec(url);
  return match ? match[1] : undefined;
}

/** Every id a card knows its title by: its own and the ones its site links carry. */
export function cardTitleIds(card: {
  metaId?: string;
  imdbUrl?: string;
  tmdbUrl?: string;
}): string[] {
  const imdb = /\/title\/(tt\d+)/.exec(card.imdbUrl ?? "");
  const tmdb = /\/(movie|tv)\/(\d+)/.exec(card.tmdbUrl ?? "");
  return [card.metaId, imdb?.[1], tmdb ? `tmdb:${tmdb[1]}:${tmdb[2]}` : undefined].filter(
    (id): id is string => !!id,
  );
}

/**
 * The profile for a title: by any of its ids first, then by the IMDb id inside the poster,
 * then by the poster and its exact name. The poster check catches a localized title whose id
 * differs. A close name is not enough: a profile can reveal what the global settings hide.
 */
export function profileFor(
  profiles: readonly DiscordTitleProfile[],
  ids: readonly (string | undefined)[],
  name: string | undefined,
  image?: string,
): DiscordTitleProfile | null {
  if (profiles.length === 0) return null;
  const wantIds = ids.map(baseId).filter(Boolean);
  for (const wantId of [...wantIds, baseId(imdbIdInUrl(image))]) {
    const found = wantId && profiles.find((profile) => profileIds(profile).includes(wantId));
    if (found) return found;
  }
  // Two titles can share a name or a placeholder poster; their ids from one catalogue say
  // they differ.
  const wantSchemes = new Set(wantIds.map(idScheme));
  const others = profiles.filter(
    (profile) => !profileIds(profile).some((known) => wantSchemes.has(idScheme(known))),
  );
  const key = posterKey(image);
  const byPoster = key && others.find((profile) => posterKey(profile.poster) === key);
  if (byPoster) return byPoster;
  const wantName = titleKey(name ?? "");
  return (wantName && others.find((profile) => titleKey(profile.name) === wantName)) || null;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function kindOf(value: unknown): DiscordTitleKind | undefined {
  return value === "movie" || value === "series" || value === "anime" ? value : undefined;
}

/** Keeps only usable profiles, so a hand-edited settings file cannot break the card. */
export function sanitizeTitleProfiles(value: unknown): DiscordTitleProfile[] {
  if (!Array.isArray(value)) return [];
  const out: DiscordTitleProfile[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const id = text(entry.id);
    const name = text(entry.name);
    if (!id && !name) continue;
    const key = id ? baseId(id) : `name:${titleKey(name ?? "")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ids: string[] = [];
    const push = (candidate?: string) => {
      const base = baseId(candidate);
      if (base && !ids.includes(base)) ids.push(base);
    };
    push(id);
    if (Array.isArray(entry.ids)) {
      for (const alias of entry.ids) if (typeof alias === "string") push(alias);
    }
    const profile: DiscordTitleProfile = {
      id: id ?? `name:${titleKey(name ?? "")}`,
      ids,
      name: name ?? id ?? "",
      hidden: entry.hidden === true,
      showWhenPaused: entry.showWhenPaused !== false,
      showPoster: entry.showPoster !== false,
      showName: entry.showName !== false,
      showDescription: entry.showDescription === true,
      showLinks: entry.showLinks !== false,
      showTitleLink:
        typeof entry.showTitleLink === "boolean" ? entry.showTitleLink : entry.showLinks !== false,
      showEpisodeLink:
        typeof entry.showEpisodeLink === "boolean"
          ? entry.showEpisodeLink
          : entry.showLinks !== false,
      showTimestamp: entry.showTimestamp !== false,
      showWebsiteButton: entry.showWebsiteButton !== false,
      showWishlist: entry.showWishlist === true,
      language: /^[a-z]{2,3}$/.test(String(entry.language))
        ? (entry.language as UiLanguage)
        : "app",
      linkSite: discordLinkSite(entry.linkSite).value,
    };
    if (typeof entry.squarePosters === "boolean") profile.squarePosters = entry.squarePosters;
    const poster = text(entry.poster);
    if (poster) profile.poster = poster;
    const year = text(entry.year);
    if (year) profile.year = year;
    const type = kindOf(entry.type);
    if (type) profile.type = type;
    out.push(profile);
  }
  return out;
}
