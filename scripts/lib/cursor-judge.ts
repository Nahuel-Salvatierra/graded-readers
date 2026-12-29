import { Agent } from "@cursor/sdk";
import type { CefrLevel } from "../../schemas/content.js";
import {
  buildJudgeMessages,
  parseJudgeJson,
  type CefrJudgeResult,
} from "./cefr-judge-core.js";

export const DEFAULT_CURSOR_JUDGE_MODEL = "claude-sonnet-5-6";

export function resolveCursorJudgeModel(): string {
  const raw = process.env.CURSOR_JUDGE_MODEL?.trim();
  return raw && raw.length > 0 ? raw : DEFAULT_CURSOR_JUDGE_MODEL;
}

export async function cursorJudgeChapter(options: {
  apiKey: string;
  level: CefrLevel;
  title: string;
  text: string;
  threshold: number;
  modelId?: string;
}): Promise<CefrJudgeResult> {
  const { apiKey, level, title, text, threshold } = options;
  const modelId = options.modelId ?? resolveCursorJudgeModel();
  const { system, user } = buildJudgeMessages(level, title, text, threshold);

  const prompt = `${system}

IMPORTANT:
- Do not edit files, run commands, or use any tools.
- Reply with ONLY a single JSON object (no markdown fences, no prose).

${user}`;

  const result = await Agent.prompt(prompt, {
    apiKey,
    model: { id: modelId },
    tools: [],
    local: { cwd: process.cwd() },
  });

  if (result.status === "error") {
    throw new Error(
      `Cursor judge run error (${modelId}): ${result.result?.slice(0, 300) ?? "unknown"}`,
    );
  }
  if (result.status === "cancelled") {
    throw new Error(`Cursor judge run cancelled (${modelId})`);
  }

  const content = (result.result ?? "").trim();
  if (!content) {
    throw new Error(`Cursor judge returned empty content (${modelId})`);
  }

  return parseJudgeJson(content, threshold);
}
