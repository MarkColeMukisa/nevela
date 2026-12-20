/**
 * The Markdown the assistant writes, read into blocks for components/reply.tsx: paragraphs,
 * headings, lists, code and tables, and **bold** and `code` inside a line. Only what a model
 * writes, with a few rules, so the app needs no Markdown package. Plain TypeScript, so the
 * tests can run it (scripts/mobile-assistant.test.ts).
 */

export type Block =
  | { kind: "paragraph" | "heading" | "code"; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "table"; rows: string[][] };

export function parse(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const close = () => {
    if (paragraph.length > 0) blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      close();
      const code: string[] = [];
      while (++i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i]);
      blocks.push({ kind: "code", text: code.join("\n") });
      continue;
    }
    if (trimmed === "") {
      close();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(trimmed);
    if (heading) {
      close();
      blocks.push({ kind: "heading", text: heading[1] });
      continue;
    }
    if (trimmed.startsWith("|")) {
      close();
      const rows: string[][] = [];
      for (; i < lines.length && lines[i].trim().startsWith("|"); i++) {
        const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
        // The line under the header, |---|---|, says nothing a phone shows.
        if (!cells.every((cell) => /^:?-{2,}:?$/.test(cell))) rows.push(cells);
      }
      i--;
      if (rows.length > 0) blocks.push({ kind: "table", rows });
      continue;
    }
    const bullet = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      close();
      const ordered = bullet[1] !== undefined;
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const next = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/.exec(lines[i]);
        if (next && (next[1] !== undefined) === ordered) items.push(next[2]);
        else if (lines[i].trim() !== "" && items.length > 0 && /^\s{2,}/.test(lines[i])) items[items.length - 1] += ` ${lines[i].trim()}`;
        else break;
      }
      i--;
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    paragraph.push(trimmed);
  }
  close();
  return blocks;
}

export type Piece = { kind: "text" | "bold" | "code"; text: string };

/** A line split into plain text, **bold** and `code`. */
export function pieces(source: string): Piece[] {
  const found: Piece[] = [];
  const pattern = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let at = 0;
  for (let match = pattern.exec(source); match !== null; match = pattern.exec(source)) {
    if (match.index > at) found.push({ kind: "text", text: source.slice(at, match.index) });
    found.push(match[1] !== undefined ? { kind: "bold", text: match[1] } : { kind: "code", text: match[2] });
    at = match.index + match[0].length;
  }
  if (at < source.length) found.push({ kind: "text", text: source.slice(at) });
  return found;
}
