import { useEffect, useMemo, useState } from "react";

const API = "/cover-studio/api";

type BookListItem = {
  slug: string;
  title: string;
  author: string;
  gutenbergId?: number;
  hasCover: boolean;
  generationCount: number;
};

type Generation = {
  id: string;
  createdAt: string;
  prompt: string;
  notes: string;
  quality?: "low" | "medium" | "high";
  size?: string;
  referenceFile: string | null;
  outputFile: string;
  selectedAsCover: boolean;
};

type BookDetail = {
  meta: {
    slug: string;
    title: string;
    author: string;
    gutenbergId?: number;
  };
  manifest: {
    generations: Generation[];
  };
  currentCover: string | null;
};

export function App() {
  const [books, setBooks] = useState<BookListItem[]>([]);
  const [query, setQuery] = useState("");
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [detail, setDetail] = useState<BookDetail | null>(null);
  const [notes, setNotes] = useState("");
  const [quality, setQuality] = useState<"low" | "medium" | "high">("medium");
  const [reference, setReference] = useState<File | null>(null);
  const [referencePreview, setReferencePreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasKey, setHasKey] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  async function refreshBooks() {
    const res = await fetch(`${API}/books`);
    const data = (await res.json()) as { books: BookListItem[] };
    setBooks(data.books);
  }

  async function loadBook(slug: string) {
    setError(null);
    setStatus(null);
    const res = await fetch(`${API}/books/${encodeURIComponent(slug)}`);
    if (!res.ok) {
      setError("No se pudo cargar el libro");
      return;
    }
    const data = (await res.json()) as BookDetail;
    setDetail(data);
    setSelectedSlug(slug);
  }

  useEffect(() => {
    void (async () => {
      const health = await fetch(`${API}/health`);
      const body = (await health.json()) as { hasOpenAiKey: boolean };
      setHasKey(body.hasOpenAiKey);
      await refreshBooks();
    })();
  }, []);

  useEffect(() => {
    if (!reference) {
      setReferencePreview(null);
      return;
    }
    const url = URL.createObjectURL(reference);
    setReferencePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [reference]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return books;
    return books.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.slug.toLowerCase().includes(q),
    );
  }, [books, query]);

  async function generate() {
    if (!selectedSlug) return;
    setBusy(true);
    setError(null);
    setStatus("Generando tapa con OpenAI…");
    try {
      const form = new FormData();
      form.append("notes", notes);
      form.append("quality", quality);
      if (reference) form.append("reference", reference);
      const res = await fetch(
        `${API}/books/${encodeURIComponent(selectedSlug)}/generate`,
        { method: "POST", body: form },
      );
      const data = (await res.json()) as {
        error?: string;
        manifest?: BookDetail["manifest"];
      };
      if (!res.ok) throw new Error(data.error ?? "Falló la generación");
      if (data.manifest && detail) {
        setDetail({ ...detail, manifest: data.manifest });
      }
      setStatus("Generación guardada en local (data/cover-studio).");
      await refreshBooks();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus(null);
    } finally {
      setBusy(false);
    }
  }

  async function selectAsCover(generationId: string) {
    if (!selectedSlug) return;
    setBusy(true);
    setError(null);
    setStatus("Copiando tapa a app/public/covers…");
    try {
      const res = await fetch(
        `${API}/books/${encodeURIComponent(selectedSlug)}/select`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ generationId }),
        },
      );
      const data = (await res.json()) as {
        error?: string;
        coverPath?: string;
        manifest?: BookDetail["manifest"];
      };
      if (!res.ok) throw new Error(data.error ?? "No se pudo seleccionar");
      if (data.manifest && detail) {
        const gutenbergId = detail.meta.gutenbergId;
        setDetail({
          ...detail,
          manifest: data.manifest,
          currentCover:
            gutenbergId != null
              ? `${API}/current-cover/${gutenbergId}?t=${Date.now()}`
              : null,
        });
      }
      setStatus(`Tapa activa: ${data.coverPath ?? "ok"}`);
      await refreshBooks();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <h1>Cover Studio</h1>
          <p>Solo local · OpenAI · tapas planas (no mockup 3D)</p>
        </div>
        <p className={hasKey ? "status" : "error"}>
          {hasKey
            ? "OPENAI_API_KEY detectada en .env"
            : "Falta OPENAI_API_KEY en el .env de la raíz"}
        </p>
        <input
          className="search"
          placeholder="Buscar libro…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="book-list">
          {filtered.map((book) => (
            <button
              key={book.slug}
              type="button"
              className={
                book.slug === selectedSlug ? "book-item is-active" : "book-item"
              }
              onClick={() => void loadBook(book.slug)}
            >
              <strong>{book.title}</strong>
              <span>{book.author}</span>
              <div className="badges">
                {book.hasCover ? (
                  <span className="badge is-ok">tapa activa</span>
                ) : (
                  <span className="badge">sin tapa</span>
                )}
                {book.generationCount > 0 ? (
                  <span className="badge">{book.generationCount} gens</span>
                ) : null}
              </div>
            </button>
          ))}
        </div>
      </aside>

      <main className="main">
        {!detail ? (
          <div className="panel empty">
            Elegí un libro a la izquierda. Generá una tapa con o sin imagen de
            referencia, guardá variantes en local y marcá cuál querés usar.
          </div>
        ) : (
          <>
            <section className="panel">
              <h2>
                {detail.meta.title}
                <span className="meta"> · {detail.meta.author}</span>
              </h2>
              <div className="row">
                {detail.currentCover ? (
                  <img
                    className="preview"
                    src={detail.currentCover}
                    alt="Tapa actual"
                  />
                ) : null}
                <div className="field">
                  <label htmlFor="reference">
                    Imagen de referencia (opcional)
                  </label>
                  <p className="hint">
                    Si no subís nada, se genera solo con título, autor y notas.
                  </p>
                  <input
                    id="reference"
                    type="file"
                    accept="image/*"
                    onChange={(e) =>
                      setReference(e.target.files?.[0] ?? null)
                    }
                  />
                  {referencePreview ? (
                    <div className="actions">
                      <img
                        className="preview"
                        src={referencePreview}
                        alt="Referencia"
                      />
                      <button
                        type="button"
                        className="btn secondary"
                        disabled={busy}
                        onClick={() => setReference(null)}
                      >
                        Quitar referencia
                      </button>
                    </div>
                  ) : null}
                </div>
                <div className="field">
                  <label htmlFor="notes">Notas extra para el prompt</label>
                  <textarea
                    id="notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Ej: más azul, conejo blanco grande, tipografía clara…"
                  />
                </div>
                <div className="field">
                  <label htmlFor="quality">Calidad (costo)</label>
                  <select
                    id="quality"
                    value={quality}
                    onChange={(e) =>
                      setQuality(e.target.value as "low" | "medium" | "high")
                    }
                  >
                    <option value="low">low (~$0.005) — borradores</option>
                    <option value="medium">medium (~$0.04) — default</option>
                    <option value="high">high (~$0.17) — final</option>
                  </select>
                  <p className="hint">
                    Sin referencia sale más barato; la ref suma tokens de input.
                  </p>
                </div>
              </div>
              <div className="actions" style={{ marginTop: "1rem" }}>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !hasKey}
                  title={
                    !hasKey
                      ? "Falta OPENAI_API_KEY en el .env (reiniciá cover studio)"
                      : busy
                        ? "Generando…"
                        : "Generar tapa"
                  }
                  onClick={() => void generate()}
                >
                  {busy
                    ? "Generando…"
                    : reference
                      ? "Generar tapa (con referencia)"
                      : "Generar tapa"}
                </button>
                {!hasKey ? (
                  <p className="error">
                    El botón está bloqueado: agregá <code>OPENAI_API_KEY</code> al
                    <code>.env</code> de la raíz y reiniciá{" "}
                    <code>npm run covers:studio</code>.
                  </p>
                ) : null}
                <p className="hint">
                  Guarda todo en <code>data/cover-studio/{detail.meta.slug}/</code>
                  · imagen de referencia opcional · notas opcionales
                </p>
              </div>
              {status ? <p className="status">{status}</p> : null}
              {error ? <p className="error">{error}</p> : null}
            </section>

            <section className="panel">
              <h2>Generaciones locales</h2>
              {detail.manifest.generations.length === 0 ? (
                <p className="empty">Todavía no hay generaciones para este libro.</p>
              ) : (
                <div className="gallery">
                  {detail.manifest.generations.map((gen) => (
                    <article key={gen.id} className="card">
                      <img
                        src={`${API}/gens/${encodeURIComponent(detail.meta.slug)}/${encodeURIComponent(gen.outputFile)}`}
                        alt={`Generación ${gen.id}`}
                      />
                      <div className="card-body">
                        <p className="meta">
                          {new Date(gen.createdAt).toLocaleString()}
                          {gen.quality ? ` · ${gen.quality}` : ""}
                          {gen.selectedAsCover ? " · seleccionada" : ""}
                        </p>
                        <button
                          type="button"
                          className="btn secondary"
                          disabled={busy || gen.selectedAsCover}
                          onClick={() => void selectAsCover(gen.id)}
                        >
                          {gen.selectedAsCover
                            ? "Tapa actual"
                            : "Usar como tapa"}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
