/**
 * Writes a committed pilot book (Alice excerpts) for smoke tests without Ollama.
 */
import path from "node:path";
import type { BookMeta, Catalog, Chapter } from "../schemas/content.js";
import { OUT } from "./lib/paths.js";
import { ensureDir, readJson, writeJson } from "./lib/fs.js";

const SLUG = "pilot";

const originalCh1 = `Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it.

So she was considering in her own mind whether the pleasure of making a daisy-chain would be worth the trouble of getting up and picking the daisies, when suddenly a White Rabbit with pink eyes ran close by her.`;

const originalCh2 = `Alice found a little bottle and drank it. She grew very tall and then cried until there was a large pool of tears.

She ate a cake, became small again, and swam in the pool of tears until she met a mouse.`;

const a2Chapters: Omit<Chapter, "level">[] = [
  {
    id: "ch-01",
    index: 0,
    title: "Down the Rabbit-Hole",
    summary: "Alice follows a white rabbit and falls down a long hole.",
    text: `Alice sits by her sister. She feels bored. Suddenly she sees a white rabbit. The rabbit has a watch. He looks at the time and runs.

Alice stands up and runs after him. She goes down a rabbit-hole. She falls for a long time. She sees cupboards and books on the walls. At last she lands on leaves.

She looks around. There is a long hall with many doors. All the doors are locked. She finds a little key. She opens a small door. Behind the door she sees a beautiful garden.`,
    originalText: originalCh1,
    glosses: [
      { word: "bored", glossEs: "aburrida" },
      { word: "rabbit", glossEs: "conejo" },
      { word: "watch", glossEs: "reloj" },
      { word: "cupboards", glossEs: "armarios" },
      { word: "locked", glossEs: "cerradas con llave" },
      { word: "garden", glossEs: "jardín" },
    ],
    cefrCheck: {
      targetLevel: "a2",
      approvalPct: 92,
      verdict: "pass",
      passesUsed: 1,
      summary: "Pilot hand-written A2 sample.",
      checkedAt: new Date().toISOString(),
      judgeModel: "deepseek-chat",
    },
  },
  {
    id: "ch-02",
    index: 1,
    title: "The Pool of Tears",
    summary: "Alice grows big, then small, and swims in a pool of tears.",
    text: `Alice drinks from a bottle. She grows very tall. She cannot go through the small door. She feels sad and she cries. Her tears make a big pool.

Then she eats a little cake. She becomes very small again. She falls into the pool of tears. She swims. She meets a mouse in the water. She speaks to the mouse, but she talks about cats. The mouse is afraid and swims away.`,
    originalText: originalCh2,
    glosses: [
      { word: "tears", glossEs: "lágrimas" },
      { word: "pool", glossEs: "charco / piscina" },
      { word: "mouse", glossEs: "ratón" },
      { word: "afraid", glossEs: "asustado" },
    ],
    cefrCheck: {
      targetLevel: "a2",
      approvalPct: 90,
      verdict: "pass",
      passesUsed: 1,
      summary: "Pilot hand-written A2 sample.",
      checkedAt: new Date().toISOString(),
      judgeModel: "deepseek-chat",
    },
  },
];

