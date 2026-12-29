import { AdultFilterNotice } from "@/components/adult-filter-notice";
import { installedPluginsSync } from "@/lib/manga/plugins/store";
import { mangayomiSourcesSync } from "@/lib/manga/sources/mangayomi/store";
import { useSettings } from "@/lib/settings";

export function MangaFilterNotice() {
  const { settings } = useSettings();
  if (!settings.hideContent.adult) return null;
  const count =
    installedPluginsSync().filter((p) => p.enabled && p.nsfw).length +
    mangayomiSourcesSync().filter((s) => s.enabled && s.isNsfw).length;
  return <AdultFilterNotice count={count} />;
}
