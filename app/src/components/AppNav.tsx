import { setBrowseChrome } from "../lib/native";
import {
  THEME_LABELS,
  type ReaderTheme,
} from "../lib/readerPrefs";
import { usePrefs } from "../lib/PrefsContext";

type Props = {
  onHome: () => void;
  backLabel?: string;
  onBack?: () => void;
};

const THEMES: ReaderTheme[] = ["paper", "sepia", "night"];

export function AppNav({ onHome, backLabel, onBack }: Props) {
  const { prefs, updatePrefs } = usePrefs();

  return (
    <header className="app-nav">
      <div className="app-nav-left">
        {onBack ? (
          <button type="button" className="linkish" onClick={onBack}>
            {backLabel ?? "← Atrás"}
          </button>
        ) : null}
        <button type="button" className="app-nav-brand" onClick={onHome}>
          Graded Readers
        </button>
      </div>
      <div
        className="app-nav-themes"
        role="group"
        aria-label="Color de lectura"
      >
        {THEMES.map((theme) => (
          <button
            key={theme}
            type="button"
            className={
              prefs.theme === theme ? "ctrl-btn is-on" : "ctrl-btn"
            }
            onClick={() => {
              updatePrefs({ theme });
              void setBrowseChrome();
            }}
          >
            {THEME_LABELS[theme]}
          </button>
        ))}
      </div>
    </header>
  );
}
