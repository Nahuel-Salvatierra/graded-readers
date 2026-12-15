import { z } from "zod";

export const CefrLevelSchema = z.enum(["a2", "b2"]);
export type CefrLevel = z.infer<typeof CefrLevelSchema>;

export const GlossSchema = z.object({
  word: z.string().min(1),
  lemma: z.string().min(1).optional(),
  glossEs: z.string().min(1),
});
export type Gloss = z.infer<typeof GlossSchema>;

export const SentenceNoteSchema = z.object({
  index: z.number().int().nonnegative(),
  ok: z.boolean(),
  issue: z.string().optional(),
  quote: z.string().optional(),
  rewriteHint: z.string().optional(),
});
export type SentenceNote = z.infer<typeof SentenceNoteSchema>;

export const CefrCheckSchema = z.object({
  targetLevel: CefrLevelSchema,
  approvalPct: z.number().min(0).max(100),
  verdict: z.enum(["pass", "fail", "needs_rewrite"]),
  passesUsed: z.union([z.literal(1), z.literal(2)]),
  sentenceNotes: z.array(SentenceNoteSchema).optional(),
  mustKeep: z.array(z.string()).optional(),
  doNot: z.array(z.string()).optional(),
  summary: z.string(),
  checkedAt: z.string(),
  judgeModel: z.string().min(1),
  /** Cumulative real-judge fail verdicts for this chapter. */
  failCount: z.number().int().nonnegative().optional(),
  /** Cumulative applied rewrite passes (Grok Task / rewrite pipeline). */
  rewriteCount: z.number().int().nonnegative().optional(),
  /**
   * Set when failCount reaches 2 or rewriteCount reaches 3;
   * needs a stronger model / manual review.
   */
  critical: z.boolean().optional(),
});
export type CefrCheck = z.infer<typeof CefrCheckSchema>;

export const ChapterSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().nonnegative(),
  title: z.string().min(1),
  level: CefrLevelSchema,
  summary: z.string().optional(),
  text: z.string().min(1),
  originalText: z.string().optional(),
  glosses: z.array(GlossSchema).default([]),
  cefrCheck: CefrCheckSchema.optional(),
});
export type Chapter = z.infer<typeof ChapterSchema>;

export const BookMetaSchema = z.object({
  slug: z.string().min(1),
  gutenbergId: z.number().int().positive().optional(),
  title: z.string().min(1),
  author: z.string().min(1),
  language: z.literal("en"),
  sourceUrl: z.string().url().optional(),
  publicDomainNote: z.string().min(1),
  levels: z.array(CefrLevelSchema).min(1),
  chapterCounts: z.record(CefrLevelSchema, z.number().int().nonnegative()),
});
export type BookMeta = z.infer<typeof BookMetaSchema>;

export const CatalogEntrySchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  author: z.string().min(1),
  levels: z.array(CefrLevelSchema),
  chapterCounts: z.record(z.string(), z.number().int().nonnegative()),
  gutenbergId: z.number().int().positive().optional(),
  addedAt: z.string().optional(),
  coverPath: z.string().optional(),
  genres: z.array(z.string()).default([]),
});
export type CatalogEntry = z.infer<typeof CatalogEntrySchema>;

export const CatalogSchema = z.object({
  generatedAt: z.string(),
  books: z.array(CatalogEntrySchema),
});
export type Catalog = z.infer<typeof CatalogSchema>;

export const ManifestEntrySchema = z.object({
  gutenbergId: z.number().int().positive(),
  title: z.string(),
  author: z.string(),
  language: z.string(),
  subjects: z.array(z.string()).default([]),
  downloadUrl: z.string().optional(),
  localPath: z.string().optional(),
  charCount: z.number().int().nonnegative().optional(),
  status: z.enum([
    "listed",
    "downloaded",
    "failed",
    "skipped",
    "converted",
  ]),
  error: z.string().optional(),
  updatedAt: z.string(),
});
export type ManifestEntry = z.infer<typeof ManifestEntrySchema>;

export const ManifestSchema = z.object({
  updatedAt: z.string(),
  entries: z.array(ManifestEntrySchema),
});
export type Manifest = z.infer<typeof ManifestSchema>;
