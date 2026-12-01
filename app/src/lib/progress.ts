import type { CefrLevel, ReadingProgress } from "../types";

const KEY = "graded-readers-progress-v1";

function readAll(): Record<string, ReadingProgress> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, ReadingProgress>;
  } catch {
    return {};
  }
}

function writeAll(data: Record<string, ReadingProgress>): void {
  localStorage.setItem(KEY, JSON.stringify(data));
}

function storageKey(slug: string, level: CefrLevel): string {
  return `${slug}:${level}`;
}

export function getProgress(
  slug: string,
  level: CefrLevel,
): ReadingProgress | null {
  return readAll()[storageKey(slug, level)] ?? null;
}

export function saveProgress(progress: ReadingProgress): void {
  const all = readAll();
  all[storageKey(progress.slug, progress.level)] = progress;
  writeAll(all);
}

export function getAnyProgress(slug: string): ReadingProgress | null {
  const all = readAll();
  const matches = Object.values(all).filter((p) => p.slug === slug);
  if (!matches.length) return null;
  return matches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

/** Most recently updated progress entries (one per slug). */
export function listRecentProgress(limit = 12): ReadingProgress[] {
  const all = readAll();
  const bySlug = new Map<string, ReadingProgress>();
  for (const p of Object.values(all)) {
    const prev = bySlug.get(p.slug);
    if (!prev || p.updatedAt > prev.updatedAt) bySlug.set(p.slug, p);
  }
  return [...bySlug.values()]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}
