import { useEffect, useMemo, useState } from "react";
import { ChapterCompare } from "./ChapterCompare";
import { StudioNav } from "./StudioNav";
import {
  LEVELS,
  type LevelStatus,
  type ReviewBook,
  type ReviewStatus,
} from "./reviewTypes";

const STUDIO_API = "/cover-studio/api";
const REVIEW_API = `${STUDIO_API}/review`;

const STATUS_LABELS: Record<ReviewStatus, string> = {
  pending: "Pendiente",
  approved: "Aprobado",
  rejected: "Descartado",
};

const LEVEL_STATUS_LABELS: Record<LevelStatus, string> = {
  complete: "completo",
  incomplete: "incompleto · no se publica",
  missing: "sin adaptar",
};

function StatusBadge({ status }: { status: ReviewStatus }) {
  return (
    <span className={`badge is-${status}`}>{STATUS_LABELS[status]}</span>
  );
}

function LevelBadges({ book }: { book: ReviewBook }) {
  return (
    <>
      {LEVELS.map((level) => (
        <span
          key={level}
          className={`badge is-level-${book.levelStatus[level]}`}
        >
          {level.toUpperCase()} {LEVEL_STATUS_LABELS[book.levelStatus[level]]}
        </span>
      ))}
    </>
  );
}

export function ReviewPage() {
  const [books, setBooks] = useState<ReviewBook[]>([]);
  const [incompleteCount, setIncompleteCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<ReviewStatus | "all">("all");
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch(`${REVIEW_API}/books`);
        const data = (await res.json()) as {
          books?: ReviewBook[];
          incompleteCount?: number;
          error?: string;
        };
        if (!data.books) throw new Error(data.error ?? "Respuesta inválida");
        setBooks(data.books);
        setIncompleteCount(data.incompleteCount ?? 0);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const counts = useMemo(() => {
    const result: Record<ReviewStatus, number> = {
      pending: 0,
      approved: 0,
      rejected: 0,
    };
    for (const book of books) result[book.status] += 1;
    return result;
  }, [books]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return books.filter(
      (book) =>
        (statusFilter === "all" || book.status === statusFilter) &&
        `${book.title} ${book.author}`.toLowerCase().includes(q),
    );
  }, [books, query, statusFilter]);

  const selected = books.find((book) => book.slug === selectedSlug);
  const nextPending = books.find(
    (book) => book.status === "pending" && book.slug !== selectedSlug,
  );

  async function decide(slug: string, status: ReviewStatus) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `${REVIEW_API}/books/${encodeURIComponent(slug)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: status === "pending" ? null : status }),
        },
      );
      const data = (await res.json()) as {
        status?: ReviewStatus;
        decidedAt?: string;
        error?: string;
      };
      const savedStatus = data.status;
      if (!savedStatus) throw new Error(data.error ?? "No se pudo guardar");
      setBooks((prev) =>
        prev.map((book) =>
          book.slug === slug
            ? {
                ...book,
                status: savedStatus,
                decidedAt: data.decidedAt,
                changedSinceDecision: false,
              }
            : book,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <h1>Aprobar libros</h1>
          <p>Solo local · decide qué libros van a producción</p>
        </div>
        <StudioNav active="review" />
        <p className="status">
          {counts.approved} aprobados · {counts.pending} pendientes ·{" "}
          {counts.rejected} descartados
        </p>
        {incompleteCount > 0 ? (
          <p className="hint">{incompleteCount} incompletos ocultos</p>
        ) : null}
        <input
          className="search"
          placeholder="Buscar libro…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="filter-field">
          <label htmlFor="filter-status">Estado</label>
          <select
            id="filter-status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as ReviewStatus | "all")
            }
          >
            <option value="all">Todos</option>
            <option value="pending">Pendientes</option>
            <option value="approved">Aprobados</option>
            <option value="rejected">Descartados</option>
          </select>
        </div>
        <div className="book-list">
          {loading ? <p className="hint">Cargando libros…</p> : null}
          {filtered.map((book) => (
            <button
              key={book.slug}
              type="button"
              className={
                book.slug === selectedSlug ? "book-item is-active" : "book-item"
              }
              onClick={() => setSelectedSlug(book.slug)}
            >
              <strong>{book.title}</strong>
              <span>{book.author}</span>
              <div className="badges">
                <StatusBadge status={book.status} />
                <LevelBadges book={book} />
                {book.changedSinceDecision ? (
                  <span className="badge is-warning">cambió</span>
                ) : null}
              </div>
            </button>
          ))}
        </div>
      </aside>

      <main className="main">
        {error ? <p className="error">{error}</p> : null}
        {!selected ? (
          <div className="panel empty">
            Elegí un libro para leerlo y decidir si va a producción. Solo
            aparecen los niveles con todos sus capítulos completos y aprobados
            por el juez CEFR.
          </div>
        ) : (
          <>
            <section className="panel">
              <h2>
                {selected.title}
                <span className="meta"> · {selected.author}</span>
              </h2>
              <div className="row">
                {selected.hasCover ? (
                  <img
                    className="preview"
                    src={`${STUDIO_API}/current-cover/${selected.gutenbergId}`}
                    alt={`Tapa de ${selected.title}`}
                  />
                ) : (
                  <p className="error">Sin tapa</p>
                )}
                <div className="field">
                  <div className="badges">
                    <StatusBadge status={selected.status} />
                    <LevelBadges book={selected} />
                  </div>
                  {selected.levels.map((level) => (
                    <p key={level} className="meta">
                      {level.toUpperCase()}: {selected.chapterCounts[level]}{" "}
                      capítulos · puntaje mínimo{" "}
                      {selected.minApprovalPct[level]}%
                    </p>
                  ))}
                  {selected.decidedAt ? (
                    <p className="meta">
                      Decidido el{" "}
                      {new Date(selected.decidedAt).toLocaleString()}
                    </p>
                  ) : null}
                  {selected.changedSinceDecision ? (
                    <p className="error">
                      El texto se volvió a evaluar después de tu decisión.
                      Revisalo de nuevo.
                    </p>
                  ) : null}
                  <div className="actions">
                    <button
                      type="button"
                      className="btn"
                      disabled={
                        busy ||
                        (selected.status === "approved" &&
                          !selected.changedSinceDecision)
                      }
                      onClick={() => void decide(selected.slug, "approved")}
                    >
                      Aprobar
                    </button>
                    <button
                      type="button"
                      className="btn danger"
                      disabled={busy || selected.status === "rejected"}
                      onClick={() => void decide(selected.slug, "rejected")}
                    >
                      Descartar
                    </button>
                    {selected.status !== "pending" ? (
                      <button
                        type="button"
                        className="btn secondary"
                        disabled={busy}
                        onClick={() => void decide(selected.slug, "pending")}
                      >
                        Volver a pendiente
                      </button>
                    ) : null}
                    {nextPending ? (
                      <button
                        type="button"
                        className="btn secondary"
                        onClick={() => setSelectedSlug(nextPending.slug)}
                      >
                        Siguiente pendiente
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            </section>
            <ChapterCompare
              key={selected.slug}
              api={REVIEW_API}
              book={selected}
            />
          </>
        )}
      </main>
    </div>
  );
}
