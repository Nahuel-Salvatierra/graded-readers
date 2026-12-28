import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "../..");
export const DATA = path.join(ROOT, "data");
export const CATALOG_RAW = path.join(DATA, "catalog-raw");
export const SOURCES = path.join(DATA, "sources");
export const OUT = path.join(DATA, "out");
export const MANIFEST_PATH = path.join(DATA, "manifest.json");
export const FILTERED_CATALOG_PATH = path.join(DATA, "filtered-catalog.json");
export const APPROVALS_PATH = path.join(DATA, "publish-approvals.json");
export const APP_BOOKS = path.join(ROOT, "app", "public", "books");
export const APP_COVERS = path.join(ROOT, "app", "public", "covers");
export const PROMPTS = path.join(ROOT, "prompts");
export const WORDLISTS = path.join(ROOT, "wordlists");
