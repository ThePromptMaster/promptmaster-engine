/**
 * A line written on its own line is shown on its own line (L-447). Pure.
 *
 * Markdown joins a single newline inside a paragraph into a space, so the client's Larch note
 * ("Approved by: …", "Date: …", "Version: …", "Status: …", four lines in the saved text) read
 * as one run-on line in the stage, the handoff, print and the finished screen. This remark
 * plugin turns each newline inside a text node into a line break, as remark-breaks does,
 * without the dependency. Code, inline code and maths are other node types and keep theirs.
 */
interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
}

function split(node: MdNode): void {
  if (!node.children) return;
  const out: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === 'text' && child.value?.includes('\n')) {
      child.value.split(/\r?\n/).forEach((part, i) => {
        if (i > 0) out.push({ type: 'break' });
        if (part) out.push({ type: 'text', value: part });
      });
    } else {
      split(child);
      out.push(child);
    }
  }
  node.children = out;
}

export function remarkLineBreaks() {
  return (tree: MdNode) => split(tree);
}
