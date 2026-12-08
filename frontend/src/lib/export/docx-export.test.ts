import { describe, expect, it } from 'vitest';

import { manuscriptToDocx, markdownToBlocks } from './docx-export';

describe('markdownToBlocks', () => {
  it('turns the assembled manuscript into title, chapter headings, paragraphs and bullets', () => {
    const md = `# My book

## 1. Why cats scratch

Cats scratch to **mark** and to *stretch*.
It keeps claws sharp.

- one reason
- another reason

## 2. What to do

Offer a post.
`;
    expect(markdownToBlocks(md)).toEqual([
      { kind: 'title', text: 'My book' },
      { kind: 'h1', text: '1. Why cats scratch' },
      { kind: 'paragraph', text: 'Cats scratch to mark and to stretch.\nIt keeps claws sharp.' },
      { kind: 'bullet', text: 'one reason' },
      { kind: 'bullet', text: 'another reason' },
      { kind: 'h1', text: '2. What to do' },
      { kind: 'paragraph', text: 'Offer a post.' },
    ]);
  });

  it('keeps a full link as a link, a relative one as its text, and drops inline code marks', () => {
    expect(markdownToBlocks('See [the guide](https://x.y) and `code`.')).toEqual([{ kind: 'paragraph', text: 'See [the guide](https://x.y) and code.' }]);
    expect(markdownToBlocks('See [v3](/projects/p?stage=s&v=3) here.')).toEqual([{ kind: 'paragraph', text: 'See v3 here.' }]);
    // A stage id's underscores are not emphasis.
    expect(markdownToBlocks('Open [Check dates v3](https://app.test/projects/p?stage=check_dates_and_gaps&v=3).')).toEqual([
      { kind: 'paragraph', text: 'Open [Check dates v3](https://app.test/projects/p?stage=check_dates_and_gaps&v=3).' },
    ]);
  });
});

describe('the lines and links a record is written with (L-447, L-449)', () => {
  // The client's Larch Workshop: the saved draft is four lines, and Word printed them as one.
  const LARCH = [
    'DRAFT: Internal equipment note, record LW-24',
    'Job LW-24 needs 16 clamps.',
    'On hand: 12 bench clamps and 2 portable clamps, 14 in total.',
    'Shortfall: 2 more clamps are needed to cover the job.',
  ].join('\n');

  it('four lines stay four lines', () => {
    expect(markdownToBlocks(`# Larch\n\n${LARCH}\n`)).toEqual([
      { kind: 'title', text: 'Larch' },
      { kind: 'paragraph', text: LARCH },
    ]);
  });

  it('the Word file breaks the lines and makes full links clickable, in text and in tables', async () => {
    const md = `# Larch\n\n${LARCH}\n\n| Record | Version shown |\n|---|---|\n| Check dates | [v3](https://www.example.test/projects/p1?stage=check_dates&v=3) |\n`;
    const blob = await manuscriptToDocx(md, 'Larch');
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml.match(/<w:br\/>/g)?.length).toBe(3);
    expect(xml).toContain('Shortfall: 2 more clamps are needed to cover the job.');
    expect(xml).toContain('<w:hyperlink');
    expect(xml).not.toContain('](https://');
    const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
    expect(rels).toContain('https://www.example.test/projects/p1?stage=check_dates&amp;v=3');
  });
});

describe('manuscriptToDocx', () => {
  it('produces a Word file', async () => {
    const blob = await manuscriptToDocx('# T\n\n## 1. One\n\nBody.', 'T');
    expect(blob.size).toBeGreaterThan(1000);
    expect(blob.type).toContain('wordprocessingml');
  });
});

describe('placed images (3 Oct call)', () => {
  it('reads an image on its own line as an image block', () => {
    expect(markdownToBlocks('Text\n\n![A lioness](project-file:11111111-aaaa)\n\nMore')).toEqual([
      { kind: 'paragraph', text: 'Text' },
      { kind: 'image', id: '11111111-aaaa', text: 'A lioness' },
      { kind: 'paragraph', text: 'More' },
    ]);
  });

  it('builds a Word file with an image it cannot embed captioned instead', async () => {
    const blob = await manuscriptToDocx('# T\n\n![Gone](project-file:22222222-bbbb)', 'T', {});
    expect(blob.size).toBeGreaterThan(0);
  });
});

