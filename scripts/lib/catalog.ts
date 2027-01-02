import fs from "node:fs/promises";
import path from "node:path";
import type { BookMeta, Catalog, CatalogEntry } from "../../schemas/content.js";
import {
  bookIsDistributionReady,
  getPublishableLevels,
} from "./distribution-ready.js";
import { readJson, writeJson } from "./fs.js";
import { isPoetryBook, mapBookGenres, type GenreId } from "./genres.js";
import { APP_COVERS, FILTERED_CATALOG_PATH, OUT } from "./paths.js";

type FilteredBook = {
  gutenbergId: number;
  subjects?: string[];
  bookshelves?: string[];
};

type FilteredCatalog = {
  books: FilteredBook[];
};

async function coverPathForId(gutenbergId: number): Promise<string | undefined> {
  const file = path.join(APP_COVERS, `${gutenbergId}.jpg`);
  try {
    await fs.access(file);
    return `/covers/${gutenbergId}.jpg`;
  } catch {
    return undefined;
  }
}

async function bookAddedAt(bookDir: string): Promise<string> {
  try {
    const st = await fs.stat(path.join(bookDir, "meta.json"));
    return st.mtime.toISOString();
  } catch {
    try {
      const st = await fs.stat(bookDir);
      return st.mtime.toISOString();
    } catch {
      return new Date(0).toISOString();
    }
  }
}

async function loadGenreIndex(): Promise<Map<number, GenreId[]>> {
  const index = new Map<number, GenreId[]>();
  const filtered = await readJson<FilteredCatalog>(FILTERED_CATALOG_PATH);
  if (!filtered?.books) return index;
  for (const book of filtered.books) {
    index.set(
      book.gutenbergId,
      mapBookGenres(book.subjects ?? [], book.bookshelves ?? []),
    );
  }
  return index;
}

/** Books the owner removed by hand. They stay in data/out but must not appear in any app or list. */
const REMOVED_GUTENBERG_IDS: readonly number[] = [
  31, // drama
  97, // duplicate edition of 201
  281, // open letter
];

/** Books that no app, list or queue may show: not prose fiction, or removed by hand. */
export async function loadHiddenGutenbergIds(): Promise<Set<number>> {
  const ids = new Set<number>(REMOVED_GUTENBERG_IDS);
  const filtered = await readJson<FilteredCatalog>(FILTERED_CATALOG_PATH);
  if (!filtered?.books) return ids;
  for (const book of filtered.books) {
    if (isPoetryBook(book.subjects ?? [], book.bookshelves ?? [])) {
      ids.add(book.gutenbergId);
    }
  }
  return ids;
}

/**
 * Public catalog: books with at least one complete level (A2 and/or B2 ≥ threshold).
 * Excludes pilot. Catalog entry lists only ready levels.
 */
export async function buildCatalogEntries(
  threshold = 70,
): Promise<CatalogEntry[]> {
  const genreIndex = await loadGenreIndex();
  const hiddenIds = await loadHiddenGutenbergIds();
  const entries = await fs.readdir(OUT, { withFileTypes: true });
  const books: CatalogEntry[] = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    if (ent.name === "pilot") continue;
    const bookDir = path.join(OUT, ent.name);
    const meta = await readJson<BookMeta>(path.join(bookDir, "meta.json"));
    if (!meta) continue;
    const { ready } = await bookIsDistributionReady(bookDir, threshold);
    if (!ready) continue;
    const { levels, chapterCounts } = await getPublishableLevels(
      bookDir,
      threshold,
    );
    if (levels.length === 0) continue;

    const gutenbergId = meta.gutenbergId;
    if (gutenbergId != null && hiddenIds.has(gutenbergId)) continue;
    const coverPath =
      gutenbergId != null ? await coverPathForId(gutenbergId) : undefined;
    const genres =
      gutenbergId != null
        ? (genreIndex.get(gutenbergId) ?? ["other"])
        : ["other"];

    books.push({
      slug: meta.slug,
      title: meta.title,
      author: meta.author,
      levels,
      chapterCounts: Object.fromEntries(
        levels.map((l) => [l, chapterCounts[l] ?? 0]),
      ),
      gutenbergId,
      addedAt: await bookAddedAt(bookDir),
      coverPath,
      genres,
    });
  }
  books.sort((a, b) => a.title.localeCompare(b.title));
  return books;
}

export async function rebuildCatalog(threshold = 70): Promise<number> {
  const books = await buildCatalogEntries(threshold);
  await writeJson(path.join(OUT, "catalog.json"), {
    generatedAt: new Date().toISOString(),
    books,
  } satisfies Catalog);
  console.log(
    `Catalog: ${books.length} book(s) with ≥1 ready level (threshold ${threshold}%)`,
  );
  return books.length;
}
