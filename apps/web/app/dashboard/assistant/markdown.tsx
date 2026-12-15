import { Fragment, type ReactNode } from "react";

/**
 * The model's answer, which it writes in Markdown: paragraphs, lists, headings, code and tables,
 * with bold, italics and inline code. Built as React elements, never as HTML, so nothing a
 * record holds (and the model repeats) can run in the page. Links stay text.
 */
export function Markdown({ text }: { text: string }) {
  return <div className="flex flex-col gap-2.5 text-sm leading-relaxed">{blocks(text)}</div>;
}

function blocks(text: string): ReactNode[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    // A fenced block: kept exactly as written.
    if (line.trimStart().startsWith("```")) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) code.push(lines[i++]);
      i += 1;
      out.push(
        <pre key={out.length} className="rounded-md bg-muted p-3 text-xs break-words whitespace-pre-wrap">
          {code.join("\n")}
        </pre>,
      );
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      out.push(
        <p key={out.length} className="font-semibold">
          {inline(heading[2])}
        </p>,
      );
      i += 1;
      continue;
    }
    // A table: a header row, a |---| row, then rows.
    if (line.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const header = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") rows.push(cells(lines[i++]));
      out.push(
        <div key={out.length} className="scrollbar-none overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                {header.map((cell, at) => (
                  <th key={at} className="px-3 py-1.5 text-left text-xs font-semibold text-muted-foreground">
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index} className="border-b last:border-0">
                  {row.map((cell, at) => (
                    <td key={at} className="px-3 py-1.5">
                      {inline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const bullet = /^\s*[-*•]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line);
      const pattern = ordered ? numbered : bullet;
      const items: string[] = [];
      while (i < lines.length && pattern.test(lines[i])) items.push(lines[i++].replace(pattern, ""));
      const List = ordered ? "ol" : "ul";
      out.push(
        <List key={out.length} className={`${ordered ? "list-decimal" : "list-disc"} flex flex-col gap-1 pl-5`}>
          {items.map((item, index) => (
            <li key={index}>{inline(item)}</li>
          ))}
        </List>,
      );
      continue;
    }
    // A paragraph: lines up to the next blank one or the next block.
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && !/^(#{1,6}\s|```|\s*[-*•]\s+|\s*\d+[.)]\s+)/.test(lines[i])) paragraph.push(lines[i++]);
    if (paragraph.length === 0) paragraph.push(lines[i++]);
    out.push(
      <p key={out.length} className="whitespace-pre-wrap">
        {paragraph.map((one, index) => (
          <Fragment key={index}>
            {index > 0 && "\n"}
            {inline(one)}
          </Fragment>
        ))}
      </p>,
    );
  }
  return out;
}

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/** **bold**, *italic* and `code`, in a line. Not underscores: field names like due_date have them. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const token = match[0];
    if (token.startsWith("`")) {
      out.push(
        <code key={at} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**")) {
      out.push(<strong key={at}>{token.slice(2, -2)}</strong>);
    } else {
      out.push(<em key={at}>{token.slice(1, -1)}</em>);
    }
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
