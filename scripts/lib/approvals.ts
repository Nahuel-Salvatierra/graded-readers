import fs from "node:fs/promises";
import { z } from "zod";
import { writeJson } from "./fs.js";
import { APPROVALS_PATH } from "./paths.js";

export const DecisionStatusSchema = z.enum(["approved", "rejected"]);
export type DecisionStatus = z.infer<typeof DecisionStatusSchema>;

const ApprovalsSchema = z.record(
  z.string(),
  z.object({ status: DecisionStatusSchema, decidedAt: z.string() }),
);
export type Approvals = z.infer<typeof ApprovalsSchema>;

function isMissingFile(err: Error): boolean {
  return "code" in err && err.code === "ENOENT";
}

export async function readApprovals(): Promise<Approvals> {
  try {
    const raw = await fs.readFile(APPROVALS_PATH, "utf8");
    return ApprovalsSchema.parse(JSON.parse(raw));
  } catch (err) {
    if (err instanceof Error && isMissingFile(err)) return {};
    throw err;
  }
}

export async function saveDecision(
  slug: string,
  status: DecisionStatus | null,
): Promise<Approvals> {
  const approvals = await readApprovals();
  if (status) {
    approvals[slug] = { status, decidedAt: new Date().toISOString() };
  } else {
    delete approvals[slug];
  }
  const sorted = Object.fromEntries(
    Object.entries(approvals).sort(([a], [b]) => a.localeCompare(b)),
  );
  await writeJson(APPROVALS_PATH, sorted);
  return sorted;
}
