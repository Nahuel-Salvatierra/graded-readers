import { useEffect, useMemo, useState } from "react";
import { ImagePicker } from "./ImagePicker";
import { StudioNav } from "./StudioNav";

const API = "/cover-studio/api";
const MAX_UPLOAD_MB = 12;

type BookListItem = {
  slug: string;
  title: string;
  author: string;
  gutenbergId?: number;
  hasCover: boolean;
  generationCount: number;
  hasSelectedCover: boolean;
};

type TriFilter = "all" | "yes" | "no";

type Generation = {
  id: string;
  createdAt: string;
  prompt: string;
  notes: string;
  source?: "openai" | "upload";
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
  const [coverFilter, setCoverFilter] = useState<TriFilter>("all");
  const [generatedFilter, setGeneratedFilter] = useState<TriFilter>("all");
  const [selectedFilter, setSelectedFilter] = useState<TriFilter>("all");
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [detail, setDetail] = useState<BookDetail | null>(null);
  const [notes, setNotes] = useState("");
  const [quality, setQuality] = useState<"low" | "medium" | "high">("medium");
  const [reference, setReference] = useState<File | null>(null);
  const [ownImage, setOwnImage] = useState<File | null>(null);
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
    if (slug !== selectedSlug) setOwnImage(null);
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

  const hasActiveFilters =
    coverFilter !== "all" ||
    generatedFilter !== "all" ||
    selectedFilter !== "all";

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return books.filter((b) => {
      if (
        q &&
        !b.title.toLowerCase().includes(q) &&
        !b.author.toLowerCase().includes(q) &&
        !b.slug.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (coverFilter === "yes" && !b.hasCover) return false;
      if (coverFilter === "no" && b.hasCover) return false;
      const hasGenerated = b.generationCount > 0;
      if (generatedFilter === "yes" && !hasGenerated) return false;
      if (generatedFilter === "no" && hasGenerated) return false;
      if (selectedFilter === "yes" && !b.hasSelectedCover) return false;
      if (selectedFilter === "no" && b.hasSelectedCover) return false;
      return true;
    });
  }, [books, query, coverFilter, generatedFilter, selectedFilter]);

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

  function chooseOwnImage(file: File | null) {
    setError(null);
    if (file && file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setOwnImage(null);
      setError(`La imagen supera los ${MAX_UPLOAD_MB} MB.`);
      return;
    }
    setOwnImage(file);
  }

  async function applyOwnImage() {
    if (!selectedSlug || !ownImage) return;
    setBusy(true);
    setError(null);
    setStatus("Subiendo tu imagen…");
    try {
      const form = new FormData();
      form.append("image", ownImage);
      const res = await fetch(
        `${API}/books/${encodeURIComponent(selectedSlug)}/upload`,
        { method: "POST", body: form },
      );
      const data = (await res.json()) as {
        error?: string;
        generation?: Generation;
        manifest?: BookDetail["manifest"];
      };
      if (!res.ok || !data.generation) {
        throw new Error(data.error ?? "No se pudo subir la imagen");
      }
      if (data.manifest && detail) {
        setDetail({ ...detail, manifest: data.manifest });
      }
      setOwnImage(null);
      await selectAsCover(data.generation.id);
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
        <StudioNav active="covers" />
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
        <div className="filters">
          <div className="filter-grid">
            <div className="filter-field">
              <label htmlFor="filter-cover">Tapa</label>
              <select
                id="filter-cover"
                value={coverFilter}
                onChange={(e) => setCoverFilter(e.target.value as TriFilter)}
              >
                <option value="all">Todas</option>
                <option value="yes">Con tapa</option>
                <option value="no">Sin tapa</option>
              </select>
            </div>
            <div className="filter-field">
              <label htmlFor="filter-generated">Generada</label>
              <select
                id="filter-generated"
                value={generatedFilter}
                onChange={(e) =>
                  setGeneratedFilter(e.target.value as TriFilter)
                }
              >
                <option value="all">Todas</option>
                <option value="yes">Con gens</option>
                <option value="no">Sin gens</option>
              </select>
            </div>
            <div className="filter-field">
              <label htmlFor="filter-selected">Elegida</label>
              <select
                id="filter-selected"
                value={selectedFilter}
                onChange={(e) =>
                  setSelectedFilter(e.target.value as TriFilter)
                }
              >
                <option value="all">Todas</option>
                <option value="yes">Sí</option>
                <option value="no">No</option>
              </select>
            </div>
          </div>
          <div className="filter-summary">
            <span>
              {filtered.length} de {books.length} libros
            </span>
            {hasActiveFilters ? (
              <button
                type="button"
                className="filter-reset"
                onClick={() => {
                  setCoverFilter("all");
                  setGeneratedFilter("all");
                  setSelectedFilter("all");
                }}
              >
                Limpiar
              </button>
            ) : null}
          </div>
        </div>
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
                {book.hasSelectedCover ? (
                  <span className="badge is-ok">seleccionada</span>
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
                <ImagePicker
                  id="reference"
                  label="Imagen de referencia (opcional)"
                  hint="Si no subís nada, se genera solo con título, autor y notas."
                  previewAlt="Referencia"
                  removeLabel="Quitar referencia"
                  file={reference}
                  disabled={busy}
                  onChange={setReference}
                />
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
              <h2>Usar mi propia imagen</h2>
              <ImagePicker
                id="own-image"
                label="Imagen para la tapa (JPG, PNG o WebP)"
                hint="Se usa tal cual, sin IA ni costo. Si no es vertical 2:3, se recorta centrada como en la vista previa."
                previewAlt="Mi imagen"
                removeLabel="Quitar imagen"
                accept="image/jpeg,image/png,image/webp"
                file={ownImage}
                disabled={busy}
                onChange={chooseOwnImage}
              />
              <div className="actions" style={{ marginTop: "1rem" }}>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !ownImage}
                  onClick={() => void applyOwnImage()}
                >
                  Usar mi imagen como tapa
                </button>
              </div>
            </section>

            <section className="panel">
              <h2>Imágenes guardadas</h2>
              {detail.manifest.generations.length === 0 ? (
                <p className="empty">Todavía no hay imágenes para este libro.</p>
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
                          {gen.source === "upload" ? " · mi imagen" : ""}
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
