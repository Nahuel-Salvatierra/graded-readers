---
name: book-cover-art
description: >-
  Write prompts and review outputs for graded-reader book COVER ARTWORK
  (flat front-cover image), never 3D book mockups. Use when generating,
  editing, or selecting AI book covers / tapas for graded-readers.
---

# Book cover artwork (tapa)

## Goal

Produce a **flat front-cover design image**: the artwork that *is* the tapa.

This is **not** a photograph or render of a physical book object.

## Must look like

- Full-bleed **2D cover design** (illustration / graphic poster style)
- Single rectangular cover plane, edge-to-edge
- Readable title + author integrated as cover typography (or clear space for them)
- Mood matches the book (characters, setting, tone) at CEFR graded-reader vibes: clear, inviting, not horror-gore
- Portrait orientation preferred (~2:3), suitable as an app thumbnail

## Must NOT look like

- A 3D book standing / lying on a table
- Hardcover spine, pages, thickness, shadows of a physical volume
- Bookstore shelf mockup, hands holding a book, Amazon product shot
- Framed poster on a wall, or cover-inside-a-cover recursion
- Tiny cover floating on blank canvas with large margins

## Prompt recipe

Always include an explicit anti-mockup clause:

> Flat front cover artwork only. Full-bleed 2D book-cover design. Do not depict a physical book, 3D mockup, shelf, table, hands, or product photo. The image IS the cover.

Then add:

1. Book title and author
2. 1–2 sentence story mood / key visual motif
3. Style direction (e.g. painterly illustration, limited palette, bold graphic)
4. If a reference image is provided: keep composition / color language / character cues from the reference, but still output flat cover art for THIS title

## Model (Cover Studio)

Use OpenAI Images API model **`gpt-image-2`** (`OPENAI_IMAGE_MODEL`, default in Cover Studio). Do not use shutdown `gpt-image-1`.

## Output checklist

- [ ] No 3D book object visible
- [ ] Cover fills the frame
- [ ] Title readable at thumbnail size
- [ ] Distinct from generic stock fantasy/romance tropes when possible
