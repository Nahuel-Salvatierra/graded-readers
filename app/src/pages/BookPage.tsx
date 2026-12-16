import { useEffect, useState } from "react";
import {
  chapterDisplayName,
  contentUrl,
  fetchChapterIndex,
  fetchMeta,
  type ChapterIndexItem,
} from "../lib/api";
import { getProgress } from "../lib/progress";
import type { BookMeta, CefrLevel } from "../types";

type Props = {
  slug: string;
  onOpenChapter: (level: CefrLevel, chapterId: string) => void;
};

export function BookPage({ slug, onOpenChapter }: Props) {
  const [meta, setMeta] = useState<BookMeta | null>(null);
  const [level, setLevel] = useState<CefrLevel>("a2");
  const [chapters, setChapters] = useState<ChapterIndexItem[]>([]);
  const [indexLoading, setIndexLoading] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setCoverFailed(false);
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

  useEffect(() => {
    if (!meta) return;
    const count = meta.chapterCounts[level] ?? 0;
    if (count <= 0) {
      setChapters([]);
      return;
    }
    let cancelled = false;
    setIndexLoading(true);
    fetchChapterIndex(slug, level, count)
      .then((items) => {
        if (!cancelled) setChapters(items);
      })
      .catch(() => {
        if (!cancelled) setChapters([]);
      })
      .finally(() => {
        if (!cancelled) setIndexLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, level, meta]);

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
  const progress = getProgress(slug, level);
  const continueId = progress?.chapterId ?? chapters[0]?.id ?? "ch-01";
  const continueLabel = progress ? "Continuar lectura" : "Empezar a leer";
  const coverSrc =
    meta.gutenbergId != null
      ? contentUrl(`/covers/${meta.gutenbergId}.jpg`)
      : null;
  const initial = (meta.title.trim()[0] ?? "?").toUpperCase();

  return (
    <section className="page book-page">
      <header className="book-hero">
        <div className="book-hero-top">
          <div className="book-hero-cover" aria-hidden>
            {coverSrc && !coverFailed ? (
              <img
                src={coverSrc}
                alt=""
                onError={() => setCoverFailed(true)}
              />
            ) : (
              <span className="book-hero-placeholder">{initial}</span>
            )}
          </div>
          <div className="book-hero-copy">
            <h1>{meta.title}</h1>
            <p className="book-author">{meta.author}</p>
          </div>
        </div>

        <div className="book-hero-actions">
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
          <button
            type="button"
            className="book-cta"
            disabled={count === 0}
            onClick={() => onOpenChapter(level, continueId)}
          >
            {continueLabel}
            {progress ? (
              <span>
                {chapterDisplayName(progress.chapterId)} · {progress.percent}%
              </span>
            ) : (
              <span>
                {count} capítulo{count === 1 ? "" : "s"} · {level.toUpperCase()}
              </span>
            )}
          </button>
        </div>
      </header>

      <details className="book-legal">
        <summary>Nota de dominio público</summary>
        <p>{meta.publicDomainNote}</p>
      </details>

      <div className="book-toc-head">
        <h2>Índice</h2>
        <p className="progress-hint">
          {indexLoading
            ? "Cargando títulos…"
            : `${count} capítulos · ${level.toUpperCase()}`}
        </p>
      </div>

      <ol className="chapter-list">
        {(chapters.length > 0
          ? chapters
          : Array.from({ length: count }, (_, i) => ({
              id: `ch-${String(i + 1).padStart(2, "0")}`,
              title: chapterDisplayName(
                `ch-${String(i + 1).padStart(2, "0")}`,
              ),
              index: i,
            })) as ChapterIndexItem[]
        ).map((chapter, i) => {
          const isCurrent = progress?.chapterId === chapter.id;
          const number = i + 1;
          return (
            <li key={chapter.id}>
              <button
                type="button"
                className={
                  isCurrent ? "chapter-row is-current" : "chapter-row"
                }
                onClick={() => onOpenChapter(level, chapter.id)}
              >
                <span className="chapter-num" aria-hidden>
                  {String(number).padStart(2, "0")}
                </span>
                <span className="chapter-copy">
                  <span className="chapter-name">{chapter.title}</span>
                  {chapter.summary ? (
                    <span className="chapter-summary">{chapter.summary}</span>
                  ) : null}
                  {isCurrent ? (
                    <span className="chapter-status">
                      En curso · {progress?.percent}%
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
