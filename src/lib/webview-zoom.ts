import { isAndroid, isAndroidTv } from "./platform";

export async function setWebviewZoom(scale: number): Promise<void> {
  if (isAndroid() && !isAndroidTv()) {
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!viewport) return;
    // Android has no Tauri webview zoom command. A small width floor lets
    // WebView fit the layout to the chosen scale even above 100% on rotation.
    const zoom = Math.min(1.6, Math.max(0.8, scale));
    viewport.content =
      zoom === 1
        ? "width=device-width, initial-scale=1.0, viewport-fit=cover"
        : `width=1, initial-scale=${zoom}, minimum-scale=${zoom}, viewport-fit=cover`;
    return;
  }
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");
  await getCurrentWebview().setZoom(scale);
}
