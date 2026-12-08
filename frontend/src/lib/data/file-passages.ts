/**
 * The passages of the project's documents that bear on a question in the side chat (L-481). Pure, except
 * `withFilePassages`, which reads the files.
 *
 * 6 Dec, the client's Regge project: "If I upload a .md file to the project, can the side chat read it? It says
 * the file is there, with 42 lines, but can't see what is in it." The chat was told each file's name and size; its
 * words reached the chat only with the message it was attached to, or once added to the project context. Now the
 * browser reads the document from storage (it is the user's, under RLS) and sends the passages that match the
 * question, each with its file and lines, so the reply can quote them and say where they are.
 */
import { isDocument } from './preview';

export interface FilePassage {
  /** "lines 12–19" */
  lines: string;
  text: string;
}

const STOP = new Set(['about', 'after', 'again', 'also', 'and', 'any', 'are', 'can', 'could', 'does', 'file', 'files', 'for', 'from', 'have', 'into', 'it', 'its', 'just', 'like', 'more', 'most', 'please', 'read', 'say', 'says', 'show', 'tell', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'what', 'when', 'where', 'which', 'while', 'with', 'would', 'your', 'you', 'uploaded', 'attached', 'document']);
const termsOf = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu) ?? []).map((w) => w.replace(/[.'’-]+$/, '')).filter((w) => (w.length >= 4 || /\d/.test(w)) && !STOP.has(w)));

/** A short file is sent whole; a long one, in chunks of this many lines. */
const WHOLE_UNDER = 3_000;
const CHUNK_LINES = 8;
const PASSAGE_MAX = 1_600;

/** The passages of one document that share the question's words, in reading order; the whole of a short one. */
export function passagesFor(question: string, text: string, most = 3): FilePassage[] {
  const lines = text.split('\n');
  if (!text.trim()) return [];
  if (text.length <= WHOLE_UNDER) return [{ lines: `lines 1–${lines.length}`, text: text.trim() }];
  const asked = termsOf(question);
  if (!asked.size) return [];
  const chunks: { from: number; to: number; text: string; score: number }[] = [];
  for (let i = 0; i < lines.length; i += CHUNK_LINES) {
    const body = lines.slice(i, i + CHUNK_LINES).join('\n');
    if (!body.trim()) continue;
    const have = termsOf(body);
    const score = [...asked].filter((w) => have.has(w)).length;
    if (score) chunks.push({ from: i + 1, to: Math.min(lines.length, i + CHUNK_LINES), text: body.trim().slice(0, PASSAGE_MAX), score });
  }
  return chunks
    .sort((a, b) => b.score - a.score || a.from - b.from)
    .slice(0, most)
    .sort((a, b) => a.from - b.from)
    .map((c) => ({ lines: c.from === c.to ? `line ${c.from}` : `lines ${c.from}–${c.to}`, text: c.text }));
}

/** The documents among a project's files whose words the chat may be given. */
export function readableFiles<F extends { name: string }>(files: readonly F[] | null | undefined): F[] {
  return (files ?? []).filter((f) => isDocument(f.name));
}

/** At most this much of the files' text goes with one question. */
export const PASSAGES_BUDGET = 12_000;

/**
 * The chat context with each document's passages for this question added to its line in `files`. Files that
 * cannot be read are left as they were: the chat says it cannot see them, as before.
 */
export async function withFilePassages<C extends { files?: { name: string; note?: string; passages?: string[] }[] | null }>(
  context: C,
  files: readonly { id: string; name: string; path: string }[] | null | undefined,
  question: string,
  read: (file: { id: string; name: string; path: string }) => Promise<string | null>
): Promise<C> {
  const docs = readableFiles(files);
  if (!docs.length || !context.files?.length) return context;
  let left = PASSAGES_BUDGET;
  const texts = await Promise.all(docs.map((f) => read(f).catch(() => null)));
  const byName = new Map<string, string[]>();
  docs.forEach((f, i) => {
    const text = texts[i];
    if (!text || left <= 0) return;
    const found = passagesFor(question, text).map((p) => `[${f.name}, ${p.lines}]\n${p.text}`);
    const kept: string[] = [];
    for (const p of found) {
      if (p.length > left) break;
      kept.push(p);
      left -= p.length;
    }
    if (kept.length) byName.set(f.name, kept);
  });
  if (!byName.size) return context;
  return { ...context, files: context.files.map((f) => (byName.has(f.name) ? { ...f, passages: byName.get(f.name) } : f)) };
}
