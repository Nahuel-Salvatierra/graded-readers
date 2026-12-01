import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  applyReaderPrefs,
  loadReaderPrefs,
  saveReaderPrefs,
  type ReaderPrefs,
} from "./readerPrefs";

type PrefsContextValue = {
  prefs: ReaderPrefs;
  updatePrefs: (patch: Partial<ReaderPrefs>) => void;
};

const PrefsContext = createContext<PrefsContextValue | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<ReaderPrefs>(() => loadReaderPrefs());

  useEffect(() => {
    saveReaderPrefs(prefs);
    applyReaderPrefs(prefs);
  }, [prefs]);

  const updatePrefs = useCallback((patch: Partial<ReaderPrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  const value = useMemo(
    () => ({ prefs, updatePrefs }),
    [prefs, updatePrefs],
  );

  return (
    <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>
  );
}

export function usePrefs(): PrefsContextValue {
  const ctx = useContext(PrefsContext);
  if (!ctx) {
    throw new Error("usePrefs must be used within PrefsProvider");
  }
  return ctx;
}
