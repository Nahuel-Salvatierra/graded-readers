import type { CatalogEntry } from "../types";
import { genreLabel } from "./genres";

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim();
}

/** Match title, author, slug, or genre labels (substring, accent-insensitive). */
export function filterCatalogBooks(
  books: CatalogEntry[],
  query: string,
): CatalogEntry[] {
  const q = normalize(query);
  if (!q) return books;
  const tokens = q.split(/\s+/).filter(Boolean);
  return books.filter((book) => {
    const genreText = (book.genres ?? []).map(genreLabel).join(" ");
    const hay = normalize(
      `${book.title} ${book.author} ${book.slug} ${genreText}`,
    );
    return tokens.every((t) => hay.includes(t));
  });
}
