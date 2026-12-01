/** Normalize source text into paragraphs separated by blank lines. */
export function preserveParagraphs(raw: string): string {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const paras: string[] = [];
  let buf: string[] = [];

  const flush = () => {
    const p = buf.join(" ").replace(/\s+/g, " ").trim();
    if (p) paras.push(p);
    buf = [];
  };

  for (const line of lines) {
    if (!line.trim()) {
      flush();
    } else {
      buf.push(line.trim());
    }
  }
  flush();
  return paras.join("\n\n");
}

/** Group sentences into short paragraphs for heuristic output. */
export function sentencesToParagraphs(
  sentences: string[],
  perPara = 3,
): string {
  const paras: string[] = [];
  for (let i = 0; i < sentences.length; i += perPara) {
    paras.push(sentences.slice(i, i + perPara).join(" "));
  }
  return paras.join("\n\n");
}
