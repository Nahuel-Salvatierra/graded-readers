# Graded Readers (local phase)

Read public-domain English books rewritten to **CEFR A2 / B2**, with Spanish glosses. This phase is **fully local**: ingest → convert with a local LLM (or heuristic fallback) → Vite app on localhost. No S3/backend yet.

## Quick start (smoke test)

```bash
cd graded-readers
npm install
npm install --prefix app
npm run pilot:prepare
npm run sync:books
npm run dev
```

Open the URL Vite prints (usually `http://localhost:5173`).

## Pipeline

| Command | What it does |
|---------|----------------|
| `npm run ingest:catalog` | Download Gutenberg `pg_catalog.csv.gz`, filter English fiction-ish titles (`INGEST_LIMIT`, default 500) |
| `npm run download:texts` | Download plain text with rate limit + checkpoint (`DOWNLOAD_TARGET=100` para meta total; salta converted/skipped) |
| `npm run convert:chapters` | Split chapters, rewrite A2+B2 via Ollama (or heuristic if offline), write `data/out/` (all chapters by default; resume-safe) |
| `npm run convert:worker` | **Background loop:** convert pending → sync books → sleep → repeat |
| `npm run convert:ready10` | Convert up to 10 short books to full A2+B2 (≥70%); catalog lists only ready books |
| `npm run cefr:judge` | Re-juzgar capítulos (Cursor `claude-sonnet-5-6` si hay `CURSOR_API_KEY`, si no Anthropic Claude con `ANTHROPIC_API_KEY`, si no DeepSeek; `--slug`, `--level`) |
| `npm run dict:import` | Download FreeDict + Apertium + MUSE en-es → `wordlists/open-en-es.json` |
| `npm run dict:build` | Merge open dict + chapter glosses + curated overrides; Ollama gap-fill → `en-es.json` |
| `npm run dict:coverage` | Report corpus hit rate vs `en-es.json` (exit 1 if &lt; 95%) |
| `npm run covers:fetch` | Download Gutenberg covers once into `app/public/covers/{id}.jpg` (offline at runtime) |
| `npm run pilot:prepare` | Write committed pilot (*Alice*) without network/LLM |
| `npm run sync:books` | Copy `data/out` → `app/public/books` (local/dev) |
| `npm run sync:shell` | Thin shell: empty catalog + dictionary (CDN/APK) |
| `npm run publish:cdn` | Staging: upload every ready book + covers/dict to S3 (+ CloudFront invalidate) |
| `npm run publish:production` | Production: same upload, only approved books, under `production/` |
| `npm run build:apk` | Thin APK; requires `VITE_CONTENT_BASE_URL` in `app/.env.production` |
| `npm run dev` | Sync books + Vite dev server |

See [STATUS.md](STATUS.md) for what is already done vs pending.

### Convert options

```bash
# Background worker (recommended while reading/dev)
CONVERT_HEURISTIC=1 npm run convert:worker

# One-shot: all pending chapters (0 = unlimited)
CONVERT_HEURISTIC=1 CONVERT_LIMIT=0 CONVERT_MAX_CHAPTERS=0 npm run convert:chapters

# Ollama (default host/model)
OLLAMA_HOST=http://127.0.0.1:11434 OLLAMA_MODEL=llama3.1 npm run convert:chapters
```

### Download options

```bash
DOWNLOAD_LIMIT=10 DOWNLOAD_DELAY_MS=1500 MIN_CHARS=20000 MAX_CHARS=400000 npm run download:texts
```

## Layout

- `scripts/` — ingest, download, convert, sync, pilot
- `data/sources/` — raw Gutenberg text (gitignored)
- `data/out/` — graded JSON (gitignored except pilot)
- `app/` — Vite + React + TypeScript static reader
- `prompts/` — CEFR rewrite prompts
- `wordlists/` — A2/B2 lists + ES gloss dictionary
- `schemas/content.ts` — Zod schemas for meta/chapter/catalog/manifest

### Dictionary options

```bash
npm run dict:import
# Gap-fill remaining corpus tokens (DeepSeek if DEEPSEEK_API_KEY set, else Ollama)
npm run dict:build
DICT_GAP_LIMIT=500 npm run dict:build
DICT_SKIP_GAP=1 npm run dict:build
npm run dict:coverage
```

