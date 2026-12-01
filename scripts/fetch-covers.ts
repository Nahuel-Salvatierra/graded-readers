/**
 * One-time (or on-demand) download of Gutenberg covers into app/public/covers/{id}.jpg.
 * Runtime never hits the network for covers — only these local files.
 *
 *   npm run covers:fetch
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { Catalog } from "../schemas/content.js";
import { rebuildCatalog } from "./lib/catalog.js";
import { ensureDir, readJson, sleep } from "./lib/fs.js";
import { APP_COVERS, APP_BOOKS, OUT } from "./lib/paths.js";

const UA = "graded-readers-local/0.1 (cover cache; offline app)";
const THRESHOLD = Number(process.env.CEFR_PASS_THRESHOLD ?? "70");

async function downloadCover(id: number, dest: string): Promise<boolean> {
  const url = `https://www.gutenberg.org/cache/epub/${id}/pg${id}.cover.medium.jpg`;
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) return false;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 500) return false;
  await ensureDir(path.dirname(dest));
  await fs.writeFile(dest, buf);
  return true;
}

async function main(): Promise<void> {
  await ensureDir(APP_COVERS);
  await rebuildCatalog(THRESHOLD);

  const catalog =
    (await readJson<Catalog>(path.join(OUT, "catalog.json"))) ??
    (await readJson<Catalog>(path.join(APP_BOOKS, "catalog.json")));

  const books = catalog?.books ?? [];
  let saved = 0;
  let skipped = 0;
  const missing: number[] = [];

  for (const book of books) {
    const id = book.gutenbergId;
    if (id == null) continue;
    const dest = path.join(APP_COVERS, `${id}.jpg`);
    try {
      await fs.access(dest);
      skipped += 1;
      continue;
    } catch {
      /* download */
    }

    try {
      const ok = await downloadCover(id, dest);
      if (ok) {
        saved += 1;
        console.log(`  ✓ #${id} ${book.title.slice(0, 50)}`);
      } else {
        missing.push(id);
        console.log(`  ✗ #${id} no cover (drop manually as covers/${id}.jpg)`);
      }
    } catch (err: unknown) {
      missing.push(id);
      console.log(
        `  ✗ #${id} ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    await sleep(200);
  }

  // Refresh coverPath in catalog after downloads
  await rebuildCatalog(THRESHOLD);
  try {
    await fs.copyFile(
      path.join(OUT, "catalog.json"),
      path.join(APP_BOOKS, "catalog.json"),
    );
  } catch {
    /* books dir may be empty until sync */
  }

  console.log(
    `Covers: saved=${saved} already=${skipped} missing=${missing.length} → ${APP_COVERS}`,
  );
  if (missing.length) {
    console.log(`Manual drop: ${missing.map((id) => `${id}.jpg`).join(", ")}`);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