describe('right-to-left lines (Sean, 24 Oct: Arabic)', () => {
  it('is read from the first letter', async () => {
    const { rightToLeft } = await import('./docx-export');
    expect(rightToLeft('مرحبا بالعالم')).toBe(true);
    expect(rightToLeft('1. مرحبا')).toBe(true);
    expect(rightToLeft('Hello مرحبا')).toBe(false);
    expect(rightToLeft('你好')).toBe(false);
  });
});

describe('tables are Word tables (27 Nov, production pass)', () => {
  const md = '# Plan\n\n## 1. Key dates\n\n| Step | Date |\n|---|---|\n| Delivery | Wednesday, April 7 |\n| Switch | **Tuesday, April 20** |\n\nAfter the table.';

  it('reads a header row, a rule row and the rows under it as one table', () => {
    expect(markdownToBlocks(md)).toEqual([
      { kind: 'title', text: 'Plan' },
      { kind: 'h1', text: '1. Key dates' },
      { kind: 'table', rows: [['Step', 'Date'], ['Delivery', 'Wednesday, April 7'], ['Switch', 'Tuesday, April 20']] },
      { kind: 'paragraph', text: 'After the table.' },
    ]);
  });

  it('a line of pipes with no rule row under it stays text', () => {
    expect(markdownToBlocks('| not a table |\nnext line')).toEqual([{ kind: 'paragraph', text: '| not a table |\nnext line' }]);
  });

  it('a table at the very end is kept', () => {
    expect(markdownToBlocks('| A | B |\n|---|---|\n| 1 | 2 |').at(-1)).toEqual({ kind: 'table', rows: [['A', 'B'], ['1', '2']] });
  });

  it('the Word file holds a table, not the pipes', async () => {
    const blob = await manuscriptToDocx(md, 'Plan');
    const JSZip = (await import('jszip')).default;
    const xml = await (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    expect(xml).toContain('<w:tbl>');
    expect(xml).not.toContain('|---|');
    expect(xml).toContain('Tuesday, April 20');
  });
});

describe('a quote is a quote in Word (8 Dec hand pass)', () => {
  // Final handoff v4 on a Willow notice copy, downloaded from Share or hand off: Word printed the ">".
  const HANDOFF = [
    '## Approved opening sentence',
    '',
    '> The Willow Room opens at 11:45 a.m. on Saturday.',
    '',
    '## Approved notice text',
    '',
    '> **Internal notice: for colleagues only**',
    '>',
    '> The Willow Room opens at 11:45 a.m. on Saturday.',
    '',
    'Distribution: Not done.',
  ].join('\n');

  it('reads quoted lines as one quote each, without the marks', () => {
    expect(markdownToBlocks(HANDOFF)).toEqual([
      { kind: 'h1', text: 'Approved opening sentence' },
      { kind: 'quote', text: 'The Willow Room opens at 11:45 a.m. on Saturday.' },
      { kind: 'h1', text: 'Approved notice text' },
      { kind: 'quote', text: 'Internal notice: for colleagues only\nThe Willow Room opens at 11:45 a.m. on Saturday.' },
      { kind: 'paragraph', text: 'Distribution: Not done.' },
    ]);
  });

  it('a ">" inside a line is text, not a quote', () => {
    expect(markdownToBlocks('Sales > 4,000 units.')).toEqual([{ kind: 'paragraph', text: 'Sales > 4,000 units.' }]);
  });

  it('the Word file sets the quote in, with no ">" before it', async () => {
    const blob = await manuscriptToDocx(HANDOFF, 'Handoff');
    const JSZip = (await import('jszip')).default;
    const xml = await (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string');
    expect(xml).not.toContain('&gt; The Willow Room');
    expect(xml).not.toContain('>&gt;');
    expect(xml).toContain('w:left="720"');
    expect(xml).toContain('The Willow Room opens at 11:45 a.m. on Saturday.');
  });
});
