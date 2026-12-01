import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { StatusBar, Style } from "@capacitor/status-bar";

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

export async function initNativeShell(): Promise<void> {
  if (!isNativeApp()) return;

  document.documentElement.classList.add("is-native");

  try {
    const theme = document.documentElement.getAttribute("data-reader-theme");
    const dark = theme === "night";
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
    await StatusBar.setBackgroundColor({
      color: dark ? "#10161e" : "#f6f8fb",
    });
  } catch {
    // StatusBar may be unavailable on some devices; ignore.
  }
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
