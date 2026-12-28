export type Level = "a2" | "b2";

export type ReviewStatus = "pending" | "approved" | "rejected";

export type ReviewBook = {
  slug: string;
  title: string;
  author: string;
  gutenbergId?: number;
  hasCover: boolean;
  levels: Level[];
  chapterCounts: Partial<Record<Level, number>>;
  minApprovalPct: Partial<Record<Level, number>>;
  status: ReviewStatus;
  decidedAt?: string;
  changedSinceDecision: boolean;
};

export type ReviewChapter = {
  id: string;
  title: string;
  text: string;
  originalText: string;
  approvalPct: number;
  summary: string;
};
