import type { CefrLevel } from "../../schemas/content.js";
import {
  buildJudgeMessages,
  parseJudgeJson,
  type CefrJudgeResult,
} from "./cefr-judge-core.js";

const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";

/** @deprecated Prefer CefrJudgeResult from cefr-judge-core */
export type DeepSeekJudgeResult = CefrJudgeResult;

export async function deepseekJudgeChapter(options: {
  apiKey: string;
  level: CefrLevel;
  title: string;
  text: string;
  threshold: number;
}): Promise<CefrJudgeResult> {
  const { apiKey, level, title, text, threshold } = options;
  const { system, user } = buildJudgeMessages(level, title, text, threshold);

  const res = await fetch(DEEPSEEK_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "deepseek-chat",
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`DeepSeek ${res.status}: ${body.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error("DeepSeek returned empty content");

  return parseJudgeJson(content, threshold);
}

/** Batch EN→ES short glosses for dictionary gap-fill. */
export async function deepseekGlossBatch(options: {
  apiKey: string;
  words: string[];
}): Promise<Record<string, string>> {
  const { apiKey, words } = options;
  if (words.length === 0) return {};

  const res = await fetch(DEEPSEEK_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "deepseek-chat",
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You are a bilingual dictionary. Reply with ONLY a JSON object mapping each English word to a short Spanish gloss (1–6 words) for language learners. Keep proper names as-is. No explanations.",
        },
        {
          role: "user",
          content: `Words: ${JSON.stringify(words)}`,
        },
      ],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`DeepSeek gloss ${res.status}: ${body.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content?.trim() ?? "";
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) return {};
  try {
    const parsed = JSON.parse(content.slice(start, end + 1)) as Record<
      string,
      unknown
    >;
    const out: Record<string, string> = {};
    for (const w of words) {
      const v = parsed[w];
      if (typeof v === "string") {
        const t = v.trim();
        if (t && t.length <= 80) out[w] = t;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export { toCefrCheck } from "./cefr-judge-core.js";
