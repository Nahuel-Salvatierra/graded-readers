import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { StatusBar, Style } from "@capacitor/status-bar";

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

function themeIsDark(): boolean {
  return (
    document.documentElement.getAttribute("data-reader-theme") === "night"
  );
}

function themeBackground(): string {
  const theme = document.documentElement.getAttribute("data-reader-theme");
  if (theme === "night") return "#10161e";
  if (theme === "sepia") return "#f4eee4";
  return "#f6f8fb";
}

async function paintStatusBar(): Promise<void> {
  const dark = themeIsDark();
  await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
  await StatusBar.setBackgroundColor({ color: themeBackground() });
}

/** Catalog / book pages: keep system status bar visible and out of the webview. */
export async function setBrowseChrome(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.show();
    await paintStatusBar();
  } catch {
    // StatusBar may be unavailable on some devices; ignore.
  }
}

/** Reader: hide status bar for immersive reading. */
export async function setReaderChrome(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await StatusBar.hide();
  } catch {
    // StatusBar may be unavailable on some devices; ignore.
  }
}

export async function initNativeShell(): Promise<void> {
  if (!isNativeApp()) return;

  document.documentElement.classList.add("is-native");
  await setBrowseChrome();
}

export function subscribeHardwareBack(handler: () => boolean): () => void {
  if (!isNativeApp()) return () => undefined;

  const sub = CapApp.addListener("backButton", ({ canGoBack }) => {
    const handled = handler();
    if (handled) return;
    if (canGoBack) {
      window.history.back();
      return;
    }
    void CapApp.exitApp();
  });

  return () => {
    void sub.then((handle) => handle.remove());
  };
}
