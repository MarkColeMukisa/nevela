"use client";

import { useState } from "react";
import { AlertTriangleIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, XIcon } from "lucide-react";
import type { AssistantToolCall } from "./actions";

/** What each tool is called where a person reads it. */
const TOOLS: Record<string, string> = {
  list_resources: "Looked at what the app keeps",
  describe_resource: "Read a resource's fields",
  list_records: "Listed records",
  get_record: "Read a record",
  count_records: "Counted records",
  create_record: "Create a record",
  create_records: "Create records",
  update_record: "Change a record",
  delete_record: "Delete a record",
  run_action: "Run an action",
  search_knowledge: "Searched the knowledge base",
};

export function toolLabel(name: string): string {
  return TOOLS[name] ?? name;
}

/** The tool and the resource it was about: "Listed records: orders". */
export function toolTitle(call: { name: string; arguments: Record<string, unknown> }): string {
  const resource = call.arguments.resource;
  const query = call.arguments.query;
  return toolLabel(call.name) + (typeof resource === "string" ? `: ${resource}` : typeof query === "string" ? ` for “${query}”` : "");
}

/** The arguments a tool was given, as a person reads them: the JSON text the model sends, unpacked. */
export function readable(args: Record<string, unknown>): string {
  const unpacked = Object.fromEntries(
    Object.entries(args).map(([key, value]) => {
      if (typeof value !== "string") return [key, value];
      try {
        const parsed: unknown = JSON.parse(value);
        return [key, typeof parsed === "object" && parsed !== null ? parsed : value];
      } catch {
        return [key, value];
      }
    }),
  );
  return JSON.stringify(unpacked, null, 2);
}

/** Whether a call didn't do what it was asked: turned down, failed, or refused by the API. */
export function refused(call: AssistantToolCall): boolean {
  return Boolean(call.denied || call.failed || call.result?.startsWith("Error:"));
}

// Columns nobody asked to see. In almost every row, they push the one somebody wanted off the side.
const NOISY = new Set(["id", "createdAt", "updatedAt", "deletedAt", "created_at", "updated_at", "deleted_at", "version", "userId", "user_id"]);
// Three: the panel is narrow, and a fourth column turns every cell into an ellipsis.
const MAX_COLUMNS = 3;
const MAX_ROWS = 8;
// Past this a value is a document rather than a field, and it crowds out the rest.
const MAX_CELL = 48;
// The names that say what a record is, read first. The rest keep the order the API sent.
const PREFERRED = ["name", "title", "subject", "email", "status", "state", "amount", "total", "price", "quantity", "dueDate", "due_date", "role"];

/** One tool call, drawn by what it gave back: a table for a list, a record, a resource's fields, or text. */
export function ToolOutput({ call }: { call: AssistantToolCall }) {
  const title = toolTitle(call);
  if (call.denied) {
    return (
      <p className="flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-sm text-muted-foreground">
        <XIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
          <span className="font-medium text-foreground">{title}</span>: you turned this down, so it didn&apos;t happen.
        </span>
      </p>
    );
  }
  if (refused(call)) {
    // What the API said, not a sentence about it: short, specific, and usually the fix.
    return (
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3.5 py-3">
        <p className="flex items-start gap-2 text-sm leading-relaxed text-muted-foreground">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-amber-600" aria-hidden />
          <span className="min-w-0 whitespace-pre-wrap break-words">
            <span className="font-medium text-foreground">{title}</span> was refused. {(call.result ?? "").replace(/^Error:\s*/, "")}
          </span>
        </p>
      </div>
    );
  }
  const output = call.result;
  if (!output) return <Shell title={title} done />;

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(output);
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== "object") return <Prose title={title} text={output} />;
  const body = parsed as Record<string, unknown>;

  // describe_resource: the first call of most jobs, and forty lines of JSON printed raw.
  if (typeof body.name === "string" && body.fields && typeof body.fields === "object" && !Array.isArray(body.fields)) {
    return <Fields title={title} fields={body.fields as Record<string, { kind?: string; required?: boolean; readOnly?: boolean }>} />;
  }
  // search_knowledge: which documents it read, and what they said.
  if (Array.isArray(body.passages)) {
    return <Table title={title} rows={body.passages as Record<string, unknown>[]} />;
  }
  if (Array.isArray(body.resources)) {
    return <Table title={title} rows={(body.resources as Record<string, unknown>[]).map(({ name, label, group }) => ({ name, label, group }))} />;
  }
  if (typeof body.count === "number") {
    return (
      <Shell title={title}>
        <p className="px-3.5 py-2.5 text-sm">
          <span className="text-lg font-semibold tabular-nums">{body.count.toLocaleString()}</span>
        </p>
      </Shell>
    );
  }
  if (Array.isArray(body.data)) {
    const meta = body.meta as { total?: number } | undefined;
    return <Table title={title} rows={body.data as Record<string, unknown>[]} total={meta?.total} />;
  }
  if (body.data && typeof body.data === "object") return <Record title={title} row={body.data as Record<string, unknown>} />;
  if (body.deleted === true) return <Shell title={title} done />;
  if (Object.keys(body).length > 0 && Object.values(body).every((value) => typeof value !== "object" || value === null)) {
    return <Record title={title} row={body} />;
  }
  return <Prose title={title} text={output} />;
}

