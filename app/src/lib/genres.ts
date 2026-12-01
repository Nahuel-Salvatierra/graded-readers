export const GENRE_IDS = [
  "novels",
  "short_stories",
  "poetry",
  "adventure",
  "mystery",
  "fantasy_scifi",
  "children",
  "classics",
  "other",
] as const;

export type GenreId = (typeof GENRE_IDS)[number];

export const GENRE_LABELS: Record<GenreId, string> = {
  novels: "Novelas",
  short_stories: "Cuentos",
  poetry: "Poesía",
  adventure: "Aventura",
  mystery: "Misterio",
  fantasy_scifi: "Fantasía y sci-fi",
  children: "Infantil y juvenil",
  classics: "Clásicos",
  other: "Otros",
};

export function isGenreId(value: string): value is GenreId {
  return (GENRE_IDS as readonly string[]).includes(value);
}

export function genreLabel(id: string): string {
  return isGenreId(id) ? GENRE_LABELS[id] : id;
}
