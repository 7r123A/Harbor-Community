import { invoke } from "@tauri-apps/api/core";
import { fetch as tauriFetchImpl } from "@tauri-apps/plugin-http";
import { TrackerBlockedError, isBlockedUrl, noteBlocked } from "./privacy/blocklist";
import { bridgeOutcome, recordBridge } from "./fetch-bridge-stats";
import {
  allowDirectHost,
  classifyDirectFailure,
  clearDirectFailures,
  directHostAllowsSensitive,
  directHostForRequest,
  noteDirectFailure,
} from "./direct-host-policy";
import { hasSensitiveRequestHeaders, shouldFallbackToPluginHttp } from "./fetch-fallback-policy";
import { isLocalNetworkUrl } from "./local-network";
import {
  isSafeProviderSubtitleUrl,
  SUBTITLE_PUBLIC_NETWORK_HEADER,
} from "./subtitles/provider-url";

const SUBTITLE_CREDENTIAL_HEADER = "x-harbor-subtitle-credential";

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

declare global {
  interface Window {
    __harborFetchCounts?: BridgeCounts;
  }
}

type BridgeKind = "direct" | "directFail" | "harborFetch" | "pluginHttp";

type BridgeCounts = {
  total: Record<BridgeKind, number>;
  byHost: Record<string, number>;
};

const bridgeCounts: BridgeCounts = {
  total: { direct: 0, directFail: 0, harborFetch: 0, pluginHttp: 0 },
  byHost: {},
};
if (typeof window !== "undefined") window.__harborFetchCounts = bridgeCounts;

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function countCrossing(kind: BridgeKind, url: string): void {
  bridgeCounts.total[kind] += 1;
  let host = "other";
  try {
    host = new URL(String(url)).hostname;
  } catch {}
  const key = `${kind}:${host}`;
  bridgeCounts.byHost[key] = (bridgeCounts.byHost[key] ?? 0) + 1;
}

// Torrentio sits behind Cloudflare that blocks datacenter IPs, so on web it
// MUST be fetched directly from the browser's residential IP (it sets CORS, so it
// works) — proxying it through the VPS gets 403'd. EVERYTHING ELSE routes through the
// VPS /api-proxy: it's required for addons that send no CORS header at all (OpenSubtitles)
// and for the CORS-less debrid REST APIs, and it's fine for the rest (Cinemeta, Comet).
const DIRECT_HOSTS = new Set(["torrentio.strem.fun"]);

const PROXY_HOSTS = new Set([
  "jikanfortheweebs.midnightignite.me",
  "mcp-api.op.gg",
  "v3-cinemeta.strem.io",
  "opensubtitles-v3.strem.io",
  "opensubtitles.strem.io",
  "opensubtitles.stremio.homes",
  "api.torbox.app",
  "api.real-debrid.com",
  "api.alldebrid.com",
  "debrid-link.com",
  "www.premiumize.me",
  "de1.api.radio-browser.info",
  "fi1.api.radio-browser.info",
  "openlibrary.org",
  "covers.openlibrary.org",
  "graphql.anilist.co",
  "graphql.imdb.com",
  "api.graphql.imdb.com",
  "www.googleapis.com",
  "www.wikidata.org",
  "api.deepseek.com",
  "api.deezer.com",
  "api.igdb.com",
  "api.nexusmods.com",
  "api.steampowered.com",
  "images.igdb.com",
  "store.steampowered.com",
  "steamcommunity.com",
  "www.speedrun.com",
  "partner.steamgames.com",
  "help.steampowered.com",
  "worldofwarcraft.blizzard.com",
  "api.warframe.com",
  "www.youtube.com",
  "www.pcgamingwiki.com",
  "kick.com",
  "prosettings.net",
  "cdn.cloudflare.steamstatic.com",
]);
const DEV_PROXY_HOSTS = new Set([
  "mcp-api.op.gg",
  "worldofwarcraft.blizzard.com",
  "api.warframe.com",
  "www.youtube.com",
  "www.pcgamingwiki.com",
  "kick.com",
  "prosettings.net",
  "api.steampowered.com",
  "api.nexusmods.com",
  "store.steampowered.com",
  "steamcommunity.com",
  "www.speedrun.com",
  "partner.steamgames.com",
  "help.steampowered.com",
  "graphql.anilist.co",
  "graphql.imdb.com",
  "api.graphql.imdb.com",
  "openlibrary.org",
  "covers.openlibrary.org",
  "www.googleapis.com",
  "www.wikidata.org",
  "api.deepseek.com",
]);

