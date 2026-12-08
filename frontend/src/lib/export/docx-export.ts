/**
 * The manuscript as a Word document (C4, Sean 28 Sep item 15: "I need to
 * see my book and pull it out as a Word or PDF file").
 *
 * Client-side, with the `docx` package loaded only when the button is
 * pressed — the backend stays a stateless LLM proxy and the project page does
 * not carry a document library it uses once. The Markdown the app already
 * assembles (`toManuscriptMarkdown`) is the source; the mapping is the plain
 * one — headings, paragraphs, bullets, quotes — with code and displayed equations
 * kept verbatim in a fixed-width font (M2, 8 Oct); a table is a Word table
 * (27 Nov). Fidelity beyond that is a known limitation, not a promise.
 */

import { normalizeMath } from '@/lib/markdown/math';
import { cells, TABLE_ROW, TABLE_RULE } from './markdown-tables';

export type DocBlock =
  | { kind: 'title' | 'h1' | 'h2' | 'h3' | 'paragraph' | 'bullet'; text: string }
  /**
   * A block quote, its lines kept apart (8 Dec hand pass: a handoff's approved sentence, quoted as
   * "> The Willow Room opens at 11:45 a.m. on Saturday.", reached Word with the ">" printed in front of it).
   */
  | { kind: 'quote'; text: string }
  /**
   * A fenced block of code, every line exactly as written (M2, 8 Oct): it
   * used to be joined into one paragraph with "# comment" lines read as
   * headings and "_" and "*" stripped, which changed what the code meant.
   */
  | { kind: 'code'; text: string; language: string }
  /** A displayed equation, as its LaTeX. */
  | { kind: 'math'; text: string }
  /** An image placed on its own line as `![caption](project-file:<id>)`. */
  | { kind: 'image'; id: string; text: string }
  /**
   * A Markdown table: the header row first (27 Nov, production pass: the plan's
   * key-dates table reached Word as one paragraph of pipes and dashes).
   */
  | { kind: 'table'; rows: string[][] };

/** An image's bytes, ready to embed. `type` is what Word can hold; others are captioned instead. */
export interface DocImage {
  data: ArrayBuffer;
  type: 'png' | 'jpg' | 'gif' | null;
  width: number;
  height: number;
}

const IMAGE_LINE = /^!\[([^\]]*)\]\(project-file:([0-9a-f-]{8,})\)$/i;
/** A Markdown link to a full address: `[v3](https://…/projects/…?stage=…&v=3)`. */
const FULL_LINK = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
/** Word's text width on an A4/Letter page at default margins, in pixels. */
const PAGE_WIDTH_PX = 600;

