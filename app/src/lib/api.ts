import type { BookMeta, Catalog, CefrLevel, Chapter } from "../types";
import { getCachedChapter, putCachedChapter } from "./chapterCache";
import { contentUrl, isRemoteContent } from "./contentUrl";

async function fetchJson<T>(path: string, missingMessage: string): Promise<T> {
  const res = await fetch(contentUrl(path));
  if (!res.ok) {
    throw new Error(missingMessage);
  }
  return res.json() as Promise<T>;
}

export async function fetchCatalog(): Promise<Catalog> {
  try {
    return await fetchJson<Catalog>(
      "/books/catalog.json",
      isRemoteContent()
        ? "No se pudo cargar el catálogo remoto."
        : "No se encontró el catálogo. Ejecutá npm run sync:books",
    );
  } catch (err) {
    if (!navigator.onLine) {
      throw new Error(
        "Sin conexión. Solo podés abrir capítulos que ya hayas leído (caché).",
      );
    }
    throw err;
  }
}

export async function fetchMeta(slug: string): Promise<BookMeta> {
  return fetchJson<BookMeta>(
    `/books/${encodeURIComponent(slug)}/meta.json`,
    `Libro no encontrado: ${slug}`,
  );
}

export async function fetchChapter(
  slug: string,
  level: CefrLevel,
  chapterId: string,
): Promise<Chapter> {
  const cached = await getCachedChapter(slug, level, chapterId);
  if (cached) return cached;

  try {
    const chapter = await fetchJson<Chapter>(
      `/books/${encodeURIComponent(slug)}/${level}/${encodeURIComponent(chapterId)}.json`,
      `Capítulo no encontrado: ${slug}/${level}/${chapterId}`,
    );
    void putCachedChapter(slug, level, chapterId, chapter);
    return chapter;
  } catch (err) {
    if (!navigator.onLine) {
      throw new Error(
        "Sin conexión y este capítulo no está en caché. Conectate para descargarlo.",
      );
    }
    throw err;
  }
}

export function chapterIdsFor(count: number): string[] {
  return Array.from({ length: count }, (_, i) => {
    return `ch-${String(i + 1).padStart(2, "0")}`;
  });
}

/** Human label for file ids like ch-01 → "Capítulo 1". */
export function chapterDisplayName(chapterId: string): string {
  const match = /^ch-0*(\d+)$/i.exec(chapterId.trim());
  if (match) return `Capítulo ${Number(match[1])}`;
  return chapterId;
}

export type ChapterIndexItem = {
  id: string;
  title: string;
  summary?: string;
  index: number;
};

/** Lightweight TOC: loads each chapter JSON for title/summary (CDN-cached). */
export async function fetchChapterIndex(
  slug: string,
  level: CefrLevel,
  count: number,
): Promise<ChapterIndexItem[]> {
  const ids = chapterIdsFor(count);
  const results = await Promise.all(
    ids.map(async (id, index) => {
      try {
        const chapter = await fetchChapter(slug, level, id);
        return {
          id,
          title: chapter.title?.trim() || chapterDisplayName(id),
          summary: chapter.summary?.trim() || undefined,
          index: chapter.index ?? index,
        } satisfies ChapterIndexItem;
      } catch {
        return {
          id,
          title: chapterDisplayName(id),
          index,
        } satisfies ChapterIndexItem;
      }
    }),
  );
  return results;
}

export { contentUrl, isRemoteContent };
