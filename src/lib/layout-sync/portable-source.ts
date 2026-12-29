import { assertSafeUrl } from "@/lib/manga/plugins/host-http";
import { hasUrlSecrets } from "@/lib/iptv/url-credentials";
import { portableImage } from "./portable-image";

/** Source definitions can trigger requests as soon as they reach another device. */
export function portableSourceUrl(url: string): boolean {
  try {
    return !!portableImage(url) && !url.includes("#") && !!assertSafeUrl(url);
  } catch {
    return false;
  }
}

export function portableSourcePath(path: string): boolean {
  if (path !== path.trim() || hasUrlSecrets(path) || /^[a-z]+:|^[/\\]{2}|[\\#]/i.test(path))
    return false;
  const query = path.indexOf("?");
  if (query < 0) return true;
  for (const name of new URLSearchParams(path.slice(query + 1)).keys()) {
    if (/token|key|auth|pass|secret|sign|session/i.test(name)) return false;
  }
  return true;
}
