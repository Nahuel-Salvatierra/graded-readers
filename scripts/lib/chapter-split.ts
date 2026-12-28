export type RawChapter = {
  index: number;
  title: string;
  text: string;
};

/** If a single chapter is longer than this, split by paragraphs for graded reading. */
const MAX_SINGLE_CHAPTER_CHARS = 6000;
const CHUNK_TARGET_CHARS = 5000;

const WORD_NUM: Record<string, string> = {
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  eleven: "11",
  twelve: "12",
  first: "1",
  second: "2",
  third: "3",
  fourth: "4",
  fifth: "5",
  sixth: "6",
  seventh: "7",
  eighth: "8",
  ninth: "9",
  tenth: "10",
};

/** CHAPTER I. / BOOK ONE / STAVE I: Title / Fit the First … */
const NAMED_HEADING_RE =
  /^(?:CHAPTER|Chapter|BOOK|Book|PART|Part|STAVE|Stave|FIT|Fit)\s+(?:the\s+)?([IVXLCDMivxlcdm\d]+|[A-Za-z]+)(?:\.|\b)\s*(?:[:.—–-]\s*(.+))?$/;

/** Lone roman numeral or arabic: "I." / "16." */
const NUMERAL_HEADING_RE = /^([IVXLCDM]+|\d+)\.\s*$/i;

