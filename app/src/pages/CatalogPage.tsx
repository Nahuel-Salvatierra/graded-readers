import { useEffect, useMemo, useState } from "react";
import { BookCard } from "../components/BookCard";
import { chapterDisplayName, fetchCatalog } from "../lib/api";
import { filterCatalogBooks } from "../lib/catalogSearch";
import { GENRE_IDS, GENRE_LABELS, type GenreId } from "../lib/genres";
import { getAnyProgress, listRecentProgress } from "../lib/progress";
import type { CatalogEntry } from "../types";

type Props = {
  onOpenBook: (slug: string) => void;
};

const NEW_LIMIT = 8;

export function CatalogPage({ onOpenBook }: Props) {
  const [books, setBooks] = useState<CatalogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [levelFilter, setLevelFilter] = useState<"all" | "a2" | "b2">("all");
  const [genreFilter, setGenreFilter] = useState<"all" | GenreId>("all");
  const [query, setQuery] = useState("");
  const [recentTick, setRecentTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchCatalog()
      .then((catalog) => {
        if (!cancelled) setBooks(catalog.books);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onFocus = () => setRecentTick((n) => n + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const bySlug = useMemo(() => {
    const map = new Map<string, CatalogEntry>();
    for (const b of books) map.set(b.slug, b);
    return map;
  }, [books]);

  const continueReading = useMemo(() => {
    void recentTick;
    const rows: { book: CatalogEntry; label: string }[] = [];
    for (const p of listRecentProgress(12)) {
      const book = bySlug.get(p.slug);
      if (!book) continue;
      rows.push({
        book,
        label: `${p.level.toUpperCase()} · ${p.percent}% · ${chapterDisplayName(p.chapterId)}`,
      });
    }
    return rows;
  }, [bySlug, recentTick]);

  const continueSlugs = useMemo(
    () => new Set(continueReading.map((r) => r.book.slug)),
    [continueReading],
  );

  const presentGenres = useMemo(() => {
    const seen = new Set<string>();
    for (const book of books) {
      for (const g of book.genres ?? []) seen.add(g);
    }
    return GENRE_IDS.filter((id) => seen.has(id));
  }, [books]);

  const searched = useMemo(
    () => filterCatalogBooks(books, query),
    [books, query],
  );

  const searching = query.trim().length > 0;

  const newest = useMemo(() => {
    if (searching) return [];
    return [...searched]
      .sort((a, b) => (b.addedAt ?? "").localeCompare(a.addedAt ?? ""))
      .filter((b) => !continueSlugs.has(b.slug))
      .slice(0, NEW_LIMIT);
  }, [searched, continueSlugs, searching]);

  const library = useMemo(() => {
    return searched.filter((b) => {
      if (levelFilter !== "all" && !b.levels.includes(levelFilter)) return false;
      if (genreFilter !== "all") {
        const genres = b.genres ?? [];
        if (!genres.includes(genreFilter)) return false;
      }
      return true;
    });
  }, [searched, levelFilter, genreFilter]);

  return (
    <section className="catalog-page">
      <div className="catalog-search">
        <label className="catalog-search-label" htmlFor="catalog-search-input">
          Buscar
        </label>
        <input
          id="catalog-search-input"
          type="search"
          className="catalog-search-input"
          placeholder="Título, autor, género…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoComplete="off"
          enterKeyHint="search"
        />
      </div>

      {error ? <p className="error">{error}</p> : null}

      {!error && books.length === 0 ? (
        <p className="progress-hint">Cargando catálogo…</p>
      ) : null}

      {!searching && continueReading.length > 0 ? (
        <section className="home-section" aria-labelledby="continue-heading">
          <h2 id="continue-heading" className="home-section-title">
            Continuar leyendo
          </h2>
          <div className="book-rail">
            {continueReading.map(({ book, label }) => (
              <BookCard
                key={`cont-${book.slug}`}
                book={book}
                onOpen={onOpenBook}
                meta={label}
                compact
              />
            ))}
          </div>
        </section>
      ) : null}

      {newest.length > 0 ? (
        <section className="home-section" aria-labelledby="new-heading">
          <h2 id="new-heading" className="home-section-title">
            Nuevos en la biblioteca
          </h2>
          <div className="book-rail">
            {newest.map((book) => (
              <BookCard
                key={`new-${book.slug}`}
                book={book}
                onOpen={onOpenBook}
                compact
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="home-section" aria-labelledby="all-heading">
        <h2 id="all-heading" className="home-section-title">
          {searching ? "Resultados" : "Toda la biblioteca"}
        </h2>
        <div className="catalog-toolbar">
          <div
            className="segmented"
            role="group"
            aria-label="Filtrar por nivel"
          >
            {(["all", "a2", "b2"] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                className={
                  levelFilter === lvl ? "segmented-btn is-on" : "segmented-btn"
                }
                onClick={() => setLevelFilter(lvl)}
              >
                {lvl === "all" ? "Todos" : lvl.toUpperCase()}
              </button>
            ))}
          </div>
          {presentGenres.length > 0 ? (
            <label className="catalog-select-field">
              <span className="catalog-select-label">Género</span>
              <select
                className="catalog-select"
                value={genreFilter}
                onChange={(e) => {
                  const value = e.target.value;
                  setGenreFilter(
                    value === "all" ? "all" : (value as GenreId),
                  );
                }}
                aria-label="Filtrar por género"
              >
                <option value="all">Todos</option>
                {presentGenres.map((id) => (
                  <option key={id} value={id}>
                    {GENRE_LABELS[id]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        {library.length === 0 && books.length > 0 ? (
          <p className="progress-hint">
            {searching
              ? "Ningún libro coincide con la búsqueda."
              : "No hay libros para este filtro. Probá “Todos”."}
          </p>
        ) : null}

        {library.length > 0 ? (
          <p className="progress-hint">
            {library.length} libro{library.length === 1 ? "" : "s"}
          </p>
        ) : null}

        <ul className="book-grid">
          {library.map((book) => {
            const progress = getAnyProgress(book.slug);
            return (
              <li key={book.slug}>
                <BookCard
                  book={book}
                  onOpen={onOpenBook}
                  meta={
                    progress
                      ? `${book.levels.map((l) => l.toUpperCase()).join(" · ")} · ${progress.level.toUpperCase()} ${progress.percent}%`
                      : undefined
                  }
                />
              </li>
            );
          })}
        </ul>
      </section>
    </section>
  );
}
