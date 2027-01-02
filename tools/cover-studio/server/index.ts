import fs from "node:fs/promises";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import multer from "multer";
import OpenAI, { toFile } from "openai";
import sharp from "sharp";
import { createServer as createViteServer } from "vite";
import { buildCoverPrompt } from "./prompt.js";
import { createReviewRouter } from "./review.js";
import { loadHiddenGutenbergIds } from "../../../scripts/lib/catalog.js";
import {
  ensureStudioDir,
  newGenerationId,
  readManifest,
  studioDir,
  writeManifest,
  type BookStudioManifest,
  type Generation,
} from "./store.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOL_ROOT = path.resolve(here, "..");
const REPO_ROOT = path.resolve(TOOL_ROOT, "../..");
const OUT = path.join(REPO_ROOT, "data", "out");
const APP_COVERS = path.join(REPO_ROOT, "app", "public", "covers");
const APP_CATALOG = path.join(REPO_ROOT, "app", "public", "books", "catalog.json");
const OUT_CATALOG = path.join(OUT, "catalog.json");
const PORT = Number(process.env.COVER_STUDIO_PORT ?? "5177");
const IMAGE_MODEL = (process.env.OPENAI_IMAGE_MODEL ?? "gpt-image-2").trim();
const DEFAULT_IMAGE_QUALITY = (
  process.env.OPENAI_IMAGE_QUALITY ?? "medium"
).trim() as "low" | "medium" | "high";
const IMAGE_SIZE = (process.env.OPENAI_IMAGE_SIZE ?? "1024x1536").trim();

function parseImageQuality(raw: unknown): "low" | "medium" | "high" {
  const value = String(raw ?? DEFAULT_IMAGE_QUALITY).trim().toLowerCase();
  if (value === "low" || value === "medium" || value === "high") return value;
  return DEFAULT_IMAGE_QUALITY === "low" ||
    DEFAULT_IMAGE_QUALITY === "medium" ||
    DEFAULT_IMAGE_QUALITY === "high"
    ? DEFAULT_IMAGE_QUALITY
    : "medium";
}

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

type BookMetaLite = {
  slug: string;
  title: string;
  author: string;
  gutenbergId?: number;
};

type BookListItem = BookMetaLite & {
  hasCover: boolean;
  generationCount: number;
  hasSelectedCover: boolean;
};

async function listBooks(): Promise<BookListItem[]> {
  const hiddenIds = await loadHiddenGutenbergIds();
  const entries = await fs.readdir(OUT, { withFileTypes: true });
  const books: BookListItem[] = [];
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name === "pilot") continue;
    try {
      const raw = await fs.readFile(path.join(OUT, ent.name, "meta.json"), "utf8");
      const meta = JSON.parse(raw) as BookMetaLite;
      if (meta.gutenbergId != null && hiddenIds.has(meta.gutenbergId)) continue;
      const manifest = await readManifest(REPO_ROOT, meta.slug);
      const hasCover =
        meta.gutenbergId != null &&
        existsSync(path.join(APP_COVERS, `${meta.gutenbergId}.jpg`));
      const hasSelectedCover = Boolean(
        manifest?.generations.some((g) => g.selectedAsCover),
      );
      books.push({
        slug: meta.slug,
        title: meta.title,
        author: meta.author,
        gutenbergId: meta.gutenbergId,
        hasCover,
        generationCount: manifest?.generations.length ?? 0,
        hasSelectedCover,
      });
    } catch {
      // skip broken metas
    }
  }
  books.sort((a, b) => a.title.localeCompare(b.title));
  return books;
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

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
});

const STUDIO_BASE = "/cover-studio";
const UPLOAD_WIDTH = 1024;
const UPLOAD_HEIGHT = 1536;

async function readBookMeta(slug: string): Promise<BookMetaLite> {
  const raw = await fs.readFile(path.join(OUT, slug, "meta.json"), "utf8");
  return JSON.parse(raw) as BookMetaLite;
}

async function readOrCreateManifest(
  meta: BookMetaLite,
): Promise<BookStudioManifest> {
  const manifest = await readManifest(REPO_ROOT, meta.slug);
  return (
    manifest ?? {
      slug: meta.slug,
      gutenbergId: meta.gutenbergId,
      title: meta.title,
      author: meta.author,
      generations: [],
    }
  );
}

