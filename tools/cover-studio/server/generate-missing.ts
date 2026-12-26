import fs from "node:fs/promises";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import OpenAI from "openai";
import sharp from "sharp";
import {
  ensureStudioDir,
  newGenerationId,
  readManifest,
  writeManifest,
  type Generation,
} from "./store.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOL_ROOT = path.resolve(here, "..");
const REPO_ROOT = path.resolve(TOOL_ROOT, "../..");
const OUT = path.join(REPO_ROOT, "data", "out");
const APP_COVERS = path.join(REPO_ROOT, "app", "public", "covers");
const APP_CATALOG = path.join(REPO_ROOT, "app", "public", "books", "catalog.json");
const OUT_CATALOG = path.join(OUT, "catalog.json");

function loadRootEnv(): void {
  const envPath = path.join(REPO_ROOT, ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadRootEnv();

const IMAGE_MODEL = (process.env.OPENAI_IMAGE_MODEL ?? "gpt-image-2").trim();
const PROMPT_MODEL = (process.env.OPENAI_PROMPT_MODEL ?? "gpt-4o-mini").trim();
const IMAGE_SIZE = (process.env.OPENAI_IMAGE_SIZE ?? "1024x1536").trim();
const DEFAULT_QUALITY = (process.env.OPENAI_IMAGE_QUALITY ?? "medium").trim() as
  | "low"
  | "medium"
  | "high";

const PAPER_COLORS = [
  "warm parchment cotton paper",
  "pale cool stone-grey cotton paper",
  "light sand craft paper",
] as const;

const FRAME_TYPES = [
  "a free-floating",
  "inside a thin circular medallion",
  "framed by a delicate arched border",
] as const;

const METALLIC_DETAILS = [
  "antique gold",
  "muted brass",
  "pale silver",
] as const;

const FALLBACK_ACCENTS = [
  "deep crimson",
  "muted Prussian blue",
  "forest green",
  "burnt sienna",
  "slate indigo",
  "terracotta",
] as const;

type BookMetaLite = {
  slug: string;
  title: string;
  author: string;
  gutenbergId?: number;
};

type CoverArtVars = {
  paperColor: string;
  frameType: string;
  centralSymbol: string;
  accentColor: string;
  metallicDetail: string;
};

type CliOptions = {
  dryRun: boolean;
  unselected: boolean;
  notGenerated: boolean;
  noSelect: boolean;
  limit: number | null;
  quality: "low" | "medium" | "high";
  slug: string | null;
};

function parseQuality(raw: string | undefined): "low" | "medium" | "high" {
  const v = (raw ?? DEFAULT_QUALITY).trim().toLowerCase();
  if (v === "low" || v === "medium" || v === "high") return v;
  return "medium";
}

function parseArgs(argv: string[]): CliOptions {
  let dryRun = false;
  let unselected = false;
  let notGenerated = false;
  let noSelect = false;
  let limit: number | null = null;
  let quality = parseQuality(undefined);
  let slug: string | null = null;

  for (const arg of argv) {
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--unselected") unselected = true;
    else if (arg === "--not-generated" || arg === "--never-generated") notGenerated = true;
    else if (arg === "--no-select") noSelect = true;
    else if (arg.startsWith("--limit=")) {
      const n = Number(arg.slice("--limit=".length));
      if (Number.isFinite(n) && n > 0) limit = Math.floor(n);
    } else if (arg.startsWith("--quality=")) {
      quality = parseQuality(arg.slice("--quality=".length));
    } else if (arg.startsWith("--slug=")) {
      slug = arg.slice("--slug=".length).trim() || null;
    }
  }

  return { dryRun, unselected, notGenerated, noSelect, limit, quality, slug };
}

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i += 1) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0;
  }
  return h;
}

function fallbackVars(book: BookMetaLite): CoverArtVars {
  const h = hashString(book.slug);
  return {
    paperColor: PAPER_COLORS[h % PAPER_COLORS.length],
    frameType: FRAME_TYPES[(h >> 2) % FRAME_TYPES.length],
    centralSymbol: `an iconic literary emblem representing "${book.title}"`,
    accentColor: FALLBACK_ACCENTS[(h >> 4) % FALLBACK_ACCENTS.length],
    metallicDetail: METALLIC_DETAILS[(h >> 6) % METALLIC_DETAILS.length],
  };
}

