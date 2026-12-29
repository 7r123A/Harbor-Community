const REDACTED = "[REDACTED]";

// Bundle origins only; Harbor's local servers on 127.0.0.1/localhost carry tokens in their URLs.
const BUNDLE_ORIGINS = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"];
// JSON may escape the slashes (`https:\/\/host\/path`).
const NETWORK_URL = /[a-z][a-z0-9+.-]{0,30}:\\?\/\\?\/[^\s"'<>]+/gi;
// A socket address with nothing after the port carries no secret, so it stays readable.
const SOCKET_ADDRESS = /^(?:tcp|udp|tls):\/\/[^/?#@]+$/i;
const FRAME_SUFFIX = /:\d+(?::\d+)?$/;
const HAS_PATH = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/./i;
const RANGE_PREFIX = "content-range: bytes ";

/** A machine's name on a home network or tailnet can identify the user, so reports don't carry it. */
export const PRIVATE_HOST =
  /^(?!localhost$|\[)[^.]+\.?$|\.(?:local|localdomain|lan|home|internal|home\.arpa|fritz\.box|ts\.net)\.?$/i;

type Rule = [RegExp, string | ((match: string, ...groups: string[]) => string)];

function appOrigins(): string[] {
  const own = (globalThis as { location?: { origin?: string } }).location?.origin;
  return own && own !== "null" ? [...BUNDLE_ORIGINS, own.toLowerCase()] : BUNDLE_ORIGINS;
}

const FRAME_BEFORE = /\bat (?:new )?(?:[\w$]+\.)*$/;
const LINE_START_BEFORE = /(?:^|\n)\s*(?:[\w$]+\.)*$/;
const PROPERTY_BEFORE = /\((?:reading|writing) '$|\bproperty '$/;

// Letter-only runs stay readable only as a stack frame name or the property in a TypeError message.
function isCodeName(value: string, offset: number, whole: string): boolean {
  const before = whole.slice(Math.max(0, offset - 48), offset);
  const after = whole.slice(offset + value.length, offset + value.length + 2);
  if (after === " (" && FRAME_BEFORE.test(before)) return true;
  if (after[0] === "@" && LINE_START_BEFORE.test(before)) return true;
  return after[0] === "'" && PROPERTY_BEFORE.test(before);
}

function isIpv6(groups: string[]): boolean {
  if (!groups.every((group) => /^[0-9a-f]{0,4}$/i.test(group))) return false;
  const text = groups.join(":");
  const gap = text.indexOf("::");
  if (gap < 0) return groups.length === 8 && groups.every(Boolean);
  const oneGap = text.lastIndexOf("::") === gap;
  return oneGap && !/^:[^:]|[^:]:$/.test(text) && groups.filter(Boolean).length <= 7;
}

/** Replaces each address in a colon run, so a label before it (`peer:2001:db8::1`) or a colon after it stays. */
function hideIpv6(run: string): string {
  const groups = run.split(":");
  const out: string[] = [];
  for (let at = 0; at < groups.length;) {
    // An address splits into at most 9 groups; fewer than 4 could be a time or a module path.
    let size = Math.min(9, groups.length - at);
    while (size >= 4 && !isIpv6(groups.slice(at, at + size))) size -= 1;
    out.push(size >= 4 ? "<ip>" : groups[at]);
    at += size >= 4 ? size : 1;
  }
  return out.join(":");
}

const NAME_PART = String.raw`[^\\/\s"':;,=<>|()\[\]{}]+`;
const NAME_WORD = `${NAME_PART}(?:'${NAME_PART})*`;

/** Words after a space join the name only if `end` follows them, so `/Users/alex to docs/x` reads as one name. */
function userFolder(root: string, end: string): Rule {
  return [
    new RegExp(`(${root})${NAME_WORD}(?: +${NAME_WORD}){0,4}(${end})`, "gi"),
    (_m, before, after) => `${before}<user>${after}`,
  ];
}

const SECRET_NAME = String.raw`(?:rd|tb|ad|pm|dl|aiSearch|aiGroq|jina|keenable|songIdAi|audd(?:Api)?)Key|tvdbPin|x-[a-z0-9-]{0,40}(?:auth|key|secret|token)[a-z0-9-]{0,40}|auth[_-]?key|api[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token|client[_-]?secret|secret|token|password|passwd|pwd|username`;
// Quoted, these can hold several words or fields, which the unquoted rules would only cut at the first.
const QUOTED_NAME = `${SECRET_NAME}|authorization|cookie`;

// Port of log_privacy.rs `scrub` (shared vectors in tests/fixtures/diagnostic-*.json), plus app frames and code names.
const RULES: Rule[] = [
  // An encoded address, such as `mediaURL=` in a relative request path.
  [/([a-z][a-z0-9+.-]{0,30}%(?:25)*3A(?:%(?:25)*2F){2})[^\s"'<>&]+/gi, `$1${REDACTED}`],
  // The name (`dn`) says what was watched, and trackers carry passkeys.
  [/magnet:\?[^\s"'<>]+/gi, `magnet:?${REDACTED}`],
  [
    /\b(GET|POST|HEAD|PUT|PATCH|DELETE|OPTIONS)\s+\S+(\s+HTTP\/\d(?:\.\d)?)/gi,
    (_m, verb, version) => `${verb} ${REDACTED}${version}`,
  ],
  [
    /\b(authorization|proxy-authorization|cookie|set-cookie|x-[a-z0-9-]{0,40}(?:auth|key|secret|token)[a-z0-9-]{0,40}|api-key|location|referer|path)\s*:\s*[^\r\n]*/gim,
    (m, name) => `${name}: ${/: bearer /i.test(m) ? "Bearer " : ""}${REDACTED}`,
  ],
  [/\b(?:Added|Replaced) cookie[^\r\n]*/gim, `cookie ${REDACTED}`],
  [
    new RegExp(
      String.raw`(${QUOTED_NAME})(["']?\s*[:=]\s*)("(?:\\.|[^"\\\r\n])*"?|'(?:\\.|[^'\\\r\n])*'?)`,
      "gi",
    ),
    (_m, key, sep, value) => `${key}${sep}${value[0]}${REDACTED}${value[0]}`,
  ],
  // The same inside JSON that was stringified again, where a quote is `\"` and one inside the value `\\\"`.
  [
    new RegExp(
      String.raw`(${QUOTED_NAME})(\\"\s*:\s*)\\"(?:[^"\\\r\n]|\\\\(?:\\["\\]|[^"\\]))*(?:\\")?`,
      "gi",
    ),
    (_m, key, sep) => `${key}${sep}\\"${REDACTED}\\"`,
  ],
  [
    new RegExp(String.raw`(${SECRET_NAME})((?:%(?:25)*22)?%(?:25)*3[AD])[^\s"'&]+`, "gi"),
    (_m, key, sep) => `${key}${sep}${REDACTED}`,
  ],
  [/bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, `Bearer ${REDACTED}`],
  [
    /(authorization"?\s*[:=]\s*"?)(bearer\s+|basic\s+)?([^"'\s,;&})]+)/gi,
    (_m, head, scheme) => `${head}${scheme ?? ""}${REDACTED}`,
  ],
  [
    /(harbor\.(?:theme-session|session\.token|auth(?:\.[A-Za-z0-9_.-]+)?))("?\s*[:=]\s*"?)([^"'\s,;&})]+)/gi,
    (_m, key, sep) => `${key}${sep}${REDACTED}`,
  ],
  [
    /("(?:rdKey|tbKey|adKey|pmKey|dlKey|aiSearchKey|aiGroqKey|jinaKey|keenableKey|songIdAiKey|audd(?:Api)?Key|tvdbPin)"\s*:\s*)(?:\{[^{}]*\}|"(?:\\.|[^"\\])*")/gi,
    (_m, head) => head + REDACTED,
  ],
  [
    new RegExp(
      String.raw`(${SECRET_NAME})(\\*["']?\s*[:=]\s*\\*["']?)(?:\\*[^\\"'\s,;&})])+`,
      "gi",
    ),
    (_m, key, sep) => `${key}${sep}${REDACTED}`,
  ],
  [/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}/g, "<email>"],
  // `/Users/` also covers `C:/Users/`; Linux user names have no spaces, so `/home/` needs only the rule below.
  userFolder(String.raw`[A-Za-z]:\\+Users\\+`, String.raw`\\`),
  userFolder("/Users/+", "/"),
  userFolder(String.raw`"(?:[A-Za-z]:[\\/]+Users[\\/]+|/Users/+)`, '"'),
  userFolder(String.raw`'(?:[A-Za-z]:[\\/]+Users[\\/]+|/Users/+)`, "'"),
  [
    /([A-Za-z]:[\\/]+Users[\\/]+|\/Users\/+|\/home\/+)([^\\/\s"']+)/gi,
    (_m, root) => `${root}<user>`,
  ],
  [
    /(^|[\s"'=([,;:]|file:\/\/)((?:\/run)?\/media\/+)[^\\/\s"']+(\/)/gim,
    (_m, before, root, after) => `${before}${root}<user>${after}`,
  ],
  [
    /(^|[\s"'=([,;])(\\{2,4}(?:\?\\{1,2}UNC\\{1,2})?)[^\\/\s"'?.<][^\\/\s"']*(\\)/gim,
    (_m, before, root, after) => `${before}${root}<local>${after}`,
  ],
  // `.home` and `.internal` read as code outside a URL, so only a URL's host is checked for those.
  [
    /\b(?:[a-z0-9_-]{1,63}\.){1,8}(?:local|localdomain|lan|home\.arpa|fritz\.box|ts\.net)(\.?(?:[^\w.(-]|$))/gi,
    (_m, after) => `<local>${after}`,
  ],
  [
    /([A-Za-z]%3A(?:%5C|%2F)+Users(?:%5C|%2F)+|%2FUsers%2F|%2Fhome%2F)((?:(?!%2F|%5C)[^\\/\s"'])+)/gi,
    (_m, root) => `${root}<user>`,
  ],
  [
    /[\w:]+(?:\.\d{1,3}){0,3}/g,
    (value) => {
      if (!value.includes(":") || !/^[\da-f:.]+$/i.test(value)) return value;
      if (!value.includes("::") && value.split(":").length !== 8 && !value.includes(".")) {
        return value;
      }
      try {
        new URL(`http://[${value}]/`);
        return "<ip>";
      } catch {
        return value;
      }
    },
  ],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "<ip>"],
  [/(?<![\w:])\w*(?::\w*){3,}/g, hideIpv6],
  // Base64 (also `_` for base64url) before path segments, so `/` inside a token cannot leave its head.
  [
    /[A-Za-z0-9+/_]{32,}={0,2}/g,
    (value, offset, whole) =>
      /^[A-Za-z]+$/.test(value) && isCodeName(value, Number(offset), String(whole))
        ? value
        : REDACTED,
  ],
  [/(\/)([A-Za-z0-9_+=-]{12,})/g, `$1${REDACTED}`],
  [
    /[A-Za-z0-9_-]{20,}/g,
    (value, offset, whole) => {
      const at = Number(offset);
      const text = String(whole);
      const isRange =
        /^\d+-\d+$/.test(value) &&
        text.slice(Math.max(0, at - RANGE_PREFIX.length), at).toLowerCase() === RANGE_PREFIX;
      if (isRange) return value;
      return !/\d/.test(value) && isCodeName(value, at, text) ? value : REDACTED;
    },
  ],
];

/** No app file needs a %-escape, so an escaped path is cut too: it could spell `/api-proxy/` another way. */
function isAppFile(pathname: string): boolean {
  return !/[%()]|:\/\/|\/api-proxy[/;\\]/i.test(pathname);
}

/** Length of `raw` without the closing bracket or escaped quote around it; brackets inside the address stay in it. */
function urlLength(raw: string): number {
  let tail = raw.length;
  while (")]}\\,;:.!?".includes(raw[tail - 1])) tail -= 1;
  let open = 0;
  for (let at = 0; at < raw.length; at += 1) {
    if (raw[at] === "(") open += 1;
    else if (raw[at] === ")") open -= 1;
    if (at >= tail && (open < 0 || raw[at] === "\\")) return at;
  }
  return raw.length;
}

function scrubUrl(raw: string, origins: readonly string[]): { text: string; kept: boolean } {
  const suffix = FRAME_SUFFIX.exec(raw);
  const frame = suffix && HAS_PATH.test(raw.slice(0, suffix.index)) ? suffix[0] : "";
  const url = frame ? raw.slice(0, -frame.length) : raw;
  try {
    const parsed = new URL(url);
    const origin =
      parsed.protocol === "tauri:" ? `tauri://${parsed.host}` : parsed.origin.toLowerCase();
    // safeFetch's web proxy puts a third-party host and its path (tokens included) under the app origin.
    if (origins.includes(origin) && isAppFile(parsed.pathname))
      return { text: `${origin}${parsed.pathname}${frame}`, kept: true };
    if (!parsed.host) return { text: REDACTED, kept: false };
    const host = PRIVATE_HOST.test(parsed.hostname)
      ? `<local>${parsed.port && `:${parsed.port}`}`
      : parsed.host;
    const path = SOCKET_ADDRESS.test(url) ? "" : `/${REDACTED}`;
    return { text: `${parsed.protocol}//${host}${path}`, kept: false };
  } catch {
    return { text: REDACTED, kept: false };
  }
}

function maskUrls(text: string): { text: string; kept: string[] } {
  const origins = appOrigins();
  const kept: string[] = [];
  const out = text.replace(NETWORK_URL, (match) => {
    // The user-folder rules below cover local files.
    if (/^file:/i.test(match)) return match;
    const end = urlLength(match);
    const after = match.slice(end);
    const url = scrubUrl(match.slice(0, end).replaceAll("\\/", "/"), origins);
    if (!url.kept) return url.text + after;
    kept.push(url.text);
    return `\uE000${kept.length - 1}\uE001${after}`;
  });
  return { text: out, kept };
}

/** Longest first, so a shorter secret inside a longer one cannot split it and leave its tail. */
export function sortSecrets(values: Iterable<string>): string[] {
  return [...new Set(values)]
    .filter((value) => value.length >= 8)
    .sort((a, b) => b.length - a.length);
}

export function scrubText(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join(REDACTED);
  }
  const { text: masked, kept } = maskUrls(out);
  out = masked;
  for (const [pattern, replacement] of RULES) {
    out = out.replace(pattern, replacement as (substring: string, ...args: string[]) => string);
  }
  return out.replace(/\uE000(\d+)\uE001/g, (_m, index) => kept[Number(index)] ?? REDACTED);
}
