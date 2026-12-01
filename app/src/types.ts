export type CefrLevel = "a2" | "b2";

export type Gloss = {
  word: string;
  lemma?: string;
  glossEs: string;
};

export type SentenceNote = {
  index: number;
  ok: boolean;
  issue?: string;
};

export type CefrCheck = {
  targetLevel: CefrLevel;
  approvalPct: number;
  verdict: "pass" | "fail" | "needs_rewrite";
  passesUsed: 1 | 2;
  sentenceNotes?: SentenceNote[];
  summary: string;
  checkedAt: string;
  judgeModel: string;
};

export type Chapter = {
  id: string;
  index: number;
  title: string;
  level: CefrLevel;
  summary?: string;
  text: string;
  originalText?: string;
  glosses: Gloss[];
  cefrCheck?: CefrCheck;
};

export type BookMeta = {
  slug: string;
  gutenbergId?: number;
  title: string;
  author: string;
  language: "en";
  sourceUrl?: string;
  publicDomainNote: string;
  levels: CefrLevel[];
  chapterCounts: Partial<Record<CefrLevel, number>>;
};

export type CatalogEntry = {
  slug: string;
  title: string;
  author: string;
  levels: CefrLevel[];
  chapterCounts: Record<string, number>;
  gutenbergId?: number;
  addedAt?: string;
  coverPath?: string;
  genres?: string[];
};

export type Catalog = {
  generatedAt: string;
  books: CatalogEntry[];
};

export type ReadingProgress = {
  slug: string;
  level: CefrLevel;
  chapterId: string;
  percent: number;
  updatedAt: string;
};
