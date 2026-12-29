import { activeScopedProfileId } from "./active-profile-id";
import { addonConfigurationKey } from "./addon-configuration-key";
import { addonBaseUrl } from "./addon-url";

export type AddonFailureCode =
  | "blocked"
  | "timeout"
  | "http"
  | `http:${number}`
  | "unreachable"
  | "suspended"
  | "invalid";

type Resource = "catalog" | "meta" | "stream";
type Issues = Partial<Record<Resource, AddonFailureCode>>;

// Keep only local, session-scoped reasons. Transport URLs may contain credentials.
const issues = new Map<string, Issues>();
const listeners = new Set<() => void>();

export function addonIssueKey(transport: string): string | undefined {
  if (!/^https?:\/\//i.test(transport)) return;
  try {
    return `${activeScopedProfileId()}:${addonConfigurationKey(addonBaseUrl(transport))}`;
  } catch {
    return;
  }
}

export function addonIssues(key: string | undefined): Issues | undefined {
  return key ? issues.get(key) : undefined;
}

export function subscribeAddonIssues(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function recordAddonResult(
  key: string | undefined,
  resource: Resource,
  failure?: AddonFailureCode,
) {
  if (!key) return;
  const current = issues.get(key);
  if (current?.[resource] === failure) return;
  const next = { ...current };
  if (failure) next[resource] = failure;
  else delete next[resource];
  issues.delete(key);
  if (Object.keys(next).length) issues.set(key, next);
  if (issues.size > 128) issues.delete(issues.keys().next().value!);
  for (const notify of listeners) notify();
}

const NOTICE_LIMIT = 24_000;
const suspended = /this service has been suspended/i;

// Don't wait for a whole error page before reporting a known HTTP failure.
async function errorReason(response: Response): Promise<AddonFailureCode> {
  const status = `http:${response.status}` as const;
  const reader = response.body?.getReader();
  if (!reader) return status;
  const cancel = () => void reader.cancel().catch(() => {});
  const timer = setTimeout(cancel, 500);
  try {
    const decoder = new TextDecoder();
    let prefix = "";
    while (prefix.length < NOTICE_LIMIT) {
      const { value, done } = await reader.read();
      if (done) break;
      prefix += decoder.decode(value.subarray(0, NOTICE_LIMIT - prefix.length));
      if (suspended.test(prefix)) return "suspended";
    }
  } catch {
    // The status is still useful when the error page was cut short.
  } finally {
    clearTimeout(timer);
    cancel();
  }
  return status;
}

export type AddonReply =
  | { data: unknown; failure?: never }
  | { failure: AddonFailureCode; data?: never };

// Some hosts return HTML with HTTP 200 and even a JSON content type. Only
// inspect malformed responses so a notice quoted in a real title is harmless.
export async function readAddonJson(response: Response): Promise<AddonReply> {
  if (!response.ok) return { failure: await errorReason(response) };
  const text = response.body ? await response.text() : undefined;
  try {
    return { data: text === undefined ? await response.json() : JSON.parse(text) };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return {
      failure: text && suspended.test(text.slice(0, NOTICE_LIMIT)) ? "suspended" : "invalid",
    };
  }
}

export function addonFailureLabel(t: (key: string) => string, code: AddonFailureCode): string {
  if (code === "suspended") return t("Service suspended");
  if (code === "invalid") return t("Invalid add-on response");
  if (code === "blocked") return t("blocked by the network policy");
  if (code === "timeout") return t("timed out");
  if (code === "unreachable") return t("couldn't be reached");
  const status = code.slice(5);
  const reason =
    status === "401" || status === "403"
      ? t("Access denied")
      : status === "429"
        ? t("Too many requests")
        : t("returned an error");
  return status ? `${reason} (HTTP ${status})` : reason;
}