async function resolveArtVars(
  openai: OpenAI,
  book: BookMetaLite,
): Promise<CoverArtVars> {
  const fallback = fallbackVars(book);
  try {
    const completion = await openai.chat.completions.create({
      model: PROMPT_MODEL,
      temperature: 0.7,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: [
            "Return a JSON object with keys: paperColor, frameType, centralSymbol, accentColor, metallicDetail.",
            `paperColor must be one of: ${PAPER_COLORS.join(" | ")}.`,
            `frameType must be one of: ${FRAME_TYPES.join(" | ")}.`,
            `metallicDetail must be one of: ${METALLIC_DETAILS.join(" | ")}.`,
            "accentColor must be a short refined editorial color name (e.g. deep crimson, muted Prussian blue, forest green, burnt sienna, slate indigo).",
            "centralSymbol must be a concise, evocative 4-12 word English description of a single iconic scene or symbol from the book suitable for a vintage woodcut illustration (no text, no gore). Never depict a child or minor character; prefer objects, animals, landscapes, or adult figures.",
          ].join(" "),
        },
        {
          role: "user",
          content: `Book title: "${book.title}" by ${book.author}`,
        },
      ],
    });

    const content = completion.choices[0]?.message?.content;
    if (!content) return fallback;
    const parsed = JSON.parse(content) as Partial<CoverArtVars>;

    const paperColor = PAPER_COLORS.includes(
      parsed.paperColor as (typeof PAPER_COLORS)[number],
    )
      ? (parsed.paperColor as string)
      : fallback.paperColor;
    const frameType = FRAME_TYPES.includes(
      parsed.frameType as (typeof FRAME_TYPES)[number],
    )
      ? (parsed.frameType as string)
      : fallback.frameType;
    const metallicDetail = METALLIC_DETAILS.includes(
      parsed.metallicDetail as (typeof METALLIC_DETAILS)[number],
    )
      ? (parsed.metallicDetail as string)
      : fallback.metallicDetail;
    const accentColor =
      typeof parsed.accentColor === "string" && parsed.accentColor.trim()
        ? parsed.accentColor.trim()
        : fallback.accentColor;
    const centralSymbol =
      typeof parsed.centralSymbol === "string" && parsed.centralSymbol.trim()
        ? parsed.centralSymbol.trim()
        : fallback.centralSymbol;

    return {
      paperColor,
      frameType,
      centralSymbol,
      accentColor,
      metallicDetail,
    };
  } catch {
    return fallback;
  }
}

function formatAuthorForCover(raw: string): string {
  const primary = raw.split(";")[0]?.trim() ?? raw.trim();
  const cleaned = primary
    .replace(/\[[^\]]+\]/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/,\s*\d{3,4}-(\d{3,4})?\.?/g, "")
    .replace(/,\s*(graf|baron|sir|jr\.|sr\.)/gi, "")
    .trim();
  const parts = cleaned
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[1]} ${parts[0]}`.replace(/\s+/g, " ").trim();
  }
  return cleaned || raw.trim();
}

function buildSeriesPrompt(book: BookMetaLite, vars: CoverArtVars): string {
  const author = formatAuthorForCover(book.author);
  return `Modern minimalist literary book cover for "${book.title}" by ${author}. Textured ${vars.paperColor} background. In the center, ${vars.frameType} vintage woodcut and black ink illustration of ${vars.centralSymbol}, with subtle accents of ${vars.accentColor} and ${vars.metallicDetail}. Limited palette of deep charcoal black, ${vars.paperColor}, ${vars.accentColor}, and ${vars.metallicDetail}. Clean, commanding typography: "${book.title}" in tall, sophisticated dark charcoal serif capitals at the top, and "${author}" in sleek small caps at the bottom. High-end editorial book design, consistent series aesthetic, flat front cover, vertical 2:3 aspect ratio, no 3D mockup.`;
}

function pathToFileUrl(filePath: string): string {
  const resolved = path.resolve(filePath);
  const normalized = resolved.replace(/\\/g, "/");
  return normalized.startsWith("/")
    ? `file://${normalized}`
    : `file:///${normalized}`;
}

async function syncCatalogToApp(): Promise<void> {
  const { rebuildCatalog } = await import(
    pathToFileUrl(path.join(REPO_ROOT, "scripts/lib/catalog.ts"))
  );
  const threshold = Number(process.env.CEFR_PASS_THRESHOLD ?? "70");
  await rebuildCatalog(threshold);
  if (existsSync(OUT_CATALOG)) {
    await fs.mkdir(path.dirname(APP_CATALOG), { recursive: true });
    await fs.copyFile(OUT_CATALOG, APP_CATALOG);
  }
}

