/**
 * Publish ready books + covers + dictionary to S3 (CloudFront optional invalidate).
 *
 * Targets (first CLI argument):
 *   staging (default) — every ready book, at the bucket root
 *   production        — only complete levels of books approved in Cover Studio,
 *                       under production/
 *
 * Env:
 *   CDN_BUCKET (required)
 *   CDN_PREFIX (optional, e.g. "" or "content")
 *   CLOUDFRONT_DISTRIBUTION_ID (optional)
 *   CEFR_PASS_THRESHOLD (default 70)
 *   AWS_REGION (optional)
 *
 * Layout on the bucket (same paths the app requests):
 *   books/catalog.json
 *   books/{slug}/meta.json
 *   books/{slug}/{a2|b2}/ch-NN.json
 *   covers/{gutenbergId}.jpg
 *   dictionaries/en-es.json
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import type { BookMeta, Catalog, CatalogEntry } from "../schemas/content.js";
import { readApprovals } from "./lib/approvals.js";
import { rebuildCatalog } from "./lib/catalog.js";
import { keepCompleteLevels } from "./lib/completeness.js";
import { loadEnvFile } from "./lib/env.js";
import { ensureDir, readJson, writeJson } from "./lib/fs.js";
import {
  APP_COVERS,
  DATA,
  OUT,
  ROOT,
  WORDLISTS,
} from "./lib/paths.js";

loadEnvFile();

const THRESHOLD = Number(process.env.CEFR_PASS_THRESHOLD ?? "70");
const BUCKET = (process.env.CDN_BUCKET ?? "").trim();
const TARGET = process.argv[2] ?? "staging";
const IS_PRODUCTION = TARGET === "production";
const PRODUCTION_DIR = "production";
const PREFIX = [
  (process.env.CDN_PREFIX ?? "").replace(/^\/+|\/+$/g, ""),
  IS_PRODUCTION ? PRODUCTION_DIR : "",
]
  .filter(Boolean)
  .join("/");
const DISTRIBUTION_ID = (process.env.CLOUDFRONT_DISTRIBUTION_ID ?? "").trim();
const STAGING = path.join(DATA, "cdn-staging");

async function copyDirJson(src: string, dest: string): Promise<void> {
  await ensureDir(dest);
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyDirJson(from, to);
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      await fs.copyFile(from, to);
    }
  }
}

async function publishBook(
  { slug, levels, chapterCounts }: CatalogEntry,
  booksDest: string,
): Promise<void> {
  const from = path.join(OUT, slug);
  const meta = await readJson<BookMeta>(path.join(from, "meta.json"));
  if (!meta) throw new Error(`Missing meta.json for ${slug}`);

  const dest = path.join(booksDest, slug);
  await ensureDir(dest);
  const publishedMeta: BookMeta = {
    ...meta,
    levels,
    chapterCounts: Object.fromEntries(
      levels.map((l) => [l, chapterCounts[l] ?? 0]),
    ) as BookMeta["chapterCounts"],
  };
  await writeJson(path.join(dest, "meta.json"), publishedMeta);
  for (const level of levels) {
    await copyDirJson(path.join(from, level), path.join(dest, level));
  }
}

async function clearDir(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true });
  await ensureDir(dir);
}

function s3Uri(extra: string): string {
  const parts = [BUCKET, PREFIX, extra].filter(Boolean);
  return `s3://${parts.join("/")}`;
}

function runAws(args: string[]): void {
  const result = spawnSync("aws", args, { stdio: "inherit", shell: true });
  if (result.status !== 0) {
    throw new Error(`aws ${args.join(" ")} failed (exit ${result.status})`);
  }
}

function cdnPath(extra: string): string {
  return `/${[PREFIX, extra].filter(Boolean).join("/")}`;
}

async function keepProductionBooks(
  books: CatalogEntry[],
): Promise<CatalogEntry[]> {
  const approvals = await readApprovals();
  return keepCompleteLevels(
    books.filter((book) => approvals[book.slug]?.status === "approved"),
  );
}

async function buildStaging(): Promise<number> {
  await clearDir(STAGING);
  const booksDest = path.join(STAGING, "books");
  const coversDest = path.join(STAGING, "covers");
  const dictDest = path.join(STAGING, "dictionaries");
  await ensureDir(booksDest);
  await ensureDir(coversDest);
  await ensureDir(dictDest);

  try {
    await fs.access(OUT);
  } catch {
    throw new Error(`Missing ${OUT}. Convert books first.`);
  }

  await rebuildCatalog(THRESHOLD);
  const catalog = await readJson<Catalog>(path.join(OUT, "catalog.json"));
  if (!catalog) throw new Error("Missing data/out/catalog.json");
  const books = IS_PRODUCTION
    ? await keepProductionBooks(catalog.books)
    : catalog.books;
  for (const book of books) await publishBook(book, booksDest);
  await writeJson(path.join(booksDest, "catalog.json"), { ...catalog, books });
  const coverNames = new Set(books.map((book) => `${book.gutenbergId}.jpg`));

  try {
    await fs.access(APP_COVERS);
    const covers = await fs.readdir(APP_COVERS);
    for (const name of covers) {
      if (!/\.(jpe?g|png|webp)$/i.test(name)) continue;
      if (IS_PRODUCTION && !coverNames.has(name)) continue;
      await fs.copyFile(
        path.join(APP_COVERS, name),
        path.join(coversDest, name),
      );
    }
  } catch {
    console.log("No covers directory — skip covers upload.");
  }

  const dictSrcCandidates = [
    path.join(WORDLISTS, "en-es.json"),
    path.join(WORDLISTS, "gloss-es.json"),
    path.join(ROOT, "app", "public", "dictionaries", "en-es.json"),
  ];
  for (const src of dictSrcCandidates) {
    try {
      await fs.access(src);
      await fs.copyFile(src, path.join(dictDest, "en-es.json"));
      console.log(`Staged dictionary from ${src}`);
      break;
    } catch {
      /* try next */
    }
  }

  console.log(`Staging ready: ${books.length} book(s) → ${STAGING}`);
  return books.length;
}

