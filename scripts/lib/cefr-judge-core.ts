import type { CefrCheck, CefrLevel, SentenceNote } from "../../schemas/content.js";

export type CefrJudgeResult = {
  approvalPct: number;
  verdict: "pass" | "fail" | "needs_rewrite";
  sentenceNotes: SentenceNote[];
  mustKeep: string[];
  doNot: string[];
  summary: string;
};

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 20);
}

export function buildJudgeMessages(
  level: CefrLevel,
  title: string,
  text: string,
  threshold: number,
): { system: string; user: string } {
  const clipped = text.length > 12000 ? `${text.slice(0, 12000)}\n…` : text;

  const system = `You are a strict CEFR ${level.toUpperCase()} English reading grader for Spanish-speaking learners.
Return ONLY valid JSON with this shape:
{"approvalPct":0-100,"verdict":"pass"|"fail"|"needs_rewrite","summary":"string","mustKeep":["names/plot beats to preserve"],"doNot":["global rewrite constraints"],"sentenceNotes":[{"index":0,"ok":true,"issue":"optional","quote":"optional short excerpt","rewriteHint":"optional concrete fix"}]}
Rules:
- Judge whether the TEXT matches CEFR ${level.toUpperCase()} (vocabulary, sentence complexity, clarity).
- Each sentence must make sense in an ${level.toUpperCase()} learning context.
- approvalPct is overall fitness for ${level.toUpperCase()} graded reading.
- Use verdict "pass" if approvalPct >= ${threshold}, "needs_rewrite" if fixable, "fail" if badly wrong.
- Include sentenceNotes for problematic sentences (and a sample of good ones if few issues). Max 25 notes.
- For ok:false notes, ALWAYS include quote (short excerpt from the sentence) and rewriteHint (what to change into simpler ${level.toUpperCase()} English).
- For ok:true notes, omit issue/quote/rewriteHint.
- Do not invent problems for sentences that are already fine at ${level.toUpperCase()}.
- mustKeep: character names and core plot beats that a rewriter must preserve (max 12).
- doNot: short global constraints such as "do not lengthen OK sentences", "no idioms", "no poetic metaphors" (max 8).
- summary must tell a rewriter what to fix and what to leave alone.`;

  const user = `Target level: ${level.toUpperCase()}
Chapter title: ${title}

TEXT:
${clipped}`;

  return { system, user };
}

export function parseJudgeJson(
  content: string,
  threshold: number,
): CefrJudgeResult {
  let cleaned = content.replace(/^```(?:json)?\n?/i, "").replace(/```$/i, "").trim();
  const brace = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (brace >= 0 && last > brace) {
    cleaned = cleaned.slice(brace, last + 1);
  }
  cleaned = cleaned.replace(/,\s*([}\]])/g, "$1");
  let parsed: {
    approvalPct?: number;
    verdict?: string;
    summary?: string;
    mustKeep?: unknown;
    doNot?: unknown;
    sentenceNotes?: {
      index?: number;
      ok?: boolean;
      issue?: string;
      quote?: string;
      rewriteHint?: string;
    }[];
  };
  try {
    parsed = JSON.parse(cleaned) as typeof parsed;
  } catch {
    const pctMatch = /"approvalPct"\s*:\s*(\d+)/.exec(cleaned);
    const verdictMatch = /"verdict"\s*:\s*"(pass|fail|needs_rewrite)"/.exec(cleaned);
    parsed = {
      approvalPct: pctMatch ? Number(pctMatch[1]) : 0,
      verdict:
        (verdictMatch?.[1] as "pass" | "fail" | "needs_rewrite") ??
        "needs_rewrite",
      summary: "Judge response was truncated; partial parse.",
      sentenceNotes: [],
      mustKeep: [],
      doNot: [],
    };
  }

  let approvalPct = Number(parsed.approvalPct);
  if (!Number.isFinite(approvalPct)) approvalPct = 0;
  approvalPct = Math.max(0, Math.min(100, Math.round(approvalPct)));

  let verdict = parsed.verdict;
  if (verdict !== "pass" && verdict !== "fail" && verdict !== "needs_rewrite") {
    verdict = approvalPct >= threshold ? "pass" : "needs_rewrite";
  }
  if (approvalPct >= threshold) verdict = "pass";
  else if (verdict === "pass") verdict = "needs_rewrite";

  const sentenceNotes: SentenceNote[] = (parsed.sentenceNotes ?? [])
    .filter((n) => typeof n.index === "number")
    .slice(0, 25)
    .map((n) => {
      const note: SentenceNote = {
        index: n.index as number,
        ok: Boolean(n.ok),
      };
      if (typeof n.issue === "string" && n.issue.trim()) {
        note.issue = n.issue.trim().slice(0, 300);
      }
      if (typeof n.quote === "string" && n.quote.trim()) {
        note.quote = n.quote.trim().slice(0, 240);
      }
      if (typeof n.rewriteHint === "string" && n.rewriteHint.trim()) {
        note.rewriteHint = n.rewriteHint.trim().slice(0, 300);
      }
      return note;
    });

  return {
    approvalPct,
    verdict: verdict as CefrJudgeResult["verdict"],
    sentenceNotes,
    mustKeep: asStringList(parsed.mustKeep),
    doNot: asStringList(parsed.doNot),
    summary: (parsed.summary ?? "").slice(0, 500) || "No summary",
  };
}

export type PreviousFailState = {
  failCount?: number;
  rewriteCount?: number;
  critical?: boolean;
  verdict?: CefrCheck["verdict"];
  judgeModel?: string;
};

/** Prior fail tallies survive provisional rewrites so a second fail can go critical. */
export function resolvePriorFailCount(previous?: PreviousFailState): number {
  if (typeof previous?.failCount === "number" && previous.failCount >= 0) {
    return previous.failCount;
  }
  if (
    previous?.verdict === "fail" &&
    previous.judgeModel &&
    previous.judgeModel !== "provisional"
  ) {
    return 1;
  }
  return 0;
}

export function resolvePriorRewriteCount(previous?: PreviousFailState): number {
  if (typeof previous?.rewriteCount === "number" && previous.rewriteCount >= 0) {
    return previous.rewriteCount;
  }
  return 0;
}

export function isCriticalFromCounts(
  failCount: number,
  rewriteCount: number,
  alreadyCritical?: boolean,
): boolean {
  return Boolean(alreadyCritical) || failCount >= 2 || rewriteCount >= 3;
}

export function toCefrCheck(
  level: CefrLevel,
  result: CefrJudgeResult,
  passesUsed: 1 | 2,
  judgeModel: string,
  previous?: PreviousFailState,
): CefrCheck {
  const priorFailCount = resolvePriorFailCount(previous);
  const rewriteCount = resolvePriorRewriteCount(previous);
  let failCount = priorFailCount;
  if (result.verdict === "fail") {
    failCount = priorFailCount + 1;
  }
  const critical = isCriticalFromCounts(
    failCount,
    rewriteCount,
    previous?.critical,
  );
  return {
    targetLevel: level,
    approvalPct: result.approvalPct,
    verdict: result.verdict,
    passesUsed,
    sentenceNotes: result.sentenceNotes,
    mustKeep: result.mustKeep.length > 0 ? result.mustKeep : undefined,
    doNot: result.doNot.length > 0 ? result.doNot : undefined,
    summary: result.summary,
    checkedAt: new Date().toISOString(),
    judgeModel,
    ...(failCount > 0 ? { failCount } : {}),
    ...(rewriteCount > 0 ? { rewriteCount } : {}),
    ...(critical ? { critical: true } : {}),
  };
}