async function normalizeUploadedCover(buffer: Buffer): Promise<Buffer | null> {
  try {
    return await sharp(buffer)
      .rotate()
      .resize(UPLOAD_WIDTH, UPLOAD_HEIGHT, { fit: "cover" })
      .flatten({ background: "#ffffff" })
      .png()
      .toBuffer();
  } catch {
    return null;
  }
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/", (_req, res) => {
    res.redirect(302, `${STUDIO_BASE}/`);
  });

  // Serve studio under /cover-studio/* by stripping the prefix for handlers below.
  app.use((req, _res, next) => {
    if (req.url === STUDIO_BASE || req.url.startsWith(`${STUDIO_BASE}/`)) {
      req.url = req.url.slice(STUDIO_BASE.length) || "/";
    }
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      hasOpenAiKey: Boolean(process.env.OPENAI_API_KEY?.trim()),
    });
  });

  app.use("/api/review", createReviewRouter());

  app.get("/api/books", async (_req, res) => {
    try {
      res.json({ books: await listBooks() });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.get("/api/books/:slug", async (req, res) => {
    try {
      const meta = await readBookMeta(req.params.slug);
      const manifest = await readOrCreateManifest(meta);
      const currentCover =
        meta.gutenbergId != null &&
        existsSync(path.join(APP_COVERS, `${meta.gutenbergId}.jpg`))
          ? `${STUDIO_BASE}/api/current-cover/${meta.gutenbergId}`
          : null;
      res.json({ meta, manifest, currentCover });
    } catch (err) {
      res.status(404).json({ error: String(err) });
    }
  });

  app.get("/api/current-cover/:gutenbergId.jpg", (req, res) => {
    const file = path.join(APP_COVERS, `${req.params.gutenbergId}.jpg`);
    if (!existsSync(file)) {
      res.status(404).end();
      return;
    }
    res.sendFile(file);
  });

  app.get("/api/current-cover/:gutenbergId", (req, res) => {
    const file = path.join(APP_COVERS, `${req.params.gutenbergId}.jpg`);
    if (!existsSync(file)) {
      res.status(404).end();
      return;
    }
    res.type("image/jpeg").sendFile(file);
  });

  app.get("/api/gens/:slug/:file", (req, res) => {
    const file = path.join(studioDir(REPO_ROOT, req.params.slug), req.params.file);
    if (!existsSync(file)) {
      res.status(404).end();
      return;
    }
    res.sendFile(file);
  });

  app.post(
    "/api/books/:slug/generate",
    upload.single("reference"),
    async (req, res) => {
      try {
        const key = process.env.OPENAI_API_KEY?.trim();
        if (!key) {
          res.status(400).json({
            error:
              "OPENAI_API_KEY missing. Add it to the repo root .env and restart cover studio.",
          });
          return;
        }

        const slug = String(req.params.slug);
        const notes = String(req.body.notes ?? "");
        const quality = parseImageQuality(req.body.quality);
        const meta = await readBookMeta(slug);
        const dir = await ensureStudioDir(REPO_ROOT, slug);
        const id = newGenerationId();
        const hasReference = Boolean(req.file?.buffer?.length);
        let referenceFile: string | null = null;

        if (hasReference && req.file) {
          referenceFile = `ref-${id}${path.extname(req.file.originalname) || ".png"}`;
          await fs.writeFile(path.join(dir, referenceFile), req.file.buffer);
        }

        const prompt = buildCoverPrompt({
          title: meta.title,
          author: meta.author,
          notes,
          hasReference,
        });

        const openai = new OpenAI({ apiKey: key });
        const outputFile = `gen-${id}.png`;
        const outputPath = path.join(dir, outputFile);

        if (hasReference && req.file) {
          const image = await toFile(req.file.buffer, referenceFile ?? "ref.png", {
            type: req.file.mimetype || "image/png",
          });
          const result = await openai.images.edit({
            model: IMAGE_MODEL,
            image,
            prompt,
            size: IMAGE_SIZE,
            quality,
          });
          const b64 = result.data?.[0]?.b64_json;
          if (!b64) throw new Error("OpenAI returned no image data");
          await fs.writeFile(outputPath, Buffer.from(b64, "base64"));
        } else {
          const result = await openai.images.generate({
            model: IMAGE_MODEL,
            prompt,
            size: IMAGE_SIZE,
            quality,
          });
          const b64 = result.data?.[0]?.b64_json;
          if (!b64) throw new Error("OpenAI returned no image data");
          await fs.writeFile(outputPath, Buffer.from(b64, "base64"));
        }

        const manifest = await readOrCreateManifest(meta);

        const generation: Generation = {
          id,
          createdAt: new Date().toISOString(),
          prompt,
          notes,
          quality,
          size: IMAGE_SIZE,
          referenceFile,
          outputFile,
          selectedAsCover: false,
        };
        manifest.generations.unshift(generation);
        await writeManifest(REPO_ROOT, manifest);

        res.json({ generation, manifest });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    "/api/books/:slug/upload",
    upload.single("image"),
    async (req, res) => {
      try {
        if (!req.file?.buffer?.length) {
          res.status(400).json({ error: "Falta la imagen" });
          return;
        }
        const cover = await normalizeUploadedCover(req.file.buffer);
        if (!cover) {
          res.status(400).json({
            error: "No se pudo leer la imagen. Usá un archivo JPG, PNG o WebP.",
          });
          return;
        }

        const meta = await readBookMeta(String(req.params.slug));
        const dir = await ensureStudioDir(REPO_ROOT, meta.slug);
        const id = newGenerationId();
        const outputFile = `upload-${id}.png`;
        await fs.writeFile(path.join(dir, outputFile), cover);

        const manifest = await readOrCreateManifest(meta);
        const generation: Generation = {
          id,
          createdAt: new Date().toISOString(),
          prompt: "",
          notes: "",
          source: "upload",
          size: `${UPLOAD_WIDTH}x${UPLOAD_HEIGHT}`,
          referenceFile: null,
          outputFile,
          selectedAsCover: false,
        };
        manifest.generations.unshift(generation);
        await writeManifest(REPO_ROOT, manifest);

        res.json({ generation, manifest });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        res.status(500).json({ error: message });
      }
    },
  );

  app.post("/api/books/:slug/select", async (req, res) => {
    try {
      const slug = req.params.slug;
      const generationId = String(req.body.generationId ?? "");
      if (!generationId) {
        res.status(400).json({ error: "generationId required" });
        return;
      }

      const metaRaw = await fs.readFile(
        path.join(OUT, slug, "meta.json"),
        "utf8",
      );
      const meta = JSON.parse(metaRaw) as BookMetaLite;
      if (meta.gutenbergId == null) {
        res.status(400).json({
          error: "Book has no gutenbergId; cannot write app/public/covers/{id}.jpg",
        });
        return;
      }

      const manifest = await readManifest(REPO_ROOT, slug);
      if (!manifest) {
        res.status(404).json({ error: "No generations for this book" });
        return;
      }
      const generation = manifest.generations.find((g) => g.id === generationId);
      if (!generation) {
        res.status(404).json({ error: "Generation not found" });
        return;
      }

      const src = path.join(studioDir(REPO_ROOT, slug), generation.outputFile);
      if (!existsSync(src)) {
        res.status(404).json({ error: "Generation file missing on disk" });
        return;
      }

      await fs.mkdir(APP_COVERS, { recursive: true });
      const dest = path.join(APP_COVERS, `${meta.gutenbergId}.jpg`);
      await sharp(src).jpeg({ quality: 90 }).toFile(dest);

      for (const g of manifest.generations) {
        g.selectedAsCover = g.id === generationId;
      }
      await writeManifest(REPO_ROOT, manifest);
      await syncCatalogToApp();

      res.json({
        ok: true,
        coverPath: `/covers/${meta.gutenbergId}.jpg`,
        manifest,
      });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  const vite = await createViteServer({
    root: TOOL_ROOT,
    base: `${STUDIO_BASE}/`,
    server: { middlewareMode: true },
    appType: "custom",
  });

  // HTML shell (URL already stripped to /)
  app.get(["/", "/index.html"], async (_req, res, next) => {
    try {
      const htmlPath = path.join(TOOL_ROOT, "index.html");
      let html = await fs.readFile(htmlPath, "utf8");
      html = await vite.transformIndexHtml(`${STUDIO_BASE}/`, html);
      res.status(200).set({ "Content-Type": "text/html" }).end(html);
    } catch (err) {
      vite.ssrFixStacktrace(err as Error);
      next(err);
    }
  });

  // Restore public /cover-studio prefix for Vite-managed assets.
  app.use((req, _res, next) => {
    if (!req.url.startsWith("/api/")) {
      req.url = `${STUDIO_BASE}${req.url.startsWith("/") ? req.url : `/${req.url}`}`;
    }
    next();
  });
  app.use(vite.middlewares);

  app.listen(PORT, () => {
    console.log(`Cover studio → http://localhost:${PORT}${STUDIO_BASE}/`);
    console.log(`Image model: ${IMAGE_MODEL}`);
    console.log(
      process.env.OPENAI_API_KEY?.trim()
        ? "OPENAI_API_KEY loaded"
        : "OPENAI_API_KEY missing — set it in repo .env",
    );
  });
}

createApp().catch((err) => {
  console.error(err);
  process.exit(1);
});