const PROXY_SUFFIXES = [
  ".elfhosted.com",
  ".strem.fun",
  ".strem.io",
  ".stremio.homes",
  ".baby-beamup.club",
  ".workers.dev",
  ".debridio.com",
  ".code.run",
  ".fly.dev",
  ".onrender.com",
  ".vercel.app",
  ".netlify.app",
  ".railway.app",
  ".deno.dev",
  ".dzcdn.net",
];

function isCancellation(e: unknown): boolean {
  const err = e as { name?: string; message?: string } | undefined;
  if (err?.name === "AbortError" || err?.name === "TimeoutError") return true;
  return /request cancell?ed/i.test(err?.message ?? "");
}

let proxyOriginCache: boolean | null = null;
function webProxyAvailable(): boolean {
  if (proxyOriginCache !== null) return proxyOriginCache;
  try {
    proxyOriginCache = /(^|\.)harbor\.site$/i.test(window.location.hostname);
  } catch {
    proxyOriginCache = false;
  }
  return proxyOriginCache;
}

function rewriteForWeb(url: string, init?: RequestInit): { url: string; init?: RequestInit } {
  if (isTauri) return { url, init };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { url, init };
  }
  if (DIRECT_HOSTS.has(parsed.hostname)) return { url, init };
  const proxiable =
    PROXY_HOSTS.has(parsed.hostname) || PROXY_SUFFIXES.some((s) => parsed.hostname.endsWith(s));
  if (!proxiable) return { url, init };
  const localDev = /^(?:localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
  const isHarborStremio = /(^|\.)harborstremio\.com$/i.test(window.location.hostname);
  const isImdbGraphql =
    parsed.hostname === "api.graphql.imdb.com" || parsed.hostname === "graphql.imdb.com";
  const proxyAllowed =
    webProxyAvailable() ||
    (localDev && DEV_PROXY_HOSTS.has(parsed.hostname)) ||
    (isHarborStremio && isImdbGraphql);
  if (!proxyAllowed) return { url, init };

  const proxied = `/api-proxy/${parsed.hostname}${parsed.pathname}${parsed.search}`;
  if (!init?.headers) return { url: proxied, init };
  const out = new Headers(init.headers as HeadersInit);
  const auth = out.get("authorization");
  if (auth && !localDev) {
    out.delete("authorization");
    out.set("x-harbor-auth", auth);
  }
  return { url: proxied, init: { ...init, headers: out } };
}

type HarborFetchResponse = {
  status: number;
  ok: boolean;
  body: string;
  contentType: string | null;
  headers?: Record<string, string>;
  url?: string;
};

export const FINAL_URL_HEADER = "x-harbor-final-url";

