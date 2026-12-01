import { useCallback, useEffect, useRef, useState } from "react";
import { GlossPanel } from "../components/GlossPanel";
import { ReaderText } from "../components/ReaderText";
import { chapterIdsFor, fetchChapter, fetchMeta } from "../lib/api";
import { loadDictionary, lookupGloss } from "../lib/dictionary";
import { usePrefs } from "../lib/PrefsContext";
import { saveProgress } from "../lib/progress";
import type { CefrLevel, Chapter, Gloss } from "../types";

type Props = {
  slug: string;
  level: CefrLevel;
  chapterId: string;
  onBack: () => void;
  onChangeChapter: (chapterId: string) => void;
};

type ViewMode = "learning" | "original";

export function ReaderPage({
  slug,
  level,
  chapterId,
  onBack,
  onChangeChapter,
}: Props) {
  const [chapter, setChapter] = useState<Chapter | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  const [gloss, setGloss] = useState<Gloss | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("learning");
  const { prefs, updatePrefs } = usePrefs();
  const [dict, setDict] = useState<Map<string, string> | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const swipeRef = useRef<{
    x: number;
    y: number;
    axis: "undecided" | "h" | "v";
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setChapter(null);
    setGloss(null);
    setError(null);
    setViewMode("learning");
    Promise.all([fetchMeta(slug), fetchChapter(slug, level, chapterId)])
      .then(async ([meta, ch]) => {
        if (cancelled) return;
        setChapter(ch);
        const map = await loadDictionary(ch.glosses ?? []);
        if (!cancelled) setDict(map);
        const count = meta.chapterCounts[level] ?? 0;
        const list = chapterIdsFor(count);
        setIds(list);
        const idx = list.indexOf(chapterId);
        const percent =
          list.length <= 1
            ? 100
            : Math.round(((Math.max(idx, 0) + 1) / list.length) * 100);
        saveProgress({
          slug,
          level,
          chapterId,
          percent,
          updatedAt: new Date().toISOString(),
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [slug, level, chapterId]);

  const resolveGloss = useCallback(
    (bareWord: string) => lookupGloss(dict, bareWord),
    [dict],
  );

  const idx = ids.indexOf(chapterId);
  const prev = idx > 0 ? ids[idx - 1] : null;
  const next = idx >= 0 && idx < ids.length - 1 ? ids[idx + 1] : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && prefs.zen) {
        updatePrefs({ zen: false });
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowLeft" && prev) {
        e.preventDefault();
        onChangeChapter(prev);
      } else if (e.key === "ArrowRight" && next) {
        e.preventDefault();
        onChangeChapter(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, onChangeChapter, prefs.zen, updatePrefs]);

  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;

    const AXIS_LOCK_PX = 10;
    const SWIPE_PX = 48;

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        swipeRef.current = null;
        return;
      }
      const t = e.touches[0];
      if (!t) return;
      swipeRef.current = { x: t.clientX, y: t.clientY, axis: "undecided" };
    };

    const onMove = (e: TouchEvent) => {
      const state = swipeRef.current;
      const t = e.touches[0];
      if (!state || !t || e.touches.length !== 1) return;
      const dx = t.clientX - state.x;
      const dy = t.clientY - state.y;
      if (state.axis !== "undecided") return;
      if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return;
      state.axis = Math.abs(dx) >= Math.abs(dy) ? "h" : "v";
    };

    const onEnd = (e: TouchEvent) => {
      const state = swipeRef.current;
      swipeRef.current = null;
      const t = e.changedTouches[0];
      if (!state || !t || state.axis !== "h") return;
      const dx = t.clientX - state.x;
      if (Math.abs(dx) < SWIPE_PX) return;
      if (dx < 0 && next) onChangeChapter(next);
      else if (dx > 0 && prev) onChangeChapter(prev);
    };

    const onCancel = () => {
      swipeRef.current = null;
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: true });
    el.addEventListener("touchend", onEnd, { passive: true });
    el.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onCancel);
    };
  }, [prev, next, onChangeChapter, chapterId]);

  if (error) {
    return (
      <section className="app-frame">
        <button type="button" className="linkish" onClick={onBack}>
          ← Libro
        </button>
        <p className="error">{error}</p>
      </section>
    );
  }

  if (!chapter) {
    return (
      <section className="reader-shell">
        <div className="reader-topbar">
          <button type="button" className="linkish" onClick={onBack}>
            ← Capítulos
          </button>
        </div>
        <p className="loading-copy" style={{ padding: "1.5rem" }}>
          Cargando capítulo…
        </p>
      </section>
    );
  }

  const displayText =
    viewMode === "original" && chapter.originalText
      ? chapter.originalText
      : chapter.text;
  const hasOriginal = Boolean(chapter.originalText?.trim());

  return (
    <section className={`reader-shell${prefs.zen ? " is-zen" : ""}`}>
      <header className="reader-topbar">
        <div className="reader-topbar-left">
          <button type="button" className="linkish" onClick={onBack}>
            ← Capítulos
          </button>
          <span className="level-badge">{level.toUpperCase()}</span>
          <span className="reader-progress">
            {idx + 1}/{ids.length}
          </span>
          {chapter.cefrCheck ? (
            <span className="level-badge" title={chapter.cefrCheck.summary}>
              {chapter.cefrCheck.approvalPct}%
            </span>
          ) : null}
        </div>
        <div
          className="reader-topbar-right"
          role="toolbar"
          aria-label="Opciones de lectura"
        >
          <button
            type="button"
            className={viewMode === "learning" ? "ctrl-btn is-on" : "ctrl-btn"}
            onClick={() => {
              setViewMode("learning");
              setGloss(null);
            }}
          >
            Aprendizaje
          </button>
          <button
            type="button"
            className={viewMode === "original" ? "ctrl-btn is-on" : "ctrl-btn"}
            disabled={!hasOriginal}
            onClick={() => {
              setViewMode("original");
              setGloss(null);
            }}
            title={
              hasOriginal ? undefined : "Sin texto original en este capítulo"
            }
          >
            Original
          </button>
          <button
            type="button"
            className="ctrl-btn"
            onClick={() =>
              updatePrefs({
                fontScale: Math.max(
                  0.95,
                  Number((prefs.fontScale - 0.08).toFixed(2)),
                ),
              })
            }
            aria-label="Reducir texto"
          >
            A−
          </button>
          <button
            type="button"
            className="ctrl-btn"
            onClick={() =>
              updatePrefs({
                fontScale: Math.min(
                  1.45,
                  Number((prefs.fontScale + 0.08).toFixed(2)),
                ),
              })
            }
            aria-label="Aumentar texto"
          >
            A+
          </button>
          <button
            type="button"
            className={prefs.zen ? "ctrl-btn is-on" : "ctrl-btn"}
            onClick={() => updatePrefs({ zen: !prefs.zen })}
          >
            Focus
          </button>
        </div>
      </header>

      <article className="reader-main" ref={mainRef}>
        <h1 className="chapter-title">{chapter.title}</h1>
        {chapter.summary && !prefs.zen && viewMode === "learning" ? (
          <p className="summary reader-extras">{chapter.summary}</p>
        ) : null}
        {!prefs.zen ? (
          viewMode === "learning" ? (
            <p className="hold-hint reader-extras">
              Sostené una palabra para verla. Deslizá ← → para cambiar de
              capítulo (o flechas del teclado).
            </p>
          ) : (
            <p className="hold-hint reader-extras">
              Versión original. Deslizá o usá ← → para cambiar de capítulo.
            </p>
          )
        ) : null}

        <ReaderText
          text={displayText}
          resolveGloss={resolveGloss}
          activeWord={gloss?.word.toLowerCase() ?? null}
          onHoldGloss={setGloss}
        />
      </article>

      <nav className="reader-bottombar" aria-label="Navegación de capítulos">
        <button
          type="button"
          className="nav-btn"
          disabled={!prev}
          onClick={() => prev && onChangeChapter(prev)}
        >
          Anterior
        </button>
        <span className="reader-bottom-center">
          {idx + 1} / {ids.length}
        </span>
        <button
          type="button"
          className="nav-btn"
          disabled={!next}
          onClick={() => next && onChangeChapter(next)}
        >
          Siguiente
        </button>
      </nav>

      {prefs.zen ? (
        <button
          type="button"
          className="zen-exit"
          onClick={() => updatePrefs({ zen: false })}
          title="Salir de Focus (Esc)"
        >
          Salir Focus
        </button>
      ) : null}

      <GlossPanel gloss={gloss} onClose={() => setGloss(null)} />
    </section>
  );
}
