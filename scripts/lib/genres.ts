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

type GenreRule = {
  id: Exclude<GenreId, "other">;
  match: (hay: string) => boolean;
};

const RULES: GenreRule[] = [
  {
    id: "novels",
    match: (hay) => hay.includes("category: novels"),
  },
  {
    id: "short_stories",
    match: (hay) =>
      hay.includes("short stories") ||
      hay.includes("category: short stories") ||
      hay.includes("short story"),
  },
  {
    id: "poetry",
    match: (hay) =>
      hay.includes("category: poetry") ||
      /\bpoetry\b/.test(hay) ||
      /\bpoems?\b/.test(hay) ||
      /\bverses?\b/.test(hay),
  },
  {
    id: "adventure",
    match: (hay) =>
      hay.includes("category: adventure") || /\badventure\b/.test(hay),
  },
  {
    id: "mystery",
    match: (hay) =>
      hay.includes("category: mystery") ||
      /\bmystery\b/.test(hay) ||
      /\bdetective\b/.test(hay) ||
      hay.includes("crime fiction"),
  },
  {
    id: "fantasy_scifi",
    match: (hay) =>
      hay.includes("science fiction") ||
      hay.includes("category: science fiction") ||
      /\bfantasy\b/.test(hay) ||
      hay.includes("category: fantasy"),
  },
  {
    id: "children",
    match: (hay) =>
      hay.includes("children & young adult") ||
      hay.includes("children's literature") ||
      hay.includes("children's stories") ||
      /\bjuvenile\b/.test(hay) ||
      hay.includes("young adult"),
  },
  {
    id: "classics",
    match: (hay) => hay.includes("classics of literature"),
  },
];

/** Map Gutenberg subjects + bookshelves to stable genre IDs. */
export function mapBookGenres(
  subjects: string[],
  bookshelves: string[],
): GenreId[] {
  const hay = [...subjects, ...bookshelves].join(" ").toLowerCase();
  const found: GenreId[] = [];
  for (const rule of RULES) {
    if (rule.match(hay)) found.push(rule.id);
  }
  return found.length > 0 ? found : ["other"];
}

export function isPoetryGenres(genres: readonly string[]): boolean {
  return (
    genres.includes("poetry") &&
    !genres.includes("novels") &&
    !genres.includes("short_stories")
  );
}

export function isPoetryBook(
  subjects: string[],
  bookshelves: string[] = [],
): boolean {
  return isPoetryGenres(mapBookGenres(subjects, bookshelves));
}
