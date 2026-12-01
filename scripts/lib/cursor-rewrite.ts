import { Agent } from "@cursor/sdk";

export const DEFAULT_GROK_REWRITE_MODEL = "grok-4.7";

export function resolveGrokRewriteModel(): string {
  const raw = process.env.REWRITE_CURSOR_MODEL?.trim();
  return raw && raw.length > 0 ? raw : DEFAULT_GROK_REWRITE_MODEL;
}

export async function cursorRewrite(
  prompt: string,
  options: { apiKey?: string; modelId?: string } = {},
): Promise<string> {
  const modelId = options.modelId ?? resolveGrokRewriteModel();
  const apiKey =
    options.apiKey?.trim() || process.env.CURSOR_API_KEY?.trim() || undefined;

  const fullPrompt = `${prompt}

IMPORTANT:
- Do not edit files, run commands, or use any tools.
- Reply with ONLY the rewritten chapter in the required format (SUMMARY: line, blank line, then paragraphs).
- No markdown fences, no preface, no commentary.`;

  const result = await Agent.prompt(fullPrompt, {
    ...(apiKey ? { apiKey } : {}),
    model: { id: modelId },
    tools: [],
    local: { cwd: process.cwd() },
  });

  if (result.status === "error") {
    throw new Error(
      `Cursor rewrite run error (${modelId}): ${result.result?.slice(0, 300) ?? "unknown"}`,
    );
  }
  if (result.status === "cancelled") {
    throw new Error(`Cursor rewrite run cancelled (${modelId})`);
  }

  const content = (result.result ?? "").trim();
  if (!content) {
    throw new Error(`Cursor rewrite returned empty content (${modelId})`);
  }

  return content;
}
