# Estado del proyecto (para no repetir trabajo)

## De dónde salen los datos

1. **Catálogo:** `npm run ingest:catalog` baja `pg_catalog.csv.gz` de Project Gutenberg y filtra inglés/ficción → `data/filtered-catalog.json`.
2. **Textos crudos:** `npm run download:texts` baja plain text (Alice #11, Looking-Glass #12, Snark #13 ya estánados) → `data/sources/<id>/text.txt` + checkpoint `data/manifest.json`.
3. **Capítulos graduados:** `npm run convert:chapters` / `npm run convert:worker` reescribe a A2/B2 → `data/out/<slug>/{a2,b2}/ch-NN.json`.
4. **App:** `npm run sync:books` copia a `app/public/books/`.

Alice en Gutenberg tiene **12 capítulos** (+ intro). Solo se veían 3 porque la primera corrida usó `CONVERT_MAX_CHAPTERS=3` a propósito (smoke test). Eso ya no es el default.

## Hecho

- [x] Repo local (`graded-readers/`)
- [x] Ingest + download con rate limit y manifest
- [x] Convert con resume + heurística si no hay Ollama
- [x] Worker en background: `npm run convert:worker`
- [x] App Vite: catálogo / libro / lector + glosas ES + progreso
- [x] Piloto Alice smoke-test (`npm run pilot:prepare`)
- [x] Lector rediseñado + modo Zen + temas claro/sepia/noche

## Hecho (fase juez / dual / glosas)

- [x] Schema `originalText` + `cefrCheck` (approvalPct, passesUsed)
- [x] Párrafos en convert + UI (`<p>`)
- [x] Juez CEFR (1–2 pasadas): Cursor SDK `claude-sonnet-5-6` (`CURSOR_API_KEY`) o DeepSeek fallback
- [x] Glosas build-time embebidas; long-press en lector
- [x] Toggle Aprendizaje | Original
- [x] Alice regenerada (primeros 3 caps) con DeepSeek; A2 queda `needs_rewrite` sin Ollama
- [x] Diccionario EN→ES completo: FreeDict + Apertium + MUSE → `npm run dict:import` / `dict:build` / `dict:coverage` (~100% corpus)

## No hecho (aún)

- [ ] Ollama encendido para rewrite A2 real + pasada 2 cuando % &lt; 70
- [ ] Regenerar corpus completo con Ollama + DeepSeek
- [x] Deploy path S3 / CloudFront (`infra/` + `npm run publish:cdn`); app uses `VITE_CONTENT_BASE_URL`
- [x] Client search (title/author/slug) + chapter LRU cache; thin APK via `sync:shell`
- [x] Cover Studio local (`npm run covers:studio`) con OpenAI Images API `gpt-image-2`
- [ ] Cuentas, audio, quizzes

## Regenerar / juzgar

```bash
# Con Ollama + juez Cursor (recomendado para A2 real)
CONVERT_FORCE=1 CONVERT_SLUG=11-alice npm run convert:chapters

# Cost test (recomendado): 100 caps nuevos con Grok del chat (Task agents) + juez DeepSeek
CONVERT_REWRITE_BUDGET=100 CONVERT_MIN_SOURCE_CHAPTERS=3 npx tsx scripts/prepare-grok-task-batch.ts
# Luego agentes Task model=grok-4.7 sobre data/grok-task-batch/parts/part-XX.txt
# npx tsx scripts/apply-grok-task-results.ts
# JUDGE_PROVIDER=deepseek JUDGE_LIMIT=100 CEFR_FORCE=1 npm run cefr:judge

# Flujo Claude sin API key: agentes Opus 5.6 reescriben, agentes Sonnet 5.6 juzgan
# Instrucciones: data/b2-completion/claude-{rewrite,judge,fix}-instructions.txt
#   COMPLETION_BATCH_DIR=data/b2-completion/<id> npx tsx scripts/prepare-completion-batch.ts --levels b2 <id>
#   (agentes Opus) npm run claude:judge -- check data/b2-completion/<id>
#   GROK_TASK_BATCH_DIR=data/b2-completion/<id> npx tsx scripts/apply-grok-task-results.ts
#   npm run claude:judge -- prepare ... (agentes Sonnet) npm run claude:judge -- apply ...

# Alternativa SDK (REWRITE_PROVIDER=grok) si hay CURSOR_API_KEY / Cursor.auth.login
REWRITE_PROVIDER=grok JUDGE_PROVIDER=deepseek CONVERT_REWRITE_BUDGET=100 \
  CONVERT_MIN_SOURCE_CHAPTERS=3 CONVERT_SKIP_GLOSS_FETCH=1 npm run convert:chapters

# Solo re-juzgar (Cursor premium por defecto si CURSOR_API_KEY está set)
JUDGE_PROVIDER=cursor npm run cefr:judge -- --slug 11-alice-s-adventures-in-wonderland

# Fallback DeepSeek
JUDGE_PROVIDER=deepseek npm run cefr:judge -- --slug 11-alice-s-adventures-in-wonderland

npm run sync:books && npm run dev
```

Requiere `CURSOR_API_KEY` y/o `DEEPSEEK_API_KEY` en `.env` (ver `.env.example`). Modelo Cursor juez por defecto: `claude-sonnet-5-6` (`CURSOR_JUDGE_MODEL`). Rewrite Grok: `REWRITE_PROVIDER=grok` + `REWRITE_CURSOR_MODEL=grok-4.7`.

Tapas: `OPENAI_API_KEY` + modelo **`gpt-image-2`** (`OPENAI_IMAGE_MODEL`, default `gpt-image-2`). `npm run covers:studio`.