/** A run of the same tool folded into a line, with each one a click away. */
export function ToolOutputs({ tools }: { tools: AssistantToolCall[] }) {
  const groups: AssistantToolCall[][] = [];
  for (const call of tools) {
    const last = groups[groups.length - 1];
    // Consecutive only: list, create, create, list is three groups, as it happened.
    if (last && last[0].name === call.name && last[0].arguments.resource === call.arguments.resource) last.push(call);
    else groups.push([call]);
  }
  if (groups.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {groups.map((group, index) => (group.length === 1 ? <ToolOutput key={index} call={group[0]} /> : <Repeated key={index} calls={group} />))}
    </div>
  );
}

function Repeated({ calls }: { calls: AssistantToolCall[] }) {
  const [open, setOpen] = useState(false);
  const bad = calls.filter(refused).length;
  return (
    <div className="overflow-hidden rounded-lg border bg-muted/30">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-muted">
        <span className="flex items-center gap-2 text-sm">
          {bad > 0 ? <AlertTriangleIcon className="size-3.5 shrink-0 text-amber-600" aria-hidden /> : <CheckIcon className="size-3.5 shrink-0 text-emerald-600" aria-hidden />}
          <span>
            {toolTitle(calls[0])}, {calls.length} times{bad > 0 ? `, ${bad} refused` : ""}
          </span>
        </span>
        <span className="text-xs text-muted-foreground">{open ? "Hide" : "Show each"}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-t p-2">
          {calls.map((call, index) => (
            <ToolOutput key={index} call={call} />
          ))}
        </div>
      )}
    </div>
  );
}

function Shell({ title, done = false, children }: { title: string; done?: boolean; children?: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-muted/30">
      <p className={`flex items-center gap-2 px-3.5 py-2 text-xs text-muted-foreground ${children ? "border-b" : ""}`}>
        {done && <CheckIcon className="size-3.5 text-emerald-600" aria-hidden />}
        {title}
      </p>
      {children}
    </div>
  );
}

function Prose({ title, text }: { title: string; text: string }) {
  const [open, setOpen] = useState(false);
  const short = text.length <= 400;
  return (
    <Shell title={title}>
      <div className="px-3.5 py-3">
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">{short || open ? text : `${text.slice(0, 400)}…`}</p>
        {!short && (
          <button type="button" onClick={() => setOpen((value) => !value)} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary">
            {open ? <ChevronDownIcon className="size-3" /> : <ChevronRightIcon className="size-3" />}
            {open ? "Show less" : "Show all"}
          </button>
        )}
      </div>
    </Shell>
  );
}

