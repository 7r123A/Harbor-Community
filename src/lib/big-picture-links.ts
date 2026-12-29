/** Pages that Big Picture does not have. */
const MISSING = new Set(["manga", "ebook"]);

let shells = 0;

/** Called by Big Picture while it opens linked titles itself. */
export function takeTitleLinks(): () => void {
  shells += 1;
  return () => {
    shells -= 1;
  };
}

export function missingInBigPicture(type: string): boolean {
  return shells > 0 && MISSING.has(type);
}

/** Whether Big Picture opens this link, so the page under it must not open it too. */
export function bigPictureOpens(type: string): boolean {
  return shells > 0 && !MISSING.has(type);
}
