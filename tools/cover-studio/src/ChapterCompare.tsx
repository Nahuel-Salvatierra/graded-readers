import { useEffect, useState } from "react";
import type { Level, ReviewBook, ReviewChapter } from "./reviewTypes";

type ChapterCompareProps = {
  api: string;
  book: ReviewBook;
};

export function ChapterCompare({ api, book }: ChapterCompareProps) {
  const [level, setLevel] = useState<Level>(book.levels[0]);
  const [chapters, setChapters] = useState<ReviewChapter[]>([]);
  const [position, setPosition] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    setChapters([]);
    setPosition(0);
    setError(null);
    void (async () => {
      try {
        const res = await fetch(
          `${api}/books/${encodeURIComponent(book.slug)}/${level}`,
        );
        if (!res.ok) throw new Error();
        const data = (await res.json()) as { chapters: ReviewChapter[] };
        if (isCurrent) setChapters(data.chapters);
      } catch {
        if (isCurrent) setError("No se pudieron cargar los capítulos");
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, [api, book.slug, level]);

  const chapter = chapters[position];

  return (
    <section className="panel">
      <div className="actions">
        {book.levels.map((item) => (
          <button
            key={item}
            type="button"
            className={item === level ? "btn" : "btn secondary"}
            aria-pressed={item === level}
            onClick={() => setLevel(item)}
          >
            {item.toUpperCase()}
          </button>
        ))}
        <select
          className="chapter-select"
          aria-label="Capítulo"
          value={position}
          disabled={chapters.length === 0}
          onChange={(e) => setPosition(Number(e.target.value))}
        >
          {chapters.map((item, index) => (
            <option key={item.id} value={index}>
              {index + 1}. {item.title} · {item.approvalPct}%
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn secondary"
          disabled={position === 0}
          onClick={() => setPosition(position - 1)}
        >
          Anterior
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled={position >= chapters.length - 1}
          onClick={() => setPosition(position + 1)}
        >
          Siguiente
        </button>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {chapter ? (
        <>
          {chapter.summary ? (
            <p className="hint judge-note">
              <strong>Juez CEFR:</strong> {chapter.summary}
            </p>
          ) : null}
          <div className="compare">
            <article>
              <h3>Adaptado {level.toUpperCase()}</h3>
              <div className="chapter-text">{chapter.text}</div>
            </article>
            <article>
              <h3>Original</h3>
              <div className="chapter-text">{chapter.originalText}</div>
            </article>
          </div>
        </>
      ) : null}
    </section>
  );
}