const b2Chapters: Omit<Chapter, "level">[] = [
  {
    id: "ch-01",
    index: 0,
    title: "Down the Rabbit-Hole",
    summary: "Curious Alice chases a hurried white rabbit and tumbles into Wonderland.",
    text: `Alice was sitting beside her sister on the bank, feeling rather bored, when a white rabbit with pink eyes ran close by her. To her surprise, the rabbit took a watch out of its waistcoat-pocket, looked at it, and hurried on.

Alice jumped up and followed him across the field. She went down after him into a large rabbit-hole under the hedge. Suddenly she found herself falling down a very deep well. As she fell, she noticed cupboards and bookshelves on the sides.

At last she landed gently on a heap of dry leaves. She stood up and found herself in a long hall lined with locked doors. On a little glass table she discovered a tiny golden key. It opened a small door that led into the loveliest garden she had ever seen.`,
    originalText: originalCh1,
    glosses: [
      { word: "curious", glossEs: "curiosa" },
      { word: "waistcoat", glossEs: "chaleco" },
      { word: "hedge", glossEs: "seto" },
      { word: "heap", glossEs: "montón" },
      { word: "loveliest", glossEs: "más hermoso" },
    ],
    cefrCheck: {
      targetLevel: "b2",
      approvalPct: 88,
      verdict: "pass",
      passesUsed: 1,
      summary: "Pilot hand-written B2 sample.",
      checkedAt: new Date().toISOString(),
      judgeModel: "deepseek-chat",
    },
  },
  {
    id: "ch-02",
    index: 1,
    title: "The Pool of Tears",
    summary: "Alice changes size twice and ends up swimming in her own tears.",
    text: `Alice found a bottle labelled “DRINK ME.” She tasted it carefully, then finished it and began to grow taller and taller until her head nearly struck the ceiling. The little door was now far below her. Feeling helpless, she sat down and cried until a large pool of tears formed around her.

Later she ate a small cake marked “EAT ME” and shrank again. She slipped into the salty pool and swam about, trying to find the shore. A mouse was swimming nearby. Alice tried to make polite conversation, but when she mentioned her cat Dinah, the mouse panicked and swam away as fast as it could.`,
    originalText: originalCh2,
    glosses: [
      { word: "labelled", glossEs: "etiquetada" },
      { word: "ceiling", glossEs: "techo" },
      { word: "helpless", glossEs: "impotente / sin recursos" },
      { word: "shrank", glossEs: "se encogió" },
      { word: "panicked", glossEs: "entró en pánico" },
    ],
    cefrCheck: {
      targetLevel: "b2",
      approvalPct: 87,
      verdict: "pass",
      passesUsed: 1,
      summary: "Pilot hand-written B2 sample.",
      checkedAt: new Date().toISOString(),
      judgeModel: "deepseek-chat",
    },
  },
];

async function writeLevel(
  level: "a2" | "b2",
  chapters: Omit<Chapter, "level">[],
): Promise<void> {
  const dir = path.join(OUT, SLUG, level);
  await ensureDir(dir);
  for (const ch of chapters) {
    const full: Chapter = { ...ch, level };
    await writeJson(path.join(dir, `${ch.id}.json`), full);
  }
}

async function main(): Promise<void> {
  await writeLevel("a2", a2Chapters);
  await writeLevel("b2", b2Chapters);

  const meta: BookMeta = {
    slug: SLUG,
    gutenbergId: 11,
    title: "Alice's Adventures in Wonderland (pilot)",
    author: "Lewis Carroll",
    language: "en",
    sourceUrl: "https://www.gutenberg.org/ebooks/11",
    publicDomainNote:
      "Pilot excerpts inspired by the public-domain Project Gutenberg text #11. Simplified for CEFR A2/B2 smoke tests.",
    levels: ["a2", "b2"],
    chapterCounts: { a2: 2, b2: 2 },
  };
  await writeJson(path.join(OUT, SLUG, "meta.json"), meta);

  const existing = await readJson<Catalog>(path.join(OUT, "catalog.json"));
  const pilotEntry = {
    slug: meta.slug,
    title: meta.title,
    author: meta.author,
    levels: meta.levels,
    chapterCounts: meta.chapterCounts,
  };
  const others = existing?.books.filter((b) => b.slug !== SLUG) ?? [];
  await writeJson(path.join(OUT, "catalog.json"), {
    generatedAt: new Date().toISOString(),
    books: [pilotEntry, ...others].sort((a, b) => a.title.localeCompare(b.title)),
  });
  console.log(`Pilot ready at ${path.join(OUT, SLUG)}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
