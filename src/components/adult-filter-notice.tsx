import { EyeOff } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useView } from "@/lib/view";

export function AdultFilterNotice({ count }: { count: number }) {
  const t = useT();
  const { openSettings } = useView();
  if (!count) return null;
  return (
    <div className="my-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-edge-soft bg-elevated px-4 py-3 text-[13px] text-ink-muted">
      <span role="status" className="flex items-center gap-2">
        <EyeOff size={16} aria-hidden className="shrink-0" />
        {t("Hidden by the adult content filter · {count}", { count })}
      </span>
      <button
        type="button"
        className="ms-auto rounded px-1 py-1 font-medium text-ink underline underline-offset-4 hover:text-accent"
        onClick={() => openSettings("library", "library", "Content filters")}
      >
        {t("Content filters")}
      </button>
    </div>
  );
}
