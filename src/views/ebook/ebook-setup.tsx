import { AdultFilterNotice } from "@/components/adult-filter-notice";
import { MediaStartPage } from "@/components/media-start-page";

export function EBookSetup({
  onSetup,
  hiddenCount,
  onShelf,
}: {
  onSetup: () => void;
  hiddenCount: number;
  onShelf?: () => void;
}) {
  return (
    <main data-ebook-page className="media-start-scroll pt-24">
      <div className="px-12">
        <AdultFilterNotice count={hiddenCount} />
      </div>
      <MediaStartPage kind="ebook" onSetup={onSetup} onShelf={onShelf} />
    </main>
  );
}
