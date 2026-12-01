/**
 * Overnight convert loop: only runs between local start/end hours (default 02:00–08:00).
 * Each cycle converts up to CONVERT_LIMIT books, syncs to the app, then continues
 * until the window ends or the queue is idle.
 *
 *   npm run convert:night
 *   CONVERT_NIGHT_START=2 CONVERT_NIGHT_END=8 CONVERT_LIMIT=1 npm run convert:night
 *
 * Install Windows Task Scheduler (daily 02:00):
 *   npm run night:install
 */
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { loadEnvFile } from "./lib/env.js";
import { sleep } from "./lib/fs.js";
import { DATA, ROOT } from "./lib/paths.js";

loadEnvFile();

const START_HOUR = Number(process.env.CONVERT_NIGHT_START ?? "2");
const END_HOUR = Number(process.env.CONVERT_NIGHT_END ?? "8");
const IDLE_SLEEP_MS = Number(process.env.CONVERT_NIGHT_IDLE_MS ?? "60000");
const LOCK_PATH = path.join(DATA, "locks", "convert-night.lock");
const LOG_DIR = path.join(DATA, "logs");

process.env.CONVERT_LIMIT ??= "1";
process.env.CONVERT_MIN_SOURCE_CHAPTERS ??= "2";
process.env.CONVERT_MAX_SOURCE_CHAPTERS ??= "80";
process.env.CONVERT_REDO_FAILED ??= "1";
process.env.CONVERT_SKIP_GLOSS_FETCH ??= "1";
process.env.CEFR_PASS_THRESHOLD ??= "70";
// Hard soft-stop inside convert-chapters so a long book cannot run past 08:00.
process.env.CONVERT_STOP_HOUR ??= String(END_HOUR);
delete process.env.CONVERT_FORCE;
delete process.env.CONVERT_HEURISTIC;

function localHour(d = new Date()): number {
  return d.getHours();
}

/** Inclusive start, exclusive end on the same calendar day (e.g. 2 → 8). */
function inNightWindow(d = new Date()): boolean {
  const h = localHour(d);
  if (START_HOUR === END_HOUR) return true;
  if (START_HOUR < END_HOUR) return h >= START_HOUR && h < END_HOUR;
  // wraps midnight (e.g. 22 → 6)
  return h >= START_HOUR || h < END_HOUR;
}

function stamp(): string {
  return new Date().toISOString();
}

async function appendLog(line: string): Promise<void> {
  await fs.mkdir(LOG_DIR, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  const file = path.join(LOG_DIR, `night-convert-${day}.log`);
  const text = `[${stamp()}] ${line}\n`;
  await fs.appendFile(file, text, "utf8");
  console.log(line);
}

async function acquireLock(): Promise<boolean> {
  await fs.mkdir(path.dirname(LOCK_PATH), { recursive: true });
  try {
    const existing = await fs.readFile(LOCK_PATH, "utf8");
    const pid = Number(existing.trim());
    if (pid > 0) {
      try {
        process.kill(pid, 0);
        await appendLog(`Lock held by pid ${pid} — exiting.`);
        return false;
      } catch {
        // stale lock
      }
    }
  } catch {
    // no lock
  }
  await fs.writeFile(LOCK_PATH, String(process.pid), "utf8");
  return true;
}

async function releaseLock(): Promise<void> {
  try {
    await fs.unlink(LOCK_PATH);
  } catch {
    // ignore
  }
}

async function runNodeScript(scriptRel: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["./node_modules/tsx/dist/cli.mjs", scriptRel],
      { stdio: "inherit", cwd: ROOT, env: process.env },
    );
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${scriptRel} exited ${code}`));
    });
  });
}

async function main(): Promise<void> {
  if (!inNightWindow()) {
    console.log(
      `Outside night window (${START_HOUR}:00–${END_HOUR}:00 local, now ${localHour()}:xx). Exiting.`,
    );
    process.exit(0);
  }

  if (!(await acquireLock())) {
    process.exit(0);
  }

  const onExit = () => {
    void releaseLock();
  };
  process.on("exit", onExit);
  process.on("SIGINT", () => {
    void releaseLock().then(() => process.exit(130));
  });
  process.on("SIGTERM", () => {
    void releaseLock().then(() => process.exit(143));
  });

  await appendLog(
    `Night convert started (window ${START_HOUR}:00–${END_HOUR}:00, limit=${process.env.CONVERT_LIMIT}, minCh=${process.env.CONVERT_MIN_SOURCE_CHAPTERS}, maxCh=${process.env.CONVERT_MAX_SOURCE_CHAPTERS})`,
  );

  const { runConvert } = await import("./convert-chapters.js");
  let cycles = 0;
  let totalWritten = 0;
  let totalTouched = 0;

  while (inNightWindow()) {
    try {
      const result = await runConvert();
      cycles += 1;
      totalWritten += result.chaptersWritten;
      totalTouched += result.booksTouched;

      await runNodeScript("scripts/sync-books-to-app.ts");

      await appendLog(
        `Cycle ${cycles}: touched=${result.booksTouched} written=${result.chaptersWritten} pending≈${result.pendingBooks}`,
      );

      if (result.chaptersWritten === 0 && result.pendingBooks === 0) {
        await appendLog("Queue idle — nothing left to convert tonight.");
        break;
      }

      if (result.chaptersWritten === 0) {
        await appendLog(`No chapters written; sleeping ${IDLE_SLEEP_MS}ms…`);
        await sleep(IDLE_SLEEP_MS);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await appendLog(`Cycle error: ${msg}`);
      await sleep(IDLE_SLEEP_MS);
    }

    if (!inNightWindow()) {
      await appendLog("Night window closed — stopping.");
      break;
    }
  }

  await appendLog(
    `Night convert finished. cycles=${cycles} touched=${totalTouched} written=${totalWritten}`,
  );
  await releaseLock();
}

main().catch(async (err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  try {
    await appendLog(`Fatal: ${msg}`);
  } catch {
    console.error(err);
  }
  await releaseLock();
  process.exit(1);
});
