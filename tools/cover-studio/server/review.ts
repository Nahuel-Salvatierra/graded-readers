import fs from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import {
  CefrLevelSchema,
  type BookMeta,
  type CatalogEntry,
  type CefrLevel,
  type Chapter,
} from "../../../schemas/content.js";
import {
  DecisionStatusSchema,
  readApprovals,
  saveDecision,
  type Approvals,
} from "../../../scripts/lib/approvals.js";
import { buildCatalogEntries } from "../../../scripts/lib/catalog.js";
import {
  getCompleteLevels,
  keepCompleteLevels,
} from "../../../scripts/lib/completeness.js";
import { getPublishableLevels } from "../../../scripts/lib/distribution-ready.js";
import { readJson } from "../../../scripts/lib/fs.js";
import { OUT } from "../../../scripts/lib/paths.js";
import type { ReviewBook, ReviewChapter } from "../src/reviewTypes.js";

const SLUG_PATTERN = /^[a-z0-9-]+$/;

function passThreshold(): number {
  return Number(process.env.CEFR_PASS_THRESHOLD ?? "70");
}

async function readChapters(slug: string, level: CefrLevel): Promise<Chapter[]> {
  const dir = path.join(OUT, slug, level);
  const files = (await fs.readdir(dir))
    .filter((file) => /^ch-\d+\.json$/.test(file))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const chapters = await Promise.all(
    files.map((file) => readJson<Chapter>(path.join(dir, file))),
  );
  return chapters.filter((chapter) => chapter !== null);
}

async function hasChapterFiles(slug: string, level: CefrLevel): Promise<boolean> {
  try {
    const files = await fs.readdir(path.join(OUT, slug, level));
    return files.some((file) => /^ch-\d+\.json$/.test(file));
  } catch {
    return false;
  }
}

async function toLevelStatus(
  entry: CatalogEntry,
): Promise<ReviewBook["levelStatus"]> {
  const result = {} as ReviewBook["levelStatus"];
  for (const level of CefrLevelSchema.options) {
    if (entry.levels.includes(level)) {
      result[level] = "complete";
    } else {
      result[level] = (await hasChapterFiles(entry.slug, level))
        ? "incomplete"
        : "missing";
    }
  }
  return result;
}

async function toReviewBook(
  entry: CatalogEntry,
  approvals: Approvals,
): Promise<ReviewBook> {
  const decision = approvals[entry.slug];
  const minApprovalPct: ReviewBook["minApprovalPct"] = {};
  let lastCheckedAt = "";
  for (const level of entry.levels) {
    const chapters = await readChapters(entry.slug, level);
    minApprovalPct[level] = Math.min(
      ...chapters.map((chapter) => chapter.cefrCheck?.approvalPct ?? 0),
    );
    for (const chapter of chapters) {
      const checkedAt = chapter.cefrCheck?.checkedAt ?? "";
      if (checkedAt > lastCheckedAt) lastCheckedAt = checkedAt;
    }
  }
  return {
    slug: entry.slug,
    title: entry.title,
    author: entry.author,
    gutenbergId: entry.gutenbergId,
    hasCover: Boolean(entry.coverPath),
    levels: entry.levels,
    levelStatus: await toLevelStatus(entry),
    chapterCounts: entry.chapterCounts,
    minApprovalPct,
    status: decision?.status ?? "pending",
    decidedAt: decision?.decidedAt,
    changedSinceDecision: decision ? lastCheckedAt > decision.decidedAt : false,
  };
}

export function createReviewRouter(): Router {
  const router = Router();

  router.get("/books", async (_req, res) => {
    try {
      const approvals = await readApprovals();
      const entries = await buildCatalogEntries(passThreshold());
      const completeEntries = await keepCompleteLevels(entries);
      const books: ReviewBook[] = await Promise.all(
        completeEntries.map((entry) => toReviewBook(entry, approvals)),
      );
      res.json({ books, incompleteCount: entries.length - books.length });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  router.get("/books/:slug/:level", async (req, res) => {
    try {
      const { slug } = req.params;
      const level = CefrLevelSchema.safeParse(req.params.level);
      if (!SLUG_PATTERN.test(slug) || !level.success) {
        res.status(400).json({ error: "Libro o nivel inválido" });
        return;
      }
      const chapters: ReviewChapter[] = (
        await readChapters(slug, level.data)
      ).map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        text: chapter.text,
        originalText: chapter.originalText ?? "",
        approvalPct: chapter.cefrCheck?.approvalPct ?? 0,
        summary: chapter.cefrCheck?.summary ?? "",
      }));
      res.json({ chapters });
    } catch (err) {
      res.status(404).json({ error: String(err) });
    }
  });

  router.put("/books/:slug", async (req, res) => {
    try {
      const { slug } = req.params;
      const status = DecisionStatusSchema.nullable().safeParse(req.body.status);
      if (!SLUG_PATTERN.test(slug) || !status.success) {
        res.status(400).json({ error: "Libro o estado inválido" });
        return;
      }
      if (status.data === "approved") {
        const { levels } = await getPublishableLevels(
          path.join(OUT, slug),
          passThreshold(),
        );
        const meta = await readJson<BookMeta>(path.join(OUT, slug, "meta.json"));
        const completeLevels = await getCompleteLevels({
          slug,
          gutenbergId: meta?.gutenbergId,
          levels,
        });
        if (completeLevels.length === 0) {
          res.status(409).json({
            error: "Este libro no tiene ningún nivel completo para publicar",
          });
          return;
        }
      }
      const approvals = await saveDecision(slug, status.data);
      res.json({
        status: approvals[slug]?.status ?? "pending",
        decidedAt: approvals[slug]?.decidedAt,
      });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  return router;
}
