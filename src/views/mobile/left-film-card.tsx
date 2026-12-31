import { useState } from "react";
import { Play, X } from "lucide-react";
import { fmtTime } from "@/components/player/transport/transport-utils";
import { useT } from "@/lib/i18n";
import { playHere } from "@/lib/remote/phone-playback";
import type { RemoteSnapshot } from "@/lib/remote/protocol";

/** Played here or put away already, also for a remote that is opened again. */
let lastDone = 0;

/** What was just left on the other device, to go on with it on this one from the same place. */
export function LeftFilmCard({
  snapshot,
  onPlaysHere,
}: {
  snapshot: RemoteSnapshot;
  onPlaysHere: () => void;
}) {
  const t = useT();
  const [done, setDone] = useState(lastDone);
  const film = snapshot.left;
  if (!film || film.leftAt === done || snapshot.manga?.open) return null;
  const finish = () => setDone((lastDone = film.leftAt));
  const { shown } = film;
  const where = [
    shown && t("S{season} E{episode}", { season: shown.season, episode: shown.episode }),
    fmtTime(film.positionMs / 1000),
  ];
  return (
    <div
      role="group"
      aria-label={film.name}
      className="mx-auto flex w-[calc(100%-24px)] max-w-[calc(36rem-24px)] shrink-0 items-center gap-3 rounded-2xl bg-elevated p-2.5 animate-fade-in"
    >
      {film.poster && (
        <img
          src={film.poster}
          alt=""
          className="h-14 w-[38px] shrink-0 rounded-lg bg-raised object-cover"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="line-clamp-2 text-[14.5px] font-semibold leading-tight">{film.name}</span>
        <span className="truncate text-[12.5px] text-ink-muted">
          {where.filter(Boolean).join(" · ")}
        </span>
      </div>
      <button
        type="button"
        onClick={() => {
          if (!playHere(film)) return;
          finish();
          onPlaysHere();
        }}
        className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-ink px-4 text-[14px] font-semibold text-canvas"
      >
        <Play size={14} className="shrink-0 fill-current" />
        {t("Play here")}
      </button>
      <button
        type="button"
        aria-label={t("Dismiss")}
        onClick={finish}
        className="-ms-1.5 grid size-11 shrink-0 place-items-center text-ink-muted"
      >
        <X size={16} />
      </button>
    </div>
  );
}
