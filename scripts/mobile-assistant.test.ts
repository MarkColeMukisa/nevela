import assert from "node:assert/strict";
import { test } from "node:test";

import { parse, pieces } from "../apps/mobile/src/lib/markdown.ts";

test("an answer is read into paragraphs, headings, lists and code", () => {
  const blocks = parse("## Orders\n\nThree came in today:\n\n- **#1042**, paid\n- #1043, waiting\n\n1. first\n2. second\n\n```\nraw text\n```");
  assert.deepEqual(blocks, [
    { kind: "heading", text: "Orders" },
    { kind: "paragraph", text: "Three came in today:" },
    { kind: "list", ordered: false, items: ["**#1042**, paid", "#1043, waiting"] },
    { kind: "list", ordered: true, items: ["first", "second"] },
    { kind: "code", text: "raw text" },
  ]);
});

test("a table becomes its rows, without the line under the header", () => {
  const blocks = parse("| Name | Stock |\n|---|:---:|\n| Mango | 4 |\n| Lime | 0 |\nAfter it.");
  assert.deepEqual(blocks, [
    { kind: "table", rows: [["Name", "Stock"], ["Mango", "4"], ["Lime", "0"]] },
    { kind: "paragraph", text: "After it." },
  ]);
});

test("lines next to each other stay one paragraph, and a list item may run on", () => {
  assert.deepEqual(parse("one\ntwo\r\n\nthree"), [
    { kind: "paragraph", text: "one\ntwo" },
    { kind: "paragraph", text: "three" },
  ]);
  assert.deepEqual(parse("- a long item\n  that wraps\n- next"), [{ kind: "list", ordered: false, items: ["a long item that wraps", "next"] }]);
});

test("bold and code inside a line are picked out, the rest left as it is", () => {
  assert.deepEqual(pieces("Set **GROQ_API_KEY** in `.env`, then restart."), [
    { kind: "text", text: "Set " },
    { kind: "bold", text: "GROQ_API_KEY" },
    { kind: "text", text: " in " },
    { kind: "code", text: ".env" },
    { kind: "text", text: ", then restart." },
  ]);
  assert.deepEqual(pieces("2 * 3 = 6"), [{ kind: "text", text: "2 * 3 = 6" }]);
});
