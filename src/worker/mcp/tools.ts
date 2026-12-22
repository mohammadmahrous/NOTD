// MCP server (SPEC section 9). Items created here get source = 'claude'.
import { McpServer } from "@modelcontextprotocol/server";
import { ulid } from "ulidx";
import { z } from "zod";
import { ApiError, isUniqueViolation } from "../api/errors";
import { ensureTags, getItem, listViews, loadItems, patchItem, reference } from "../db/queries";
import { changeStatus, createItem, moveItem, resolveClosed } from "../db/service";
import { STATUSES, type Status } from "../domain/status";
import { selectItems, type ItemRow } from "../domain/views";
import type { Env } from "../env";


const norm = (s: string) => s.trim().toLowerCase();
const text = (t: string, isError = false) => ({ isError, content: [{ type: "text" as const, text: t }] });
const json = (v: unknown) => text(JSON.stringify(v, null, 1));

type Ref = Awaited<ReturnType<typeof reference>>;

class ToolError extends Error {}

function findWorkstream(ref: Ref, name: string) {
  const w = ref.workstreams.find((x) => norm(x.name) === norm(name) && !x.archived);
  if (!w) {
    const valid = ref.workstreams.filter((x) => !x.archived).map((x) => x.name).join(", ");
    throw new ToolError(`Unknown workstream "${name}". Valid workstreams: ${valid}.`);
  }
  return w;
}
function findPerson(ref: Ref, name: string) {
  const p = ref.people.find((x) => norm(x.name) === norm(name) || x.aliases.some((a) => norm(a) === norm(name)));
  if (!p) throw new ToolError(`Unknown person "${name}". Ask the user before calling add_person.`);
  return p;
}
function findView(ref: Ref, name: string) {
  const v = ref.views.find((x) => norm(x.name) === norm(name));
  if (!v) throw new ToolError(`Unknown view "${name}". Valid views: ${ref.views.map((x) => x.name).join(", ")}.`);
  return v;
}

/** Items as Claude reads them: names instead of ids. */
function present(i: ItemRow, ref: Ref) {
  return {
    id: i.id,
    title: i.title,
    note: i.note,
    status: i.status,
    workstream: ref.workstreams.find((w) => w.id === i.workstream_id)?.name,
    people: i.person_ids.map((id) => ref.people.find((p) => p.id === id)?.name).filter(Boolean),
    tags: i.tag_ids.map((id) => ref.tags.find((t) => t.id === id)?.name).filter(Boolean),
    source: i.source,
    source_link: i.source_link,
    external_ref: i.external_ref,
    created_at: i.created_at,
    closed_at: i.closed_at,
  };
}

async function run<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ToolError || e instanceof ApiError) return text(e.message, true);
    if (isUniqueViolation(e)) return text("That already exists.", true);
    throw e;
  }
}

