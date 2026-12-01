import type { CefrLevel } from "../../schemas/content.js";
import {
  cursorRewrite,
  resolveGrokRewriteModel,
} from "./cursor-rewrite.js";
import { ollamaAvailable, ollamaGenerate } from "./ollama.js";
import { simplifyHeuristic } from "./simplify-heuristic.js";

export type RewriteProviderKind = "grok" | "ollama" | "heuristic";

export type ResolvedRewrite = {
  provider: RewriteProviderKind;
  label: string;
  modelId?: string;
  isLlm: boolean;
};

export type RewriteInput = {
  title: string;
  originalText: string;
  level: CefrLevel;
  promptTemplate: string;
  wordlist: Set<string>;
  glossDict: Map<string, string>;
};

export function parseLlmRewriteOutput(raw: string): {
  summary: string;
  text: string;
} {
  const cleaned = raw
    .replace(/^```(?:text|markdown)?\n?/i, "")
    .replace(/```$/i, "")
    .trim();
  const summaryMatch = /^SUMMARY:\s*(.+?)(?:\n\s*\n|\n)/i.exec(cleaned);
  if (summaryMatch) {
    const summary = summaryMatch[1].trim();
    const text = cleaned.slice(summaryMatch[0].length).trim();
    return { summary, text: text || cleaned };
  }
  const first = cleaned.split(/\n/)[0] ?? "";
  return { summary: first.slice(0, 160), text: cleaned };
}

function buildSimplifyPrompt(input: RewriteInput): string {
  const sample = [...input.wordlist].slice(0, 80).join(", ");
  const clipped =
    input.originalText.length > 6000
      ? `${input.originalText.slice(0, 6000)}\n…`
      : input.originalText;
  return input.promptTemplate
    .replace("{{WORDLIST_SAMPLE}}", sample)
    .replace("{{TITLE}}", input.title)
    .replace("{{TEXT}}", clipped);
}

export async function resolveRewriteProvider(): Promise<ResolvedRewrite> {
  const forced = (process.env.REWRITE_PROVIDER ?? "").trim().toLowerCase();
  const cursorKey = process.env.CURSOR_API_KEY?.trim();
  const forceHeuristic =
    process.env.CONVERT_HEURISTIC === "1" || forced === "heuristic";
  const ollamaHost = process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434";
  const ollamaModel = process.env.OLLAMA_MODEL ?? "llama3.1:8b";

  if (forceHeuristic) {
    return {
      provider: "heuristic",
      label: "heuristic (CONVERT_HEURISTIC=1 or REWRITE_PROVIDER=heuristic)",
      isLlm: false,
    };
  }

  if (forced === "grok" || forced === "cursor-grok" || forced === "cursor") {
    // CURSOR_API_KEY optional: @cursor/sdk falls back to Cursor.auth.login() store.
    const modelId = resolveGrokRewriteModel();
    return {
      provider: "grok",
      modelId,
      label: cursorKey
        ? `Cursor Grok ${modelId}`
        : `Cursor Grok ${modelId} (ambient auth)`,
      isLlm: true,
    };
  }

  if (forced === "ollama") {
    const up = await ollamaAvailable(ollamaHost);
    if (!up) {
      return {
        provider: "heuristic",
        label: "heuristic fallback (REWRITE_PROVIDER=ollama but Ollama down)",
        isLlm: false,
      };
    }
    return {
      provider: "ollama",
      modelId: ollamaModel,
      label: `Ollama ${ollamaModel}`,
      isLlm: true,
    };
  }

  const ollamaUp = await ollamaAvailable(ollamaHost);
  if (ollamaUp) {
    return {
      provider: "ollama",
      modelId: ollamaModel,
      label: `Ollama ${ollamaModel}`,
      isLlm: true,
    };
  }

  return {
    provider: "heuristic",
    label: "heuristic fallback (Ollama down)",
    isLlm: false,
  };
}

export async function rewriteChapterText(
  input: RewriteInput,
  resolved?: ResolvedRewrite,
): Promise<{ summary: string; text: string; usedLlm: boolean }> {
  const provider = resolved ?? (await resolveRewriteProvider());

  if (provider.provider === "heuristic") {
    const h = simplifyHeuristic(
      input.originalText,
      input.level,
      input.wordlist,
      input.glossDict,
    );
    return { summary: h.summary, text: h.text, usedLlm: false };
  }

  const prompt = buildSimplifyPrompt(input);

  if (provider.provider === "grok") {
    const raw = await cursorRewrite(prompt, {
      apiKey: process.env.CURSOR_API_KEY?.trim(),
      modelId: provider.modelId,
    });
    const parsed = parseLlmRewriteOutput(raw);
    return { ...parsed, usedLlm: true };
  }

  const host = process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434";
  const model = provider.modelId ?? process.env.OLLAMA_MODEL ?? "llama3.1:8b";
  const raw = await ollamaGenerate(prompt, { host, model });
  const parsed = parseLlmRewriteOutput(raw);
  return { ...parsed, usedLlm: true };
}