async function main(): Promise<void> {
  if (TARGET !== "staging" && TARGET !== "production") {
    throw new Error(`Unknown target "${TARGET}". Use staging or production.`);
  }
  if (!BUCKET) {
    throw new Error(
      "CDN_BUCKET is required. Example: CDN_BUCKET=my-bucket npm run publish:cdn",
    );
  }

  const published = await buildStaging();
  if (IS_PRODUCTION && published === 0) {
    throw new Error(
      "No approved books to publish. Approve them first with npm run covers:studio.",
    );
  }

  console.log(`Uploading to ${s3Uri("")} …`);
  runAws([
    "s3",
    "sync",
    STAGING,
    s3Uri(""),
    "--delete",
    ...(IS_PRODUCTION ? [] : ["--exclude", `${PRODUCTION_DIR}/*`]),
    "--cache-control",
    "public,max-age=86400",
  ]);

  // Catalog should revalidate sooner
  runAws([
    "s3",
    "cp",
    path.join(STAGING, "books", "catalog.json"),
    s3Uri("books/catalog.json"),
    "--cache-control",
    "public,max-age=60",
    "--content-type",
    "application/json",
  ]);

  if (DISTRIBUTION_ID) {
    console.log(`Invalidating CloudFront ${DISTRIBUTION_ID} …`);
    runAws([
      "cloudfront",
      "create-invalidation",
      "--distribution-id",
      DISTRIBUTION_ID,
      "--paths",
      cdnPath("books/catalog.json"),
      cdnPath("books/*"),
      cdnPath("covers/*"),
      cdnPath("dictionaries/*"),
    ]);
  } else {
    console.log(
      "No CLOUDFRONT_DISTRIBUTION_ID — skip invalidation (rely on cache TTLs).",
    );
  }

  console.log("CDN publish done.");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
