import type { CefrCheck, CefrLevel } from "../../schemas/content.js";
import { toCefrCheck, type CefrJudgeResult } from "./cefr-judge-core.js";
import {
  anthropicJudgeChapter,
  resolveAnthropicJudgeModel,
} from "./anthropic.js";
import {
  cursorJudgeChapter,
  resolveCursorJudgeModel,
} from "./cursor-judge.js";
import { deepseekJudgeChapter } from "./deepseek.js";

export type JudgeProvider = "cursor" | "deepseek" | "anthropic" | "none";

export type ResolvedJudge = {
  provider: JudgeProvider;
  modelId: string | undefined;
  label: string;
};

export function resolveJudgeProvider(): ResolvedJudge {
  const forced = (process.env.JUDGE_PROVIDER ?? "").trim().toLowerCase();
  const cursorKey = process.env.CURSOR_API_KEY?.trim();
  const deepseekKey = process.env.DEEPSEEK_API_KEY?.trim();
  const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim();

  if (forced === "none" || forced === "skip") {
    return { provider: "none", modelId: undefined, label: "skipped" };
  }
  if (forced === "cursor") {
    if (!cursorKey) {
      return {
        provider: "none",
        modelId: undefined,
        label: "skipped (JUDGE_PROVIDER=cursor but no CURSOR_API_KEY)",
      };
    }
    const modelId = resolveCursorJudgeModel();
    return {
      provider: "cursor",
      modelId,
      label: `Cursor ${modelId}`,
    };
  }
  if (forced === "anthropic" || forced === "claude") {
    if (!anthropicKey) {
      return {
        provider: "none",
        modelId: undefined,
        label: "skipped (JUDGE_PROVIDER=anthropic but no ANTHROPIC_API_KEY)",
      };
    }
    const modelId = resolveAnthropicJudgeModel();
    return {
      provider: "anthropic",
      modelId,
      label: `Anthropic ${modelId}`,
    };
  }
  if (forced === "deepseek") {
    if (!deepseekKey) {
      return {
        provider: "none",
        modelId: undefined,
        label: "skipped (JUDGE_PROVIDER=deepseek but no DEEPSEEK_API_KEY)",
      };
    }
    return {
      provider: "deepseek",
      modelId: "deepseek-chat",
      label: "DeepSeek deepseek-chat",
    };
  }

  if (cursorKey) {
    const modelId = resolveCursorJudgeModel();
    return {
      provider: "cursor",
      modelId,
      label: `Cursor ${modelId}`,
    };
  }
  if (anthropicKey) {
    const modelId = resolveAnthropicJudgeModel();
    return {
      provider: "anthropic",
      modelId,
      label: `Anthropic ${modelId}`,
    };
  }
  if (deepseekKey) {
    return {
      provider: "deepseek",
      modelId: "deepseek-chat",
      label: "DeepSeek deepseek-chat",
    };
  }
  return { provider: "none", modelId: undefined, label: "skipped (no API keys)" };
}

export async function judgeChapter(options: {
  level: CefrLevel;
  title: string;
  text: string;
  threshold: number;
  passesUsed?: 1 | 2;
  previousCheck?: Pick<
    CefrCheck,
    "failCount" | "rewriteCount" | "critical" | "verdict" | "judgeModel"
  >;
}): Promise<{ result: CefrJudgeResult; check: CefrCheck } | undefined> {
  const resolved = resolveJudgeProvider();
  if (resolved.provider === "none" || !resolved.modelId) return undefined;

  const passesUsed = options.passesUsed ?? 1;
  let result: CefrJudgeResult;

  if (resolved.provider === "cursor") {
    const apiKey = process.env.CURSOR_API_KEY!.trim();
    result = await cursorJudgeChapter({
      apiKey,
      level: options.level,
      title: options.title,
      text: options.text,
      threshold: options.threshold,
      modelId: resolved.modelId,
    });
  } else if (resolved.provider === "anthropic") {
    const apiKey = process.env.ANTHROPIC_API_KEY!.trim();
    result = await anthropicJudgeChapter({
      apiKey,
      level: options.level,
      title: options.title,
      text: options.text,
      threshold: options.threshold,
      modelId: resolved.modelId,
    });
  } else {
    const apiKey = process.env.DEEPSEEK_API_KEY!.trim();
    result = await deepseekJudgeChapter({
      apiKey,
      level: options.level,
      title: options.title,
      text: options.text,
      threshold: options.threshold,
    });
  }

  return {
    result,
    check: toCefrCheck(
      options.level,
      result,
      passesUsed,
      resolved.modelId,
      options.previousCheck,
    ),
  };
}