async function listTargetBooks(options: CliOptions): Promise<BookMetaLite[]> {
  const entries = await fs.readdir(OUT, { withFileTypes: true });
  const targets: BookMetaLite[] = [];

  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name === "pilot") continue;
    try {
      const raw = await fs.readFile(path.join(OUT, ent.name, "meta.json"), "utf8");
      const meta = JSON.parse(raw) as BookMetaLite;
      if (meta.gutenbergId == null) continue;
      if (options.slug && meta.slug !== options.slug) continue;

      if (options.slug) {
        targets.push(meta);
        continue;
      }

      if (options.notGenerated) {
        const manifest = await readManifest(REPO_ROOT, meta.slug);
        if (!manifest || manifest.generations.length === 0) targets.push(meta);
      } else if (options.unselected) {
        const manifest = await readManifest(REPO_ROOT, meta.slug);
        const hasSelected = Boolean(
          manifest?.generations.some((g) => g.selectedAsCover),
        );
        if (!hasSelected) targets.push(meta);
      } else {
        const coverFile = path.join(APP_COVERS, `${meta.gutenbergId}.jpg`);
        if (existsSync(coverFile)) continue;
        const manifest = await readManifest(REPO_ROOT, meta.slug);
        if (manifest && manifest.generations.length > 0) continue;
        targets.push(meta);
      }
    } catch {
      continue;
    }
  }

  targets.sort((a, b) => a.title.localeCompare(b.title));
  return options.limit != null ? targets.slice(0, options.limit) : targets;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const targets = await listTargetBooks(options);

  console.log(
    `Found ${targets.length} book(s) to generate (mode=${options.notGenerated ? "not-generated" : options.unselected ? "unselected" : "missing-file"}, select=${options.noSelect ? "no" : "yes"}, model=${IMAGE_MODEL}, quality=${options.quality}, size=${IMAGE_SIZE}).`,
  );

  if (targets.length === 0) return;

  if (options.dryRun) {
    for (const book of targets) {
      console.log(`  - [${book.gutenbergId}] ${book.slug} — "${book.title}" by ${book.author}`);
    }
    return;
  }

  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) {
    console.error("OPENAI_API_KEY missing. Set it in graded-readers/.env first.");
    process.exit(1);
  }

  const openai = new OpenAI({ apiKey: key });
  await fs.mkdir(APP_COVERS, { recursive: true });

  let generated = 0;
  let failed = 0;

  for (let i = 0; i < targets.length; i += 1) {
    const book = targets[i];
    const label = `[${i + 1}/${targets.length}] #${book.gutenbergId} ${book.slug}`;
    try {
      const vars = await resolveArtVars(openai, book);
      const prompt = buildSeriesPrompt(book, vars);
      console.log(`${label} → generating (${vars.centralSymbol})...`);

      const result = await openai.images.generate({
        model: IMAGE_MODEL,
        prompt,
        size: IMAGE_SIZE,
        quality: options.quality,
      });

      const b64 = result.data?.[0]?.b64_json;
      if (!b64) throw new Error("OpenAI returned no image data");

      const dir = await ensureStudioDir(REPO_ROOT, book.slug);
      const id = newGenerationId();
      const outputFile = `gen-${id}.png`;
      const outputPath = path.join(dir, outputFile);
      await fs.writeFile(outputPath, Buffer.from(b64, "base64"));

      let manifest = await readManifest(REPO_ROOT, book.slug);
      if (!manifest) {
        manifest = {
          slug: book.slug,
          gutenbergId: book.gutenbergId,
          title: book.title,
          author: book.author,
          generations: [],
        };
      }

      if (!options.noSelect) {
        for (const g of manifest.generations) {
          g.selectedAsCover = false;
        }
      }

      const generation: Generation = {
        id,
        createdAt: new Date().toISOString(),
        prompt,
        notes: options.noSelect ? "batch-series-generator-no-select" : "batch-series-generator",
        quality: options.quality,
        size: IMAGE_SIZE,
        referenceFile: null,
        outputFile,
        selectedAsCover: !options.noSelect,
      };
      manifest.generations.unshift(generation);
      await writeManifest(REPO_ROOT, manifest);

      if (!options.noSelect) {
        const destJpg = path.join(APP_COVERS, `${book.gutenbergId}.jpg`);
        await sharp(outputPath).jpeg({ quality: 90 }).toFile(destJpg);
        console.log(`  ✓ saved ${destJpg}`);
      } else {
        console.log(`  ✓ saved ${outputPath} (not selected)`);
      }
      generated += 1;
    } catch (err) {
      failed += 1;
      const message = err instanceof Error ? err.message : String(err);
      console.error(`  ✗ ${label} failed: ${message}`);
    }
  }

  if (generated > 0 && !options.noSelect) {
    await syncCatalogToApp();
  }

  console.log(`Done: generated=${generated} failed=${failed}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
