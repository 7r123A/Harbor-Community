import { Loader2, Server } from "lucide-react";
import { Play } from "@/components/icons/play-filled";
import { MediaServerBrand } from "@/components/media-server-brand";
import { MediaServerVersionBadges } from "@/components/media-server-version-badges";
import { useT } from "@/lib/i18n";
import type { MediaServerHealth } from "@/lib/media-server/health";
import type { MediaServerConnection, PlayableCopy } from "@/lib/media-server/types";

export function HomeServerStreamList({
  copies,
  connections,
  health,
  busyKey,
  onPlay,
}: {
  copies: PlayableCopy[];
  connections: MediaServerConnection[];
  health: Record<string, MediaServerHealth>;
  busyKey: string | null;
  onPlay: (copy: PlayableCopy) => void;
}) {
  const t = useT();
  if (copies.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-subtle">
        {copies.length > 1
          ? t("{n} versions on home servers", { n: copies.length })
          : t("Home servers")}
      </span>
      {copies.map((copy) => {
        const connection = connections.find((entry) => entry.id === copy.connectionId);
        const status = copy.connectionId ? (health[copy.connectionId] ?? "checking") : "inactive";
        const unavailable = !connection || !connection.enabled || status !== "active";
        const busy = busyKey === copy.key;
        const statusLabel =
          !connection || !connection.enabled
            ? t("Server unavailable")
            : status === "checking"
              ? t("Checking…")
              : status === "inactive"
                ? t("Offline")
                : null;
        return (
          <button
            key={copy.key}
            type="button"
            disabled={unavailable || busy}
            onClick={() => onPlay(copy)}
            aria-label={
              unavailable ? `${copy.label} — ${statusLabel ?? t("Server unavailable")}` : copy.label
            }
            className="group flex items-center gap-4 rounded-2xl border border-accent/40 bg-accent/10 px-5 py-4 text-start transition-colors enabled:hover:bg-accent/15 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent/20 text-accent">
              {connection ? (
                <MediaServerBrand provider={connection.provider} name={connection.name} compact />
              ) : (
                <Server size={19} strokeWidth={2} />
              )}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-[14.5px] font-semibold text-ink" title={copy.label}>
                {copy.label}
              </span>
              <span className="flex flex-wrap items-center gap-2 text-[10.5px] font-semibold text-ink-muted">
                {connection && <span className="max-w-40 truncate">{connection.name}</span>}
                {statusLabel && (
                  <span className="rounded bg-canvas px-1.5 py-0.5 text-[9.5px] uppercase tracking-wide">
                    {statusLabel}
                  </span>
                )}
                <MediaServerVersionBadges version={copy.version} filename={copy.label} />
              </span>
            </span>
            <span className="flex h-10 shrink-0 items-center gap-2 rounded-full bg-accent px-4 text-[13.5px] font-semibold text-canvas transition-opacity group-enabled:group-hover:opacity-90">
              {busy ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Play size={15} fill="currentColor" />
              )}
              {t("Play")}
            </span>
          </button>
        );
      })}
    </div>
  );
}
