import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const fromProcess = (process.env.VITE_CONTENT_BASE_URL ?? "").trim();
const fromProd = readEnvFile(path.join(appRoot, ".env.production"));
const fromEnv = readEnvFile(path.join(appRoot, ".env"));
const value = (
  fromProcess ||
  fromProd.VITE_CONTENT_BASE_URL ||
  fromEnv.VITE_CONTENT_BASE_URL ||
  ""
).trim();

if (!value) {
  console.error(
    "VITE_CONTENT_BASE_URL is required for APK builds (thin shell, remote books).\n" +
      "Set it in app/.env.production — see app/.env.production.example\n" +
      "Use the ContentBaseUrl output from: cd infra && npx cdk deploy",
  );
  process.exit(1);
}

if (!/^https?:\/\//i.test(value)) {
  console.error(
    `VITE_CONTENT_BASE_URL must be an http(s) URL, got: ${value}`,
  );
  process.exit(1);
}

console.log(`Content CDN: ${value.replace(/\/+$/, "")}`);
