import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

export type Generation = {
  id: string;
  createdAt: string;
  prompt: string;
  notes: string;
  source?: "openai" | "upload";
  quality?: "low" | "medium" | "high";
  size: string;
  referenceFile: string | null;
  outputFile: string;
  selectedAsCover: boolean;
};

export type BookStudioManifest = {
  slug: string;
  gutenbergId?: number;
  title: string;
  author: string;
  generations: Generation[];
};

export function studioDir(root: string, slug: string): string {
  return path.join(root, "data", "cover-studio", slug);
}

export async function ensureStudioDir(root: string, slug: string): Promise<string> {
  const dir = studioDir(root, slug);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export async function readManifest(
  root: string,
  slug: string,
): Promise<BookStudioManifest | null> {
  const file = path.join(studioDir(root, slug), "manifest.json");
  try {
    const raw = await fs.readFile(file, "utf8");
    return JSON.parse(raw) as BookStudioManifest;
  } catch {
    return null;
  }
}

export async function writeManifest(
  root: string,
  manifest: BookStudioManifest,
): Promise<void> {
  const dir = await ensureStudioDir(root, manifest.slug);
  await fs.writeFile(
    path.join(dir, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
}

export function newGenerationId(): string {
  return randomUUID().slice(0, 8);
}