/** All-caps section titles (e.g. Jekyll: "STORY OF THE DOOR") */
const ALL_CAPS_TITLE_RE =
  /^(?:A |[A-Z][A-Z0-9])[A-Z0-9 ,.'’‘"":—–-]*[A-Z0-9.]$/;

function normalizeHeadingNum(raw: string): string {
  const key = raw.toLowerCase();
  return WORD_NUM[key] ?? raw.toUpperCase();
}

type HeadingHit = {
  label: string;
  takeNextLineAsTitle: boolean;
};

function matchHeading(trimmed: string): HeadingHit | null {
  if (!trimmed || trimmed.length > 90) return null;

  const named = NAMED_HEADING_RE.exec(trimmed);
  if (named) {
    const num = normalizeHeadingNum(named[1] ?? "");
    const rest = (named[2] ?? "").trim();
    const kind = trimmed.match(/^(CHAPTER|BOOK|PART|STAVE|FIT)/i)?.[1] ?? "Chapter";
    const kindLabel =
      kind.charAt(0).toUpperCase() + kind.slice(1).toLowerCase();
    if (rest) {
      return {
        label: `${kindLabel} ${num}: ${rest}`,
        takeNextLineAsTitle: false,
      };
    }
    return {
      label: `${kindLabel} ${num}`,
      takeNextLineAsTitle: true,
    };
  }

  const numeral = NUMERAL_HEADING_RE.exec(trimmed);
  if (numeral) {
    return {
      label: `Chapter ${normalizeHeadingNum(numeral[1] ?? "")}`,
      takeNextLineAsTitle: true,
    };
  }

  if (
    ALL_CAPS_TITLE_RE.test(trimmed) &&
    trimmed.length >= 8 &&
    trimmed.length <= 70 &&
    /\s/.test(trimmed) &&
    !/^(THE END|CONTENTS|ILLUSTRATION)\b/.test(trimmed)
  ) {
    const label = trimmed
      .toLowerCase()
      .replace(/(?<![\w'’])\w/g, (c) => c.toUpperCase());
    return { label, takeNextLineAsTitle: false };
  }

  return null;
}

function looksLikeTitleLine(trimmed: string): boolean {
  if (!trimmed || trimmed.length > 80) return false;
  if (/^[“"‘']/.test(trimmed)) return false;
  // All-caps lines are often the subtitle after "I." / "BOOK ONE" — allow them.
  // Reject only named/numeral headings that start a new chapter.
  if (NAMED_HEADING_RE.test(trimmed) || NUMERAL_HEADING_RE.test(trimmed)) {
    return false;
  }
  return true;
}

/** Gutenberg TOCs are runs of chapter headings with almost no prose. */
function looksLikeToc(text: string): boolean {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return false;
  let headingLike = 0;
  for (const line of lines) {
    if (matchHeading(line)) {
      headingLike += 1;
      continue;
    }
    if (
      /^(?:CHAPTER|Chapter|BOOK|Book|PART|Part|STAVE|Stave|FIT|Fit)\b/.test(
        line,
      )
    ) {
      headingLike += 1;
      continue;
    }
    if (/^(?:[IVXLCDM]+|\d+)\.\s+\S/i.test(line) && line.length < 90) {
      headingLike += 1;
      continue;
    }
    // Contents lines like "I Introduction" / "II The Machine"
    if (/^[IVXLCDM]+\s+[A-Za-z]/.test(line) && line.length < 60) {
      headingLike += 1;
    }
  }
  if (headingLike / lines.length >= 0.5) return true;
  // Title page + CONTENTS block with few prose paragraphs
  if (/\bCONTENTS\b/i.test(text) && text.length < 1200) return true;
  return false;
}

export function splitIntoChapters(raw: string): RawChapter[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const chapters: RawChapter[] = [];
  let currentTitle = "Introduction";
  let buffer: string[] = [];
  let index = 0;
  let pendingTitleFromNextLine = false;
  let prevBlank = true;

  const flush = () => {
    const text = buffer.join("\n").trim();
    // Drop front-matter scraps and Gutenberg table-of-contents blobs
    if (text.length < 200 || looksLikeToc(text)) {
      buffer = [];
      return;
    }
    chapters.push({
      index,
      title: currentTitle.trim() || `Chapter ${index + 1}`,
      text,
    });
    index += 1;
    buffer = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (pendingTitleFromNextLine) {
      pendingTitleFromNextLine = false;
      if (looksLikeTitleLine(trimmed)) {
        currentTitle = `${currentTitle}: ${trimmed}`;
        prevBlank = false;
        continue;
      }
    }

    const heading = matchHeading(trimmed);
    const bufferedChars = buffer.join("\n").trim().length;
    // Prefer headings after a blank line (or start) to avoid mid-prose false hits.
    // Empty buffer (e.g. right after BOOK ONE / title line) must still accept "I."
    const boundaryOk = prevBlank || bufferedChars === 0 || chapters.length > 0;
    if (
      heading &&
      boundaryOk &&
      (bufferedChars > 100 || chapters.length > 0 || bufferedChars === 0)
    ) {
      flush();
      currentTitle = heading.label;
      pendingTitleFromNextLine = heading.takeNextLineAsTitle;
      prevBlank = false;
      continue;
    }

    buffer.push(line);
    prevBlank = trimmed.length === 0;
  }
  flush();

  return ensureReadableChunks(chapters, raw);
}

function ensureReadableChunks(
  chapters: RawChapter[],
  raw: string,
): RawChapter[] {
  if (chapters.length === 0) {
    return chunkByParagraphs(raw, CHUNK_TARGET_CHARS).map((text, i) => ({
      index: i,
      title: `Section ${i + 1}`,
      text,
    }));
  }

  if (
    chapters.length === 1 &&
    (chapters[0]?.text.length ?? 0) > MAX_SINGLE_CHAPTER_CHARS
  ) {
    return chunkByParagraphs(chapters[0].text, CHUNK_TARGET_CHARS).map(
      (text, i) => ({
        index: i,
        title: `Section ${i + 1}`,
        text,
      }),
    );
  }

  // Also split any oversized chapter inside a multi-chapter book
  const expanded: RawChapter[] = [];
  let idx = 0;
  for (const ch of chapters) {
    if (ch.text.length <= MAX_SINGLE_CHAPTER_CHARS * 1.5) {
      expanded.push({ ...ch, index: idx });
      idx += 1;
      continue;
    }
    const parts = chunkByParagraphs(ch.text, CHUNK_TARGET_CHARS);
    for (let p = 0; p < parts.length; p += 1) {
      expanded.push({
        index: idx,
        title:
          parts.length === 1 ? ch.title : `${ch.title} (${p + 1}/${parts.length})`,
        text: parts[p] ?? "",
      });
      idx += 1;
    }
  }
  return expanded;
}

function chunkByParagraphs(raw: string, targetChars: number): string[] {
  const paras = raw
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let buf = "";
  for (const p of paras) {
    if (buf.length + p.length + 2 > targetChars && buf.length > 500) {
      chunks.push(buf.trim());
      buf = p;
    } else {
      buf = buf ? `${buf}\n\n${p}` : p;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks.length > 0 ? chunks : [raw.trim()].filter(Boolean);
}
