export type CoverPromptInput = {
  title: string;
  author: string;
  notes?: string;
  hasReference: boolean;
};

/** Prompt aligned with .cursor/skills/book-cover-art */
export function buildCoverPrompt(input: CoverPromptInput): string {
  const notes = input.notes?.trim();
  const referenceClause = input.hasReference
    ? "Use the attached reference as visual guidance for composition, palette, and motif, adapted into a new flat cover for this exact title."
    : "Invent a clear, inviting cover motif that fits a graded English reader.";

  return [
    "Flat front cover artwork only. Full-bleed 2D book-cover design. Do not depict a physical book, 3D mockup, shelf, table, hands, hardcover thickness, pages, or product photo. The image IS the cover.",
    `Title: ${input.title}`,
    `Author: ${input.author}`,
    "Portrait cover suitable as a mobile app thumbnail; bold readable title typography on the cover plane; limited cohesive palette; illustration or graphic poster style; friendly graded-reader mood (clear, inviting, not gore).",
    referenceClause,
    notes ? `Extra direction: ${notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
