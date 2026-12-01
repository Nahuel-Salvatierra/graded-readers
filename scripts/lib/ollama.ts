export type OllamaOptions = {
  model: string;
  host: string;
  temperature?: number;
  numPredict?: number;
};

export async function ollamaGenerate(
  prompt: string,
  options: OllamaOptions,
): Promise<string> {
  const url = `${options.host.replace(/\/$/, "")}/api/generate`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: options.model,
      prompt,
      stream: false,
      options: {
        temperature: options.temperature ?? 0.3,
        num_predict: options.numPredict ?? 4096,
      },
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Ollama ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = (await res.json()) as { response?: string };
  if (!data.response?.trim()) {
    throw new Error("Ollama returned empty response");
  }
  return data.response.trim();
}

export async function ollamaAvailable(host: string): Promise<boolean> {
  try {
    const res = await fetch(`${host.replace(/\/$/, "")}/api/tags`);
    return res.ok;
  } catch {
    return false;
  }
}
