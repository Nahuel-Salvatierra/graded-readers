export type ReaderTheme = "paper" | "sepia" | "night";

export type ReaderPrefs = {
  zen: boolean;
  theme: ReaderTheme;
  fontScale: number;
};

const KEY = "graded-readers-prefs-v1";

const DEFAULTS: ReaderPrefs = {
  zen: false,
  theme: "paper",
  fontScale: 1.1,
};

export const THEME_LABELS: Record<ReaderTheme, string> = {
  paper: "Claro",
  sepia: "Sepia",
  night: "Noche",
};

export function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<ReaderPrefs>) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveReaderPrefs(prefs: ReaderPrefs): void {
  localStorage.setItem(KEY, JSON.stringify(prefs));
}

export function applyReaderPrefs(prefs: ReaderPrefs): void {
  document.documentElement.dataset.readerTheme = prefs.theme;
  document.documentElement.dataset.zen = prefs.zen ? "1" : "0";
  document.documentElement.style.setProperty(
    "--reader-scale",
    String(prefs.fontScale),
  );
}