export { allowDirectHost };

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  // Every image crosses the native bridge through here, so this runs while rows are
  // scrolling into view. Uint8Array.from with a callback pays an iterator step and a JS
  // call per byte; writing straight into the buffer does the same work far cheaper.
  const size = binary.length;
  // Backed by a concrete ArrayBuffer so the result stays usable as a Response body.
  const bytes = new Uint8Array(new ArrayBuffer(size));
  for (let i = 0; i < size; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function invokeHarborFetch(
  input: string,
  init?: RequestInit,
  responseType?: "base64",
  timeoutMs = 30000,
  maxResponseBytes?: number,
  allowLocalNetwork = false,
  allowImageChallenge = false,
): Promise<HarborFetchResponse> {
  countCrossing("harborFetch", input);
  const headers: Record<string, string> = {};
  let credentialHandle: string | undefined;
  let publicNetworkOnly = false;
  if (init?.headers) {
    const h = new Headers(init.headers as HeadersInit);
    h.forEach((v, k) => {
      if (k.toLowerCase() === SUBTITLE_CREDENTIAL_HEADER) {
        credentialHandle = v;
        return;
      }
      if (k.toLowerCase() === SUBTITLE_PUBLIC_NETWORK_HEADER.toLowerCase()) {
        publicNetworkOnly = v === "1" || v.toLowerCase() === "true";
        return;
      }
      headers[k] = v;
    });
  }
  let binaryBody =
    init?.body instanceof ArrayBuffer
      ? new Uint8Array(init.body)
      : ArrayBuffer.isView(init?.body)
        ? new Uint8Array(init.body.buffer, init.body.byteOffset, init.body.byteLength)
        : undefined;
  if (!binaryBody && typeof FormData !== "undefined" && init?.body instanceof FormData) {
    try {
      const dummy = new Response(init.body);
      const ct = dummy.headers.get("content-type");
      if (ct && !headers["content-type"] && !headers["Content-Type"]) {
        headers["content-type"] = ct;
      }
      const buf = await dummy.arrayBuffer();
      binaryBody = new Uint8Array(buf);
    } catch (e) {
      console.warn("[safeFetch] failed to encode FormData body", e);
    }
  }
  const body =
    typeof init?.body === "string"
      ? init.body
      : init?.body instanceof URLSearchParams
        ? init.body.toString()
        : init?.body && !binaryBody
          ? JSON.stringify(init.body)
          : undefined;
  const started = Date.now();
  const request = invoke<HarborFetchResponse>("harbor_fetch", {
    args: {
      url: input,
      method: init?.method ?? "GET",
      headers,
      body,
      bodyBase64: binaryBody ? bytesToBase64(binaryBody) : undefined,
      timeoutMs: 30000,
      ...(timeoutMs === 30000 ? {} : { timeoutMs }),
      responseType,
      maxResponseBytes,
      credentialHandle,
      publicNetworkOnly,
      allowLocalNetwork,
      allowImageChallenge,
      followRedirects:
        init?.redirect === "manual" || init?.redirect === "error" ? false : undefined,
    },
  });
  return request.then(
    (resp) => {
      recordBridge("harborFetch", input, Date.now() - started, "ok");
      return resp;
    },
    (error: unknown) => {
      recordBridge("harborFetch", input, Date.now() - started, bridgeOutcome(error));
      throw error;
    },
  );
}

async function tauriHarborFetch(
  input: string,
  init?: RequestInit,
  responseType?: "base64",
  timeoutMs = 30000,
  maxResponseBytes?: number,
  allowLocalNetwork = false,
  allowImageChallenge = false,
): Promise<Response> {
  const resp = await invokeHarborFetch(
    input,
    init,
    responseType,
    timeoutMs,
    maxResponseBytes,
    allowLocalNetwork,
    allowImageChallenge,
  );
  const responseHeaders = new Headers(
    resp.headers ?? (resp.contentType ? { "content-type": resp.contentType } : {}),
  );
  if (resp.url) responseHeaders.set(FINAL_URL_HEADER, resp.url);
  const bodyless = init?.method?.toUpperCase() === "HEAD" || [204, 205, 304].includes(resp.status);
  const body = bodyless ? null : responseType === "base64" ? base64ToBytes(resp.body) : resp.body;
  return new Response(body, {
    status: resp.status,
    headers: responseHeaders,
  });
}

export type Base64FetchResult = {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  body: string;
  url?: string;
};

export function safeFetchBase64(
  target: string,
  init: RequestInit | undefined,
  timeoutMs = 30000,
  maxResponseBytes?: number,
): Promise<Base64FetchResult> | null {
  if (!isTauri) return null;
  const policyHeaders = new Headers(init?.headers as HeadersInit | undefined);
  if (
    policyHeaders.get(SUBTITLE_PUBLIC_NETWORK_HEADER) === "1" &&
    !isSafeProviderSubtitleUrl(target)
  ) {
    return Promise.reject(new TypeError("blocked non-public provider subtitle target"));
  }
  if (isBlockedUrl(target)) {
    noteBlocked();
    return Promise.reject(new TrackerBlockedError(new URL(target).hostname));
  }
  const raw = invokeHarborFetch(target, init, "base64", timeoutMs, maxResponseBytes).then(
    (resp) => ({
      status: resp.status,
      ok: resp.ok,
      headers: resp.headers ?? (resp.contentType ? { "content-type": resp.contentType } : {}),
      body: resp.body,
      url: resp.url,
    }),
  );
  return withDeadline(raw, init?.signal, timeoutMs + 5_000);
}

function isIdempotent(method: string | undefined): boolean {
  const m = (method ?? "GET").toUpperCase();
  return m === "GET" || m === "HEAD" || m === "OPTIONS";
}

// The Tauri http plugin rejects an aborted request with a plain Error("Request cancelled").
// Normalize it to a standard AbortError so callers (and the global rejection handler) treat
// a cancel as the benign abort it is instead of surfacing the app-wide error screen.
function normalizeAbort(p: Promise<Response>): Promise<Response> {
  return p.catch((e: unknown) => {
    const msg = (e as { message?: string } | undefined)?.message ?? "";
    if (/request cancell?ed/i.test(msg)) throw new DOMException("Aborted", "AbortError");
    throw e;
  });
}

function pluginHttpFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = urlOf(input);
  countCrossing("pluginHttp", url);
  const started = Date.now();
  return normalizeAbort(tauriFetchImpl(input, init) as Promise<Response>).then(
    (res) => {
      recordBridge("pluginHttp", url, Date.now() - started, "ok");
      return res;
    },
    (error: unknown) => {
      recordBridge("pluginHttp", url, Date.now() - started, bridgeOutcome(error));
      throw error;
    },
  );
}