/** A resource's fields, a line each: whether the one you care about exists, and what it's called. */
function Fields({ title, fields }: { title: string; fields: Record<string, { kind?: string; required?: boolean; readOnly?: boolean }> }) {
  const [open, setOpen] = useState(false);
  const writable = Object.entries(fields).filter(([, field]) => !field.readOnly);
  const shown = open ? writable : writable.slice(0, 6);
  return (
    <Shell title={title}>
      <ul className="divide-y">
        {shown.map(([name, field]) => (
          <li key={name} className="flex items-baseline gap-3 px-3.5 py-1.5">
            <span className="font-mono text-xs">{name}</span>
            <span className="text-xs text-muted-foreground">{field.kind}</span>
            {field.required && <span className="text-xs text-amber-600">required</span>}
          </li>
        ))}
      </ul>
      {(writable.length > shown.length || open) && (
        <button type="button" onClick={() => setOpen(!open)} className="w-full border-t px-3.5 py-2 text-left text-xs font-medium text-primary">
          {open ? "Show fewer" : `All ${writable.length} fields`}
        </button>
      )}
    </Shell>
  );
}

function Table({ title, rows, total }: { title: string; rows: Record<string, unknown>[]; total?: number }) {
  if (rows.length === 0) {
    return (
      <Shell title={title}>
        <p className="px-3.5 py-3 text-sm text-muted-foreground">Nothing matched.</p>
      </Shell>
    );
  }
  const shown = rows.slice(0, MAX_ROWS);
  const columns = chooseColumns(shown);
  return (
    <Shell title={title}>
      {/* table-fixed: the columns share the width instead of running off the edge. */}
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="border-b">
            {columns.map((column) => (
              <th key={column} className="truncate px-3.5 py-2 text-left text-xs font-semibold text-muted-foreground">
                {label(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, index) => (
            <tr key={index} className="border-b last:border-0">
              {columns.map((column) => (
                <td key={column} className="truncate px-3.5 py-2" title={cell(row[column])}>
                  {cell(row[column])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t px-3.5 py-2 text-xs text-muted-foreground">{footer(rows.length, shown.length, total)}</p>
    </Shell>
  );
}

/** What is on screen against what exists: eight of two hundred, with no note, reads as two hundred. */
function footer(returned: number, shown: number, total?: number): string {
  const of = typeof total === "number" ? ` of ${total}` : "";
  if (shown < returned) return `Showing ${shown} of ${returned} returned${of ? `,${of} in total` : ""}`;
  return `${returned} row${returned === 1 ? "" : "s"}${of}`;
}

function Record({ title, row }: { title: string; row: Record<string, unknown> }) {
  const keys = Object.keys(row)
    .filter((key) => !NOISY.has(key))
    .slice(0, 10);
  return (
    <Shell title={title}>
      <dl className="divide-y">
        {keys.map((key) => (
          <div key={key} className="flex gap-4 px-3.5 py-2">
            <dt className="w-32 shrink-0 text-xs text-muted-foreground">{label(key)}</dt>
            <dd className="min-w-0 flex-1 truncate text-sm" title={cell(row[key])}>
              {cell(row[key])}
            </dd>
          </div>
        ))}
      </dl>
    </Shell>
  );
}

function chooseColumns(rows: Record<string, unknown>[]): string[] {
  const keys = Object.keys(rows[0] ?? {});
  const interesting = keys.filter((key) => !NOISY.has(key));
  // A join table is all noise: then the ids are better than an empty table.
  const usable = interesting.length > 0 ? interesting : keys;
  const short = usable.filter((key) => rows.every((row) => cell(row[key]).length <= MAX_CELL));
  const sized = short.length > 0 ? short : usable;
  // A column empty in every row on screen is width spent saying nothing.
  const filled = sized.filter((key) => rows.some((row) => cell(row[key]) !== ""));
  const chosen = filled.length > 0 ? filled : sized;
  return chosen
    .slice()
    .sort((left, right) => rank(left) - rank(right))
    .slice(0, MAX_COLUMNS);
}

function rank(key: string): number {
  const preferred = PREFERRED.indexOf(key);
  return preferred === -1 ? PREFERRED.length : preferred;
}

function label(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split("_")
    .join(" ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") {
    // A nested object or list is a relationship: how much of it there is says most in one line.
    if (Array.isArray(value)) return `${value.length} item${value.length === 1 ? "" : "s"}`;
    const named = value as { name?: string; title?: string; label?: string };
    return named.name ?? named.title ?? named.label ?? "1 item";
  }
  return String(value);
}