export function buildServer(env: Env): McpServer {
  const db = env.DB;
  const s = new McpServer({ name: "todo", version: "1.0.0" });

  s.registerTool(
    "get_reference",
    {
      description:
        "Workstreams, people (with aliases), tags and views. Call this first, before adding or filtering items, so you use exact names.",
      annotations: { readOnlyHint: true },
    },
    async () => run(async () => json(await reference(db))),
  );

  s.registerTool(
    "list_items",
    {
      description:
        "List to-do items. Names are accepted instead of ids. Defaults to open and closed items; pass status for resolved or cancelled.",
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        view: z.string().optional().describe("View name, for example 'All' or 'From Claude'."),
        workstream: z.string().optional(),
        person: z.string().optional().describe("Person name or alias."),
        tag: z.string().optional(),
        status: z.enum(STATUSES as [Status, ...Status[]]).optional(),
        limit: z.number().int().min(1).max(200).optional().describe("Default 50."),
      }),
    },
    async (a) =>
      run(async () => {
        const ref = await reference(db);
        const tag = a.tag ? ref.tags.find((t) => norm(t.name) === norm(a.tag!)) : undefined;
        if (a.tag && !tag) throw new ToolError(`Unknown tag "${a.tag}". Valid tags: ${ref.tags.map((t) => t.name).join(", ") || "(none)"}.`);
        const rows = selectItems(await loadItems(db), {
          view: a.view ? findView(ref, a.view) : undefined,
          statuses: a.status ? [a.status] : undefined,
          workstream_id: a.workstream ? findWorkstream(ref, a.workstream).id : undefined,
          person_id: a.person ? findPerson(ref, a.person).id : undefined,
          tag_id: tag?.id,
        });
        const limit = a.limit ?? 50;
        return json({ total: rows.length, items: rows.slice(0, limit).map((i) => present(i, ref)) });
      }),
  );

  s.registerTool(
    "add_item",
    {
      description:
        "Add a to-do. Pick the workstream from get_reference. If unsure, use Personal and say so. " +
        "Always pass external_ref when the item comes from an email or event, so the same source never creates two items.",
      inputSchema: z.object({
        title: z.string().min(1).max(200),
        workstream: z.string().describe("Workstream name from get_reference."),
        people: z.array(z.string()).optional().describe("Existing people, by name or alias."),
        tags: z.array(z.string()).optional().describe("Free-form tags; unknown ones are created."),
        note: z.string().optional(),
        source_link: z.string().optional().describe("For example a link to the email."),
        external_ref: z.string().optional().describe("Stable id of the source, for example an email message id."),
      }),
    },
    async (a) =>
      run(async () => {
        const ref = await reference(db);
        const workstream = findWorkstream(ref, a.workstream);
        const people = (a.people ?? []).map((n) => findPerson(ref, n));
        const { item, created } = await createItem(
          db,
          {
            title: a.title.trim(), note: a.note ?? null, workstream_id: workstream.id,
            person_ids: people.map((p) => p.id), tags: a.tags, source_link: a.source_link ?? null,
            external_ref: a.external_ref ?? null,
          },
          "claude",
        );
        const fresh = await reference(db);
        return json({ created, note: created ? undefined : "An item with this external_ref already exists; nothing was added.", item: present(item, fresh) });
      }),
  );

  s.registerTool(
    "update_item",
    {
      description: "Edit an item's title, note, workstream, people or tags. People and tags replace the existing lists. Does not change status; use set_status.",
      inputSchema: z.object({
        id: z.string(),
        title: z.string().min(1).max(200).optional(),
        note: z.string().nullable().optional(),
        workstream: z.string().optional(),
        people: z.array(z.string()).optional(),
        tags: z.array(z.string()).optional(),
      }),
    },
    async (a) =>
      run(async () => {
        if (!(await getItem(db, a.id))) throw new ApiError(404, "not_found", "Item not found.");
        const ref = await reference(db);
        await patchItem(db, a.id, {
          title: a.title?.trim(),
          note: a.note,
          workstream_id: a.workstream ? findWorkstream(ref, a.workstream).id : undefined,
          person_ids: a.people ? [...new Set(a.people.map((n) => findPerson(ref, n).id))] : undefined,
          tag_ids: a.tags ? await ensureTags(db, a.tags) : undefined,
        });
        const fresh = await reference(db);
        return json(present((await getItem(db, a.id))!, fresh));
      }),
  );

  s.registerTool(
    "set_status",
    {
      description:
        "Set an item's status: open, closed, resolved or cancelled. Only resolve when the user explicitly asks to resolve. " +
        "Closing is fine when the user says something is done; resolving is the user's own confirmation step. " +
        "An item must be closed before it can be resolved.",
      // Every status can be undone and no item is ever deleted, so clients need no extra confirmation.
      annotations: { readOnlyHint: false, destructiveHint: false },
      inputSchema: z.object({ id: z.string(), status: z.enum(STATUSES as [Status, ...Status[]]) }),
    },
    async (a) => run(async () => json(present(await changeStatus(db, a.id, a.status), await reference(db)))),
  );

  s.registerTool(
    "set_priority",
    {
      description:
        "Add or remove the 'priority' tag on an item, keeping its other tags. Use this instead of update_item to mark or unmark priority.",
      annotations: { readOnlyHint: false, destructiveHint: false },
      inputSchema: z.object({ id: z.string(), priority: z.boolean() }),
    },
    async (a) =>
      run(async () => {
        const item = await getItem(db, a.id);
        if (!item) throw new ApiError(404, "not_found", "Item not found.");
        const [tagId] = await ensureTags(db, ["priority"]);
        const others = item.tag_ids.filter((t) => t !== tagId);
        await patchItem(db, a.id, { tag_ids: a.priority ? [...others, tagId] : others });
        return json(present((await getItem(db, a.id))!, await reference(db)));
      }),
  );

  s.registerTool(
    "reorder_item",
    {
      description:
        "Move an open item in the manual order, which is the order list_items returns open items in. " +
        "Give exactly one of: to ('top' or 'bottom'), above_id (place it directly above that open item) or below_id (directly below it).",
      annotations: { readOnlyHint: false, destructiveHint: false },
      inputSchema: z.object({
        id: z.string(),
        to: z.enum(["top", "bottom"]).optional(),
        above_id: z.string().optional(),
        below_id: z.string().optional(),
      }),
    },
    async (a) =>
      run(async () => {
        if ([a.to, a.above_id, a.below_id].filter((x) => x !== undefined).length !== 1) {
          throw new ToolError("Give exactly one of to, above_id or below_id.");
        }
        const target = a.to ? { to: a.to } : a.above_id !== undefined ? { above: a.above_id } : { below: a.below_id! };
        return json(present(await moveItem(db, a.id, target), await reference(db)));
      }),
  );

  s.registerTool(
    "resolve_closed",
    {
      description:
        "Resolve every closed item in a view (default: All). Only resolve when the user explicitly asks to resolve. " +
        "Closing is fine when the user says something is done; resolving is the user's own confirmation step.",
      inputSchema: z.object({ view: z.string().optional().describe("View name. Default 'All'.") }),
    },
    async (a) =>
      run(async () => {
        const views = await listViews(db);
        const name = a.view ?? "All";
        const v = views.find((x) => norm(x.name) === norm(name));
        if (!v) throw new ToolError(`Unknown view "${name}". Valid views: ${views.map((x) => x.name).join(", ")}.`);
        return json({ resolved: await resolveClosed(db, v.id) });
      }),
  );

  s.registerTool(
    "add_person",
    {
      description: "Add a person who can be attached to items. Only call this after the user has said to add them.",
      inputSchema: z.object({ name: z.string().min(1).max(200), aliases: z.array(z.string()).optional() }),
    },
    async (a) =>
      run(async () => {
        const id = ulid();
        const aliases = [...new Set((a.aliases ?? []).map((x) => x.trim()).filter(Boolean))];
        const created_at = new Date().toISOString();
        try {
          await db.prepare("INSERT INTO people (id, name, aliases, created_at) VALUES (?, ?, ?, ?)").bind(id, a.name.trim(), JSON.stringify(aliases), created_at).run();
        } catch (e) {
          if (isUniqueViolation(e)) throw new ToolError(`Person "${a.name}" already exists.`);
          throw e;
        }
        return json({ id, name: a.name.trim(), aliases });
      }),
  );

  return s;
}