async function materializeRequest(
  input: Request,
  init?: RequestInit,
): Promise<{ url: string; init: RequestInit }> {
  const request = new Request(input, init);
  const method = request.method.toUpperCase();
  const body =
    method !== "GET" && method !== "HEAD" && request.body ? await request.arrayBuffer() : undefined;
  return {
    url: request.url,
    init: {
      method: request.method,
      headers: new Headers(request.headers),
      body,
      signal: request.signal,
      cache: request.cache,
      credentials: request.credentials,
      integrity: request.integrity,
      keepalive: request.keepalive,
      mode: request.mode,
      redirect: request.redirect,
      referrer: request.referrer,
      referrerPolicy: request.referrerPolicy,
    },
  };
}

const HARBOR_FETCH_DEADLINE_MS = 35000;

function withDeadline<T>(
  p: Promise<T>,
  signal?: AbortSignal | null,
  deadlineMs = HARBOR_FETCH_DEADLINE_MS,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanups: Array<() => void> = [];
    const finish = (run: () => void) => {
      if (settled) return;
      settled = true;
      for (const c of cleanups) c();
      run();
    };
    const timer = setTimeout(
      () =>
        finish(() => reject(new DOMException("harbor_fetch exceeded deadline", "TimeoutError"))),
      deadlineMs,
    );
    cleanups.push(() => clearTimeout(timer));
    if (signal) {
      const onAbort = () => finish(() => reject(new DOMException("Aborted", "AbortError")));
      signal.addEventListener("abort", onAbort);
      cleanups.push(() => signal.removeEventListener("abort", onAbort));
    }
    p.then(
      (v) => finish(() => resolve(v)),
      (e) => finish(() => reject(e)),
    );
  });
}

const DIRECT_ATTEMPT_MS = 12000;
// For a body that never stalls but never ends either. Callers such as the Simkl queue wait for one
// request before they send the next.
const DIRECT_TOTAL_MS = 300000;

/** Reads the body before handing the response over, as the native bridge does, so that a connection
 *  that stalls or breaks after the headers still counts as a failed attempt. */
