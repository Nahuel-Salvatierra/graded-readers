/**
 * Convert up to N multi-chapter books to full A2+B2 (≥70% every chapter).
 * Skips 1-chapter blobs and books already distribution-ready.
 * Prefers books closest to completion.
 *
 *   npm run convert:ready10
 */
import { spawn } from "node:child_process";
import { loadEnvFile } from "./lib/env.js";
import { ROOT } from "./lib/paths.js";

loadEnvFile();

process.env.CONVERT_LIMIT ??= "10";
process.env.CONVERT_MIN_SOURCE_CHAPTERS ??= "3";
process.env.CONVERT_MAX_SOURCE_CHAPTERS ??= "16";
process.env.CONVERT_REDO_FAILED ??= "1";
process.env.CONVERT_SKIP_GLOSS_FETCH ??= "1";
process.env.CEFR_PASS_THRESHOLD ??= "70";
delete process.env.CONVERT_HEURISTIC;

async function syncBooks(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["./node_modules/tsx/dist/cli.mjs", "scripts/sync-books-to-app.ts"],
      { stdio: "inherit", cwd: ROOT, env: process.env },
    );
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`sync-books exited ${code}`));
    });
  });
}

async function main(): Promise<void> {
  console.log(
    `Ready-batch: limit=${process.env.CONVERT_LIMIT} minCh=${process.env.CONVERT_MIN_SOURCE_CHAPTERS} maxCh=${process.env.CONVERT_MAX_SOURCE_CHAPTERS} redoFailed=${process.env.CONVERT_REDO_FAILED} threshold=${process.env.CEFR_PASS_THRESHOLD}%`,
  );
  const { runConvert } = await import("./convert-chapters.js");
  const result = await runConvert();
  await syncBooks();
  console.log(
    `Batch finished. touched=${result.booksTouched} written=${result.chaptersWritten} stillPending≈${result.pendingBooks}`,
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
