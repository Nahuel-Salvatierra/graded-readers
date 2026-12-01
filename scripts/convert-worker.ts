/**
 * Background loop: convert pending chapters, sync to app/public/books, sleep, repeat.
 * Resume-safe. Stop with Ctrl+C.
 *
 *   npm run convert:worker
 *   CONVERT_HEURISTIC=1 CONVERT_POLL_MS=5000 npm run convert:worker
 */
import { runConvert } from "./convert-chapters.js";
import { sleep } from "./lib/fs.js";

const POLL_MS = Number(process.env.CONVERT_POLL_MS ?? "10000");

async function syncBooks(): Promise<void> {
  const { spawn } = await import("node:child_process");
  const { ROOT } = await import("./lib/paths.js");
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["./node_modules/tsx/dist/cli.mjs", "scripts/sync-books-to-app.ts"],
      {
        stdio: "inherit",
        cwd: ROOT,
      },
    );
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`sync-books exited ${code}`));
    });
  });
}

async function main(): Promise<void> {
  console.log(
    `Convert worker started (poll ${POLL_MS}ms). Ctrl+C to stop.`,
  );
  for (;;) {
    try {
      const result = await runConvert();
      await syncBooks();
      if (result.chaptersWritten === 0 && result.pendingBooks === 0) {
        console.log(`Idle — nothing pending. Sleeping ${POLL_MS}ms…`);
      } else {
        console.log(`Cycle done. Sleeping ${POLL_MS}ms…`);
      }
    } catch (err) {
      console.error("Worker cycle error:", err);
    }
    await sleep(POLL_MS);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