async function wholeResponse(res: Response, received: () => void): Promise<Response> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  for (;;) {
    received();
    const part = await reader?.read();
    if (!part || part.done) break;
    chunks.push(part.value);
    size += part.value.length;
  }
  // Not a Blob: WebViews read its bytes back from another process, for every small API answer.
  let body: Uint8Array<ArrayBuffer> | null = chunks[0] ?? null;
  if (chunks.length > 1) {
    body = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      body.set(chunk, at);
      at += chunk.length;
    }
  }
  const { status, statusText } = res;
  const headers = new Headers(res.headers);
  // A response that is put together here has no url of its own.
  if (res.url) headers.set(FINAL_URL_HEADER, res.url);
  return new Response(body, { status, statusText, headers });
}

/** Cloudflare's page for a client it does not let through, in place of an answer from the API. */
function isBlockPage(res: Response): boolean {
  return res.status === 403 && /text\/html/i.test(res.headers.get("content-type") ?? "");
}

function directAttempt(
  host: string,
  input: string,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<Response> {
  const credentialed = directHostAllowsSensitive(host);
  const controller = new AbortController();
  const caller = init?.signal;
  const started = Date.now();
  let lastPart = started;
  let timedOut = false;
  let endless = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const received = () => {
    if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
    lastPart = Date.now();
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        timedOut = true;
        controller.abort();
      },
      Math.min(DIRECT_ATTEMPT_MS, timeoutMs),
    );
  };
  const total = setTimeout(() => {
    endless = true;
    controller.abort();
  }, DIRECT_TOTAL_MS);
  const relay = () => controller.abort();
  caller?.addEventListener("abort", relay);
  const release = () => {
    clearTimeout(timer);
    clearTimeout(total);
    caller?.removeEventListener("abort", relay);
  };
  // A credentialed API call (Simkl) must not carry cookies or follow a redirect that could
  // replay the request or forward its headers to another origin.
  const directInit: RequestInit = credentialed
    ? { ...init, credentials: "omit", redirect: "error", signal: controller.signal }
    : { ...init, signal: controller.signal };
  // A stuck WebView may not answer the abort either.
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () =>
      reject(new DOMException("Aborted", "AbortError")),
    );
  });
  received();
  const attempt = Promise.race([
    fetch(input, directInit).then((res) => wholeResponse(res, received)),
    aborted,
  ]);
  return attempt.then(
    (res) => {
      release();
      recordBridge("direct", input, Date.now() - started, "ok");
      clearDirectFailures(host);
      return res;
    },
    (error: unknown) => {
      release();
      if (endless && !caller?.aborted) {
        recordBridge("direct", input, Date.now() - started, "timeout");
        throw new DOMException(`direct host ${host} never finished its answer`, "TimeoutError");
      }
      const verdict = classifyDirectFailure({
        callerAborted: caller?.aborted === true,
        timedOut,
        cancelled: isCancellation(error),
        idempotent: isIdempotent(init?.method),
      });
      recordBridge("direct", input, Date.now() - started, verdict.outcome);
      if (verdict.action === "rethrow") {
        if (caller?.aborted) throw new DOMException("Aborted", "AbortError");
        throw error;
      }
      if (verdict.demote) noteDirectFailure(host);
      // Callers read an AbortError as their own cancel, and this one was not.
      const failure = timedOut
        ? new DOMException(`direct host ${host} exceeded its attempt budget`, "TimeoutError")
        : error;
      if (verdict.action === "giveUp") throw failure;
      // A mutated request may already have reached the API before the WebView fetch
      // rejected (for example when only the CORS response check failed); never replay it
      // through the native bridge.
      if (credentialed && !isIdempotent(init?.method)) throw failure;
      countCrossing("directFail", input);
      const left = Math.max(5_000, timeoutMs + 5_000 - (Date.now() - lastPart));
      const native = tauriHarborFetch(
        input,
        credentialed ? { ...init, redirect: "error" } : init,
        undefined,
        Math.min(timeoutMs, left),
      ).then(
        (res) => {
          if (!credentialed || !isBlockPage(res)) return res;
          clearDirectFailures(host);
          throw failure;
        },
        (nativeError: unknown) => {
          // Neither way got through, so it is the connection and not the WebView.
          clearDirectFailures(host);
          throw nativeError;
        },
      );
      return withDeadline(native, caller, left);
    },
  );
}

