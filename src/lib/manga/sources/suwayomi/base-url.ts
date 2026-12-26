const API_SUFFIXES = ["/api/v1", "/api/graphql", "/graphql", "/api"];

function stripApiSuffixes(path: string): string {
  let out = path.replace(/\/+$/, "");
  let changed = true;
  while (changed) {
    changed = false;
    const lower = out.toLowerCase();
    for (const suffix of API_SUFFIXES) {
      if (lower.endsWith(suffix)) {
        out = out.slice(0, out.length - suffix.length).replace(/\/+$/, "");
        changed = true;
        break;
      }
    }
  }
  return out;
}

export function normalizeSuwayomiBase(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/.+/i.test(trimmed)) return null;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const path = stripApiSuffixes(u.pathname);
  const creds = u.username || u.password ? `${u.username}:${u.password}@` : "";
  return `${u.protocol}//${creds}${u.host}${path}`;
}

const INDEX_FILE = /\.(?:json|pb)$/i;

function githubRepoUrls(path: string): string[] {
  const [owner, name, view, ...rest] = path.split("/").filter(Boolean);
  if (!owner || !name) return [];
  const repo = `${owner}/${name.replace(/\.git$/i, "")}`;
  const raw = `https://github.com/${repo}/raw`;
  const inside = rest.join("/");
  if (INDEX_FILE.test(inside))
    return [`https://github.com/${repo}/${view === "blob" ? "raw" : view}/${inside}`];
  const branch = (view === "tree" && inside) || "repo";
  return [
    `${raw}/${branch}/index.pb`,
    `https://raw.githubusercontent.com/${repo}/${branch}/index.min.json`,
  ];
}

/** The index files an address typed by the user can mean, best guess first; none if it is no address. */
export function extensionRepoUrls(raw: string): string[] {
  const typed = raw.trim();
  // A host copied without its scheme. A bare IP address is left out, since those rarely have https.
  const bare = /^(?:[\w-]+\.)+[a-z][\w-]*(?::\d+)?\/./i.test(typed);
  let u: URL;
  try {
    u = new URL(bare ? `https://${typed}` : typed);
  } catch {
    return [];
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return [];
  const path = u.pathname.replace(/\/+$/, "");
  if (/^(?:www\.)?github\.com$/.test(u.hostname)) return githubRepoUrls(path);
  u.hash = "";
  const files = INDEX_FILE.test(path) ? [path] : [`${path}/index.pb`, `${path}/index.min.json`];
  return files.map((file) => {
    u.pathname = file;
    return u.href;
  });
}

export function credentialFreeBase(base: string): string {
  try {
    const u = new URL(base);
    if (!u.username && !u.password) return base;
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return base;
  }
}
