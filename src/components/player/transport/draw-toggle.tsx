import { Eraser, Eye, EyeOff, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "@/lib/i18n";
import { BigButton } from "./big-button";
import { CustomIcon } from "./custom-icon-renderer";
import { StremioBtn } from "./stremio-btn";
import { Tooltip } from "./tooltip";

export function DrawToggle({
  active,
  hideOthers,
  onToggle,
  onToggleHideOthers,
  onClear,
  iconUrl,
  stremio,
}: {
  active: boolean;
  hideOthers: boolean;
  onToggle: () => void;
  onToggleHideOthers: () => void;
  onClear: () => void;
  iconUrl?: string;
  stremio?: boolean;
}) {
  const t = useT();
  const size = stremio ? 26 : 22;
  const button = (label: string, onClick: () => void, icon: ReactNode, on = false) =>
    stremio ? (
      <Tooltip label={label}>
        <StremioBtn onClick={onClick} ariaLabel={label} active={on}>
          {icon}
        </StremioBtn>
      </Tooltip>
    ) : (
      <BigButton onClick={onClick} ariaLabel={label} tooltip={label} active={on}>
        {icon}
      </BigButton>
    );
  const hide = hideOthers ? t("Show others' drawings") : t("Hide others' drawings");
  const HideIcon = hideOthers ? EyeOff : Eye;
  return (
    <div className="flex items-center">
      {button(
        active ? t("Stop drawing") : t("Draw on screen"),
        onToggle,
        iconUrl ? <CustomIcon url={iconUrl} size={size} /> : <Pencil size={size} strokeWidth={2} />,
        active,
      )}
      {active && (
        <>
          {button(t("Clear drawings"), onClear, <Eraser size={size} strokeWidth={2} />)}
          {button(hide, onToggleHideOthers, <HideIcon size={size} strokeWidth={2} />, hideOthers)}
        </>
      )}
    </div>
  );
}
