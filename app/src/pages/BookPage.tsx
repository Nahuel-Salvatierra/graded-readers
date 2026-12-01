import { useEffect, useState } from "react";
import { chapterDisplayName, chapterIdsFor, fetchMeta } from "../lib/api";
import { getProgress } from "../lib/progress";
import type { BookMeta, CefrLevel } from "../types";

type Props = {
  slug: string;
  onOpenChapter: (level: CefrLevel, chapterId: string) => void;
};

export function BookPage({ slug, onOpenChapter }: Props) {
  const [meta, setMeta] = useState<BookMeta | null>(null);
  const [level, setLevel] = useState<CefrLevel>("a2");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchMeta(slug)
      .then((m) => {
        if (cancelled) return;
        setMeta(m);
        const preferred = m.levels.includes("a2") ? "a2" : m.levels[0];
        setLevel(preferred);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  if (error) {
    return (
      <section className="page book-page">
        <p className="error">{error}</p>
      </section>
    );
  }

  if (!meta) {
    return (
      <section className="page book-page">
        <p className="loading-copy">Cargando…</p>
      </section>
    );
  }

  const count = meta.chapterCounts[level] ?? 0;
  const ids = chapterIdsFor(count);
  const progress = getProgress(slug, level);

  return (
    <section className="page book-page">
      <h1>{meta.title}</h1>
      <p className="book-author">{meta.author}</p>
      <p className="note">{meta.publicDomainNote}</p>

      <div className="filters" role="group" aria-label="Nivel">
        {meta.levels.map((lvl) => (
          <button
            key={lvl}
            type="button"
            className={level === lvl ? "chip is-on" : "chip"}
            onClick={() => setLevel(lvl)}
          >
            {lvl.toUpperCase()}
          </button>
        ))}
      </div>

      {progress ? (
        <p className="progress-hint">
          Continuá en {chapterDisplayName(progress.chapterId)} (
          {progress.percent}%) · {count} capítulos
        </p>
      ) : (
        <p className="progress-hint">{count} capítulos en {level.toUpperCase()}</p>
      )}

      <ol className="chapter-list">
        {ids.map((id) => (
          <li key={id}>
            <button
              type="button"
              className="chapter-row"
              onClick={() => onOpenChapter(level, id)}
            >
              {chapterDisplayName(id)}
              {progress?.chapterId === id ? " · en curso" : ""}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
