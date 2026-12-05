/**
 * Export one graded book to a clean sellable PDF.
 *
 *   npm run export:pdf -- --slug 11-alice-s-adventures-in-wonderland --level a2
 *   npm run export:pdf -- --slug 103-around-the-world-in-eighty-days --level b2 --out data/pdf/custom.pdf
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import PDFDocument from "pdfkit";
import type { BookMeta, CefrLevel, Chapter } from "../schemas/content.js";
import { ensureDir, readJson } from "./lib/fs.js";
import { OUT, ROOT } from "./lib/paths.js";

const PDF_DIR = path.join(ROOT, "data", "pdf");

type CliArgs = {
  slug?: string;
  level: CefrLevel;
  out?: string;
};

function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = { level: "a2" };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === "--slug" && value) {
      out.slug = value;
      i += 1;
    } else if (key === "--level" && value) {
      if (value !== "a2" && value !== "b2") {
        throw new Error(`Invalid --level "${value}". Use a2 or b2.`);
      }
      out.level = value;
      i += 1;
    } else if (key === "--out" && value) {
      out.out = value;
      i += 1;
    }
  }
  return out;
}

function displayAuthor(author: string): string {
  const withoutDates = author.replace(/,?\s*\d{4}\s*[-–]\s*\d{4}\s*$/, "").trim();
  const parts = withoutDates.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts.slice(1).join(" ")} ${parts[0]}`.trim();
  }
  return withoutDates || author;
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 0 && !/^[\u00a0\s]+$/.test(p));
}

async function loadChapters(slug: string, level: CefrLevel): Promise<Chapter[]> {
  const dir = path.join(OUT, slug, level);
  let entries: string[];
  try {
    entries = await fsp.readdir(dir);
  } catch {
    throw new Error(`Chapter directory not found: ${dir}`);
  }

  const files = entries
    .filter((name) => /^ch-\d+\.json$/i.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const chapters: Chapter[] = [];
  for (const file of files) {
    const fullPath = path.join(dir, file);
    const chapter = await readJson<Chapter>(fullPath);
    if (!chapter) {
      console.warn(`Warning: could not read ${fullPath}`);
      continue;
    }
    if (!chapter.text || !chapter.text.trim()) {
      console.warn(`Warning: skipping empty chapter ${file}`);
      continue;
    }
    chapters.push(chapter);
  }
  return chapters;
}

function resolveOutPath(slug: string, level: CefrLevel, outArg?: string): string {
  if (outArg) {
    return path.isAbsolute(outArg) ? outArg : path.join(ROOT, outArg);
  }
  return path.join(PDF_DIR, `${slug}-${level}.pdf`);
}

async function exportBookPdf(args: CliArgs): Promise<string> {
  if (!args.slug) {
    throw new Error("Missing required --slug <book-slug>");
  }

  const metaPath = path.join(OUT, args.slug, "meta.json");
  const meta = await readJson<BookMeta>(metaPath);
  if (!meta) {
    throw new Error(`Book meta not found: ${metaPath}`);
  }
  if (!meta.levels.includes(args.level)) {
    throw new Error(
      `Level ${args.level} is not available for ${args.slug}. Levels: ${meta.levels.join(", ")}`,
    );
  }

  const chapters = await loadChapters(args.slug, args.level);
  if (chapters.length === 0) {
    throw new Error(`No chapters with text found for ${args.slug} / ${args.level}`);
  }
  const outPath = resolveOutPath(args.slug, args.level, args.out);
  await ensureDir(path.dirname(outPath));

  const levelLabel = args.level.toUpperCase();
  const author = displayAuthor(meta.author);
  const margin = 54;
  const pageHeight = 792;
  const contentWidth = 612 - margin * 2;

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "LETTER",
      bufferPages: true,
      margins: { top: margin, bottom: margin + 18, left: margin, right: margin },
      info: {
        Title: `${meta.title} (${levelLabel})`,
        Author: author,
        Subject: `CEFR ${levelLabel} graded reader`,
        Creator: "graded-readers export:pdf",
      },
    });

    const stream = fs.createWriteStream(outPath);
    doc.pipe(stream);
    stream.on("finish", () => resolve());
    stream.on("error", reject);
    doc.on("error", reject);

    // Title page
    doc.moveDown(6);
    doc
      .font("Times-Bold")
      .fontSize(28)
      .fillColor("#111111")
      .text(meta.title, { align: "center", width: contentWidth });
    doc.moveDown(1.2);
    doc
      .font("Times-Roman")
      .fontSize(14)
      .text(author, { align: "center", width: contentWidth });
    doc.moveDown(2);
    doc
      .font("Times-Bold")
      .fontSize(16)
      .text(`CEFR ${levelLabel}`, { align: "center", width: contentWidth });
    doc.moveDown(0.8);
    doc
      .font("Times-Italic")
      .fontSize(12)
      .text("Simplified English graded reader", {
        align: "center",
        width: contentWidth,
      });
    doc.moveDown(4);
    doc
      .font("Times-Roman")
      .fontSize(9)
      .fillColor("#444444")
      .text(meta.publicDomainNote, {
        align: "center",
        width: contentWidth,
      });
    doc.fillColor("#000000");

    // Table of contents
    doc.addPage();
    doc
      .font("Times-Bold")
      .fontSize(18)
      .text("Contents", { align: "left", width: contentWidth });
    doc.moveDown(1);
    doc.font("Times-Roman").fontSize(12);
    for (const chapter of chapters) {
      const label = chapter.title?.trim() || chapter.id;
      doc.text(label, {
        width: contentWidth,
        align: "left",
        paragraphGap: 4,
      });
    }

    // Chapters
    for (const chapter of chapters) {
      doc.addPage();
      const title = chapter.title?.trim() || chapter.id;
      doc
        .font("Times-Bold")
        .fontSize(16)
        .fillColor("#111111")
        .text(title, { width: contentWidth, align: "left" });
      doc.moveDown(1);

      const paragraphs = splitParagraphs(chapter.text);
      doc.font("Times-Roman").fontSize(12).fillColor("#000000");
      for (const paragraph of paragraphs) {
        doc.text(paragraph, {
          width: contentWidth,
          align: "left",
          paragraphGap: 10,
          lineGap: 3,
        });
      }
    }

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      doc.save();
      doc
        .font("Times-Roman")
        .fontSize(9)
        .fillColor("#666666")
        .text(String(i + 1), margin, pageHeight - 36, {
          width: contentWidth,
          align: "center",
          lineBreak: false,
        });
      doc.restore();
    }

    doc.end();
  });

  return outPath;
}

async function main(): Promise<void> {
  try {
    const args = parseArgs(process.argv.slice(2));
    const outPath = await exportBookPdf(args);
    console.log(outPath);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
    process.exitCode = 1;
  }
}

main();
