/**
 * Report EN→ES dictionary coverage against corpus + A2/B2 wordlists.
 *
 *   npm run dict:coverage
 */
import path from "node:path";
import { readJson } from "./lib/fs.js";
import { WORDLISTS } from "./lib/paths.js";
import { collectCorpusTokens, coverageAgainstDict } from "./lib/vocab.js";

async function main(): Promise<void> {
  const dictPath = path.join(WORDLISTS, "en-es.json");
  const dict = (await readJson<Record<string, string>>(dictPath)) ?? {};
  const tokens = await collectCorpusTokens();
  const report = coverageAgainstDict(tokens, dict);

  console.log(`Dictionary entries: ${Object.keys(dict).length}`);
  console.log(`Unique corpus/list tokens: ${report.totalTokens}`);
  console.log(
    `Hits: ${report.hits}  Misses: ${report.misses}  Coverage: ${report.coveragePct.toFixed(1)}%`,
  );
  if (report.missing.length > 0) {
    const sample = report.missing.slice(0, 40).join(", ");
    console.log(`Sample misses (${Math.min(40, report.missing.length)}): ${sample}`);
  }
  if (report.coveragePct < 95) {
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
