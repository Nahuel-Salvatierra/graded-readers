import type { CefrLevel } from "../../schemas/content.js";
import {
  buildJudgeMessages,
  parseJudgeJson,
  type CefrJudgeResult,
} from "./cefr-judge-core.js";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";

export const DEFAULT_ANTHROPIC_JUDGE_MODEL = "claude-sonnet-5-6";

export function resolveAnthropicJudgeModel(): string {
  const raw =
    process.env.ANTHROPIC_JUDGE_MODEL?.trim() ||
    process.env.CLAUDE_JUDGE_MODEL?.trim();
  return raw && raw.length > 0 ? raw : DEFAULT_ANTHROPIC_JUDGE_MODEL;
}

export async function anthropicJudgeChapter(options: {
  apiKey: string;
  level: CefrLevel;
  title: string;
  text: string;
  threshold: number;
  modelId?: string;
}): Promise<CefrJudgeResult> {
  const { apiKey, level, title, text, threshold } = options;
  const modelId = options.modelId ?? resolveAnthropicJudgeModel();
  const { system, user } = buildJudgeMessages(level, title, text, threshold);

  const res = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify({
      model: modelId,
      max_tokens: 16000,
      output_config: { effort: "low" },
      system,
      messages: [{ role: "user", content: user }],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Anthropic ${res.status} (${modelId}): ${body.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    content?: { type?: string; text?: string }[];
  };
  const content = (data.content ?? [])
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string)
    .join("\n")
    .trim();
  if (!content) throw new Error("Anthropic returned empty content");

  return parseJudgeJson(content, threshold);
}