Open bilingual sources: [FreeDict eng-spa](https://freedict.org/) (GPL), [Apertium eng-spa](https://github.com/apertium/apertium-eng-spa) (GPL), and [MUSE en-es](https://github.com/facebookresearch/MUSE) ground-truth word pairs. Curated overrides live in `wordlists/gloss-es.json`.

## Legal

Only use Project Gutenberg texts that are public domain in your jurisdiction. Store the source URL in each book `meta.json`. Graded rewrites are new derivatives for language learning; do not redistribute copyrighted editions. FreeDict and Apertium dictionary data are GPL; keep attribution if you redistribute the bundled `en-es.json`.

## AI providers (what we use)

| Use case | Provider / model | Env |
|---|---|---|
| Chapter rewrite (local default) | Ollama (`llama3.1`) | `OLLAMA_HOST`, `OLLAMA_MODEL`, `REWRITE_PROVIDER=ollama` |
| Chapter rewrite (cloud agents) | Cursor Grok (`grok-4.7`) | `CURSOR_API_KEY`, `REWRITE_PROVIDER=grok`, `REWRITE_CURSOR_MODEL` |
| CEFR judge (preferred) | Cursor (`claude-sonnet-5-6`) | `CURSOR_API_KEY`, `JUDGE_PROVIDER=cursor`, `CURSOR_JUDGE_MODEL` |
| CEFR judge (Anthropic direct) | Anthropic Claude (`claude-sonnet-5-6`) | `ANTHROPIC_API_KEY`, `JUDGE_PROVIDER=anthropic`, `ANTHROPIC_JUDGE_MODEL` |
| CEFR judge (fallback) | DeepSeek chat | `DEEPSEEK_API_KEY`, `JUDGE_PROVIDER=deepseek` |
| Dictionary gap-fill | DeepSeek if set, else Ollama | `DEEPSEEK_API_KEY` / Ollama |
| Book covers (Cover Studio, local) | OpenAI Images API **`gpt-image-2`** | `OPENAI_API_KEY`, `OPENAI_IMAGE_MODEL=gpt-image-2`, `OPENAI_IMAGE_QUALITY=medium` (low/medium/high) |

Cover Studio (local only):

```bash
# Terminal A — Cover Studio
npm run covers:studio
# → http://localhost:5177/cover-studio/
# (also proxied at http://localhost:5173/cover-studio/ when the reader is running)

# Terminal B — reader app
npm run dev
# → http://localhost:5173/
```

Generations are stored under `data/cover-studio/` (gitignored). Selecting a tapa copies JPG to `app/public/covers/{gutenbergId}.jpg`. Prompt rules live in `.cursor/skills/book-cover-art/`.

## CDN (remote books)

Content lives on S3 + CloudFront. The APK does **not** bundle the library; it fetches on demand and caches opened chapters locally (LRU). Builds with `VITE_CONTENT_BASE_URL` set also leave out `public/covers`, because covers load from the CDN.

```bash
# 1) Deploy infra (bucket + CloudFront)
cd infra && npm install && npx cdk deploy
# Note BucketName, DistributionId, ContentBaseUrl outputs

# 2) Publish content
cd ..
CDN_BUCKET=... CLOUDFRONT_DISTRIBUTION_ID=... npm run publish:cdn

# 3) Point the app at CloudFront and build APK
# app/.env.production → VITE_CONTENT_BASE_URL=https://xxxx.cloudfront.net
npm run build:apk
```

### Approving books for production

1. Run `npm run covers:studio` and open the "Aprobar libros" tab (`/cover-studio/#/review`). It is a local tool and is never part of the app build.
2. Approve or reject each book. Only complete levels are listed and published: nothing cut, missing or repeated against `data/sources`, and no chapter under 15% of its original length (`scripts/lib/completeness.ts`). Decisions are saved in `data/publish-approvals.json` (commit it).
3. Run `npm run publish:production`. Books that are not approved are left out, and removed from `production/` if they were there.
4. Production builds must use `VITE_CONTENT_BASE_URL=https://xxxx.cloudfront.net/production`.

Local web dev still uses `npm run sync:books` + empty `VITE_CONTENT_BASE_URL`. Search is client-side over `catalog.json` (title / author / slug).