/** Markdown headings, paragraphs and bullets, as blocks. Pure. */
export function markdownToBlocks(markdown: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    // A line written on its own line stays on its own line (L-447, the client's Larch: four approved lines
    // reached Word as one): each is read alone and they are joined with a line break, not a space.
    if (paragraph.length) blocks.push({ kind: 'paragraph', text: paragraph.map((l) => inline(l)).join('\n') });
    paragraph = [];
  };
  // Code and displayed maths are kept whole and verbatim; everything else
  // is read line by line as before.
  let fence: { marker: string; language: string; lines: string[] } | null = null;
  let math: string[] | null = null;
  let table: string[][] | null = null;
  const lines = normalizeMath(markdown.replace(/\r\n?/g, '\n')).split('\n');
  for (const [at, raw] of lines.entries()) {
    if (table) {
      if (TABLE_ROW.test(raw)) {
        if (!TABLE_RULE.test(raw)) table.push(cells(raw, true));
        continue;
      }
      blocks.push({ kind: 'table', rows: table });
      table = null;
    }
    if (fence) {
      if (raw.trim().startsWith(fence.marker)) {
        blocks.push({ kind: 'code', text: fence.lines.join('\n'), language: fence.language });
        fence = null;
      } else fence.lines.push(raw);
      continue;
    }
    const opens = /^\s*(```|~~~)\s*([\w+#.-]*)/.exec(raw);
    if (opens) {
      flush();
      fence = { marker: opens[1], language: opens[2] ?? '', lines: [] };
      continue;
    }
    if (math) {
      if (raw.trim() === '$$') {
        blocks.push({ kind: 'math', text: math.join('\n') });
        math = null;
      } else math.push(raw);
      continue;
    }
    if (raw.trim() === '$$') {
      flush();
      math = [];
      continue;
    }
    // A header row with a rule row under it starts a table.
    if (TABLE_ROW.test(raw) && TABLE_RULE.test(lines[at + 1] ?? '') && /-/.test(lines[at + 1] ?? '')) {
      flush();
      table = [cells(raw, true)];
      continue;
    }
    const line = raw.trimEnd();
    const image = IMAGE_LINE.exec(line.trim());
    if (image) {
      flush();
      blocks.push({ kind: 'image', id: image[2], text: image[1] });
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1].length;
      blocks.push({ kind: level === 1 ? 'title' : level === 2 ? 'h1' : 'h2', text: inline(heading[2], false) });
      continue;
    }
    const deeper = /^#{4,6}\s+(.*)$/.exec(line);
    if (deeper) {
      flush();
      blocks.push({ kind: 'h3', text: inline(deeper[1], false) });
      continue;
    }
    const quoted = /^\s{0,3}>\s?(.*)$/.exec(line);
    if (quoted) {
      flush();
      const text = inline(quoted[1]);
      const last = blocks.at(-1);
      // Quoted lines in a row are one quote, each line on its own line, as a paragraph's are (L-447).
      if (last?.kind === 'quote' && /^\s{0,3}>/.test(lines[at - 1] ?? '')) {
        if (text) last.text = last.text ? `${last.text}\n${text}` : text;
      } else blocks.push({ kind: 'quote', text });
      continue;
    }
    const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      blocks.push({ kind: 'bullet', text: inline(bullet[1]) });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  if (table) blocks.push({ kind: 'table', rows: table });
  // An unclosed fence or equation is still kept, not lost.
  if (fence) blocks.push({ kind: 'code', text: fence.lines.join('\n'), language: fence.language });
  if (math) blocks.push({ kind: 'math', text: math.join('\n') });
  return blocks;
}

/**
 * Strip the inline Markdown a reader would not want to see literally. Inline
 * code and inline maths are set aside first and put back exactly: "a_i b_j"
 * and "__init__" lost their underscores to the emphasis rules (M2, 8 Oct).
 */
/** Whether a line's first letter is in a right-to-left script (Arabic, Hebrew). */
export function rightToLeft(text: string): boolean {
  const first = text.match(/\p{L}/u)?.[0] ?? '';
  return /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(first);
}

function inline(text: string, keepLinks = true): string {
  const kept: string[] = [];
  const keep = (s: string) => `\u0000${kept.push(s) - 1}\u0000`;
  return text
    .replace(/`([^`]+)`/g, (_m, code: string) => keep(code))
    .replace(/\$\$([^$]+)\$\$/g, (_m, tex: string) => keep(`\\(${tex}\\)`))
    // A full address stays a link, which Word makes clickable (L-449); its underscores are not emphasis.
    .replace(FULL_LINK, (m: string) => (keepLinks ? keep(m) : m))
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1$2')
    .replace(/(^|[^_])_([^_]+)_/g, '$1$2')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => kept[Number(i)])
    .trim();
}

/** Build the .docx. Loads `docx` on demand; returns the file as a Blob. */
export async function manuscriptToDocx(
  markdown: string,
  title: string,
  images: Record<string, DocImage> = {}
): Promise<Blob> {
  const docx = await import('docx');
  const { Document, HeadingLevel, ImageRun, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } = docx;
  const blocks = markdownToBlocks(markdown);
  // Arabic reads right to left in Word too (Sean, 24 Oct): the paragraph and its run.
  const bidi = (text: string) => (rightToLeft(text) ? { bidirectional: true } : {});
  const { ExternalHyperlink } = docx;
  /** A block's text as runs: a line break where the text has one, and each full-address link a link (L-447, L-449). */
  const runs = (text: string, style: { bold?: boolean } = {}) => {
    const rtl = rightToLeft(text) ? { rightToLeft: true } : {};
    return text.split('\n').flatMap((line, i) => {
      const out: (InstanceType<typeof TextRun> | InstanceType<typeof ExternalHyperlink>)[] = i > 0 ? [new TextRun({ text: '', break: 1 })] : [];
      let at = 0;
      for (const m of line.matchAll(FULL_LINK)) {
        if (m.index! > at) out.push(new TextRun({ text: line.slice(at, m.index), ...style, ...rtl }));
        out.push(new ExternalHyperlink({ link: m[2], children: [new TextRun({ text: m[1], style: 'Hyperlink', ...style, ...rtl })] }));
        at = m.index! + m[0].length;
      }
      if (at < line.length || !out.length) out.push(new TextRun({ text: line.slice(at), ...style, ...rtl }));
      return out;
    });
  };
  const children = blocks.flatMap((b): (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] | InstanceType<typeof Paragraph> => {
    switch (b.kind) {
      case 'table': {
        const width = Math.max(...b.rows.map((r) => r.length));
        const rows = b.rows.map(
          (r, i) =>
            new TableRow({
              tableHeader: i === 0,
              children: Array.from({ length: width }, (_, c) =>
                new TableCell({ children: [new Paragraph({ children: runs(r[c] ?? '', { bold: i === 0 }) })] })
              ),
            })
        );
        return [new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }), new Paragraph({ text: '', spacing: { after: 120 } })];
      }
      case 'image': {
        const img = images[b.id];
        const caption = new Paragraph({ children: [new TextRun({ text: b.text, italics: true })], spacing: { after: 200 } });
        if (!img?.type) return [new Paragraph({ children: [new TextRun({ text: `[Image: ${b.text}]`, italics: true })] })];
        const scale = img.width > PAGE_WIDTH_PX ? PAGE_WIDTH_PX / img.width : 1;
        return [
          new Paragraph({
            children: [
              new ImageRun({
                type: img.type,
                data: img.data,
                transformation: { width: Math.round((img.width || PAGE_WIDTH_PX) * scale), height: Math.round((img.height || 400) * scale) },
                altText: { name: b.text, description: b.text, title: b.text },
              }),
            ],
          }),
          caption,
        ];
      }
      case 'title':
        return new Paragraph({ text: b.text, heading: HeadingLevel.TITLE, ...bidi(b.text) });
      case 'h1':
        return new Paragraph({ text: b.text, heading: HeadingLevel.HEADING_1, pageBreakBefore: true, ...bidi(b.text) });
      case 'h2':
        return new Paragraph({ text: b.text, heading: HeadingLevel.HEADING_2, ...bidi(b.text) });
      case 'h3':
        return new Paragraph({ text: b.text, heading: HeadingLevel.HEADING_3, ...bidi(b.text) });
      case 'bullet':
        return new Paragraph({ children: runs(b.text), bullet: { level: 0 }, ...bidi(b.text) });
      case 'quote':
        // Set in from the margin with a rule beside it, as the reader shows a quote.
        return new Paragraph({
          children: runs(b.text),
          indent: { left: 720 },
          border: { left: { style: docx.BorderStyle.SINGLE, size: 12, color: 'A0A0A0', space: 12 } },
          spacing: { after: 200 },
          ...bidi(b.text),
        });
      case 'code':
      case 'math':
        // One run per line, in a fixed-width font, so indentation and every
        // character survive; the LaTeX of an equation is kept to be reused.
        return new Paragraph({
          children: b.text.split('\n').map((line, i) => new TextRun({ text: line, font: 'Consolas', size: 19, ...(i > 0 ? { break: 1 } : {}) })),
          spacing: { before: 120, after: 200 },
          ...(b.kind === 'math' ? { alignment: docx.AlignmentType.CENTER } : {}),
        });
      default:
        return new Paragraph({ children: runs(b.text), spacing: { after: 200 }, ...bidi(b.text) });
    }
  });
  const doc = new Document({
    creator: 'PromptMaster',
    title,
    sections: [{ children }],
  });
  return Packer.toBlob(doc);
}