function credentialedDirectHost(input: string): string | null {
  try {
    const host = new URL(input).hostname;
    return directHostAllowsSensitive(host) ? host : null;
  } catch {
    return null;
  }
}

function tauriStringFetch(input: string, init?: RequestInit, timeoutMs = 30000): Promise<Response> {
  if (init?.signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  const directHost = directHostForRequest(input, init?.headers);
  if (directHost) {
    countCrossing("direct", input);
    return directAttempt(directHost, input, init, timeoutMs);
  }
  const deadlineMs = timeoutMs + 5_000;
  // A demoted (or otherwise not direct) credentialed API call keeps redirects refused on the
  // native bridge too, and plugin-http may not step around that policy.
  const lockedHost = credentialedDirectHost(input);
  if (lockedHost) {
    const nativeInit = { ...init, redirect: "error" as const };
    return withDeadline(
      tauriHarborFetch(input, nativeInit, undefined, timeoutMs),
      init?.signal,
      deadlineMs,
    ).then((res) => {
      if (!isBlockPage(res)) return res;
      // The native way is shut, so demoting the host only cut off the one that works. The block
      // comes before the API, so even a write has not reached it yet.
      clearDirectFailures(lockedHost);
      if (init?.signal?.aborted || !directHostForRequest(input, init?.headers)) return res;
      countCrossing("direct", input);
      return directAttempt(lockedHost, input, init, timeoutMs);
    });
  }
  const exec = isIdempotent(init?.method)
    ? tauriHarborFetch(input, init, undefined, timeoutMs).catch((e: unknown) => {
        if (init?.signal?.aborted || isCancellation(e)) throw e;
        if (!shouldFallbackToPluginHttp(e, init)) throw e;
        return pluginHttpFetch(input, init);
      })
    : tauriHarborFetch(input, init, undefined, timeoutMs);
  return withDeadline(exec, init?.signal, deadlineMs);
}

function webStringFetch(input: string, init?: RequestInit): Promise<Response> {
  const rewritten = rewriteForWeb(input, init);
  return fetch(rewritten.url, rewritten.init);
}

function safeFetchInternal(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs = 30000,
): Promise<Response> {
  const target = urlOf(input);
  if (isBlockedUrl(target)) {
    noteBlocked();
    let host = target;
    try {
      host = new URL(target).hostname;
    } catch {}
    return Promise.reject(new TrackerBlockedError(host));
  }
  if (isTauri) {
    if (typeof input === "string") return tauriStringFetch(input, init, timeoutMs);
    if (input instanceof URL) return tauriStringFetch(input.href, init, timeoutMs);
    return materializeRequest(input, init).then((request) =>
      tauriStringFetch(request.url, request.init, timeoutMs),
    );
  }
  if (typeof input === "string") return webStringFetch(input, init);
  if (input instanceof URL) return webStringFetch(input.href, init);
  return materializeRequest(input, init).then((request) =>
    webStringFetch(request.url, request.init),
  );
}

export const safeFetch: typeof fetch = (input, init) => safeFetchInternal(input, init);

/** Same policy and bridge as safeFetch, with a caller-owned native deadline. A direct request counts
 *  it from the last part of the answer that came in. */
export function safeFetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<Response> {
  return safeFetchInternal(input, init, timeoutMs);
}

export function safeFetchLocal(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs = 30000,
): Promise<Response> {
  const target = urlOf(input);
  if (isBlockedUrl(target)) {
    noteBlocked();
    let host = target;
    try {
      host = new URL(target).hostname;
    } catch {}
    return Promise.reject(new TrackerBlockedError(host));
  }
  if (isTauri) {
    // Only a request that itself targets the local network may reach it; a public host can't redirect inside.
    const local = isLocalNetworkUrl(target);
    const fetchPart =
      typeof input === "string"
        ? tauriHarborFetch(input, init, undefined, timeoutMs, undefined, local)
        : input instanceof URL
          ? tauriHarborFetch(input.href, init, undefined, timeoutMs, undefined, local)
          : materializeRequest(input, init).then((request) =>
              tauriHarborFetch(request.url, request.init, undefined, timeoutMs, undefined, local),
            );
    return withDeadline(fetchPart, init?.signal, timeoutMs + 5_000);
  }
  if (typeof input === "string") return webStringFetch(input, init);
  if (input instanceof URL) return webStringFetch(input.href, init);
  return materializeRequest(input, init).then((request) =>
    webStringFetch(request.url, request.init),
  );
}

export const safeFetchStream: typeof fetch = (input, init) => {
  const target = typeof input === "string" ? input : input instanceof URL ? input.href : null;
  if (target && isBlockedUrl(target)) {
    noteBlocked();
    return Promise.reject(new TrackerBlockedError(new URL(target).hostname));
  }
  if (isTauri) {
    const url = urlOf(input);
    const credentialed =
      hasSensitiveRequestHeaders(init?.headers) ||
      (input instanceof Request && hasSensitiveRequestHeaders(input.headers));
    if (credentialed && !/^https:/i.test(url)) {
      return Promise.reject(new TypeError("credentialed stream requests must use HTTPS"));
    }
    // harbor_fetch cannot stream, so credentials ride plugin-http with redirects off and never over plain HTTP.
    const controller = new AbortController();
    const caller = init?.signal;
    const relay = () => controller.abort();
    if (caller?.aborted) controller.abort();
    else caller?.addEventListener("abort", relay, { once: true });
    const pluginInit = {
      ...init,
      signal: controller.signal,
      ...(credentialed ? { maxRedirections: 0 } : {}),
    };
    return withDeadline(pluginHttpFetch(input, pluginInit), caller).then(
      (res) => {
        caller?.removeEventListener("abort", relay);
        return res;
      },
      (error: unknown) => {
        caller?.removeEventListener("abort", relay);
        controller.abort();
        throw error;
      },
    );
  }
  if (typeof input === "string") {
    const rewritten = rewriteForWeb(input, init);
    return fetch(rewritten.url, rewritten.init);
  }
  return fetch(input, init);
};

export function safeFetchBytes(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs = 30000,
  maxResponseBytes?: number,
  allowLocalNetwork = false,
  allowImageChallenge = false,
): Promise<Response> {
  const target = typeof input === "string" ? input : input instanceof URL ? input.href : null;
  const policyHeaders = new Headers(init?.headers as HeadersInit | undefined);
  const publicNetworkOnly = policyHeaders.get(SUBTITLE_PUBLIC_NETWORK_HEADER) === "1";
  policyHeaders.delete(SUBTITLE_PUBLIC_NETWORK_HEADER);
  const cleanInit = init
    ? {
        ...init,
        headers: policyHeaders,
      }
    : undefined;
  if (publicNetworkOnly && (!target || !isSafeProviderSubtitleUrl(target))) {
    return Promise.reject(new TypeError("blocked non-public provider subtitle target"));
  }
  if (!isTauri || !target) {
    let redirect = cleanInit?.redirect;
    if (
      publicNetworkOnly &&
      (hasSensitiveRequestHeaders(cleanInit?.headers) || /[?&]api_key=/iu.test(target ?? ""))
    ) {
      redirect = "error";
    }
    return safeFetch(input, cleanInit ? { ...cleanInit, redirect } : cleanInit);
  }
  if (isBlockedUrl(target)) {
    noteBlocked();
    return Promise.reject(new TrackerBlockedError(new URL(target).hostname));
  }
  return withDeadline(
    tauriHarborFetch(
      target,
      cleanInit,
      "base64",
      timeoutMs,
      maxResponseBytes,
      allowLocalNetwork,
      allowImageChallenge,
    ),
    init?.signal,
    timeoutMs + (allowImageChallenge ? 110_000 : 5_000),
  );
}
