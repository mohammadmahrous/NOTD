import { Hono } from "hono";
import { ulid } from "ulidx";
import type { Env } from "../env";
import {
  badRequest, conflict, forbidden, hexColor, isUniqueViolation, notFound, optBool, optInt, optString,
  optStringArray, readJson, reqString,
} from "./errors";
import { getView, listViews, loadItems, parsePerson, recordDeleted, reference } from "../db/queries";
import { resolveClosed } from "../db/service";

export const lookups = new Hono<{ Bindings: Env }>();

const uniq = async <T>(p: Promise<T>, what: string): Promise<T> => {
  try {
    return await p;
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(`${what} already exists.`);
    throw e;
  }
};

lookups.get("/reference", async (c) => c.json(await reference(c.env.DB)));

lookups.get("/sync", async (c) => {
  const db = c.env.DB;
  const since = c.req.query("since") ?? "1970-01-01T00:00:00.000Z";
  if (Number.isNaN(Date.parse(since))) throw badRequest("since must be an ISO-8601 timestamp.");
  const server_time = new Date().toISOString();
  const changed = (await loadItems(db)).filter((i) => i.updated_at > since);
  const deleted = await db
    .prepare("SELECT table_name, record_id FROM deleted_records WHERE deleted_at > ? ORDER BY deleted_at")
    .bind(since)
    .all();
  return c.json({ server_time, items: changed, deleted: deleted.results, reference: await reference(db) });
});

// ---- workstreams ----
export const workstreams = new Hono<{ Bindings: Env }>();
workstreams.get("/", async (c) => c.json({ workstreams: (await reference(c.env.DB)).workstreams }));
workstreams.post("/", async (c) => {
  const db = c.env.DB;
  const b = await readJson(c);
  const name = reqString(b, "name");
  const color = hexColor(b.color);
  const max = await db.prepare("SELECT MAX(sort_order) AS m FROM workstreams").first<{ m: number | null }>();
  const id = ulid();
  await uniq(db.prepare("INSERT INTO workstreams (id, name, color, sort_order) VALUES (?, ?, ?, ?)").bind(id, name, color, (max?.m ?? 0) + 1).run(), "Workstream");
  return c.json((await reference(db)).workstreams.find((w) => w.id === id), 201);
});
workstreams.patch("/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const b = await readJson(c);
  const row = await db.prepare("SELECT * FROM workstreams WHERE id = ?").bind(id).first<{ is_default: number }>();
  if (!row) throw notFound("Workstream not found.");
  const archived = optBool(b, "archived");
  if (archived && row.is_default === 1) throw conflict("The default workstream cannot be archived.");
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (b.name !== undefined) { sets.push("name = ?"); vals.push(reqString(b, "name")); }
  if (b.color !== undefined) { sets.push("color = ?"); vals.push(hexColor(b.color)); }
  const so = optInt(b, "sort_order");
  if (so !== undefined) { sets.push("sort_order = ?"); vals.push(so); }
  if (archived !== undefined) { sets.push("archived = ?"); vals.push(archived ? 1 : 0); }
  if (sets.length) await uniq(db.prepare(`UPDATE workstreams SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run(), "Workstream");
  return c.json((await reference(db)).workstreams.find((w) => w.id === id));
});
workstreams.delete("/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const row = await db.prepare("SELECT is_default FROM workstreams WHERE id = ?").bind(id).first<{ is_default: number }>();
  if (!row) throw notFound("Workstream not found.");
  if (row.is_default === 1) throw conflict("The default workstream cannot be deleted.");
  const n = await db.prepare("SELECT COUNT(*) AS n FROM items WHERE workstream_id = ?").bind(id).first<{ n: number }>();
  if (n!.n > 0) throw conflict("Workstream still has items. Archive it instead.");
  await db.batch([db.prepare("DELETE FROM workstreams WHERE id = ?").bind(id), recordDeleted(db, "workstreams", id)]);
  return c.body(null, 204);
});

// ---- people ----
export const people = new Hono<{ Bindings: Env }>();
const cleanAliases = (a: string[]) => [...new Set(a.map((x) => x.trim()).filter(Boolean))];
people.get("/", async (c) => c.json({ people: (await reference(c.env.DB)).people }));
people.post("/", async (c) => {
  const db = c.env.DB;
  const b = await readJson(c);
  const name = reqString(b, "name");
  const aliases = cleanAliases(optStringArray(b, "aliases") ?? []);
  const id = ulid();
  const created_at = new Date().toISOString();
  await uniq(db.prepare("INSERT INTO people (id, name, aliases, created_at) VALUES (?, ?, ?, ?)").bind(id, name, JSON.stringify(aliases), created_at).run(), "Person");
  return c.json({ id, name, aliases, created_at }, 201);
});
people.patch("/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const b = await readJson(c);
  const row = await db.prepare("SELECT * FROM people WHERE id = ?").bind(id).first<{ id: string; name: string; aliases: string; created_at: string }>();
  if (!row) throw notFound("Person not found.");
  const name = b.name !== undefined ? reqString(b, "name") : row.name;
  const aliases = optStringArray(b, "aliases");
  const next = aliases ? cleanAliases(aliases) : (JSON.parse(row.aliases) as string[]);
  await uniq(db.prepare("UPDATE people SET name = ?, aliases = ? WHERE id = ?").bind(name, JSON.stringify(next), id).run(), "Person");
  return c.json(parsePerson({ ...row, name, aliases: JSON.stringify(next) }));
});
people.delete("/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  if (!(await db.prepare("SELECT id FROM people WHERE id = ?").bind(id).first())) throw notFound("Person not found.");
  const t = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE items SET updated_at = ? WHERE id IN (SELECT item_id FROM item_people WHERE person_id = ?)").bind(t, id),
    db.prepare("DELETE FROM item_people WHERE person_id = ?").bind(id),
    db.prepare("DELETE FROM people WHERE id = ?").bind(id),
    recordDeleted(db, "people", id),
  ]);
  return c.body(null, 204);
});

// ---- tags ----
export const tags = new Hono<{ Bindings: Env }>();
tags.get("/", async (c) => c.json({ tags: (await reference(c.env.DB)).tags }));
tags.post("/", async (c) => {
  const db = c.env.DB;
  const b = await readJson(c);
  const name = reqString(b, "name", 1, 100).toLowerCase();
  const color = b.color === undefined || b.color === null ? null : hexColor(b.color);
  const id = ulid();
  await uniq(db.prepare("INSERT INTO tags (id, name, color) VALUES (?, ?, ?)").bind(id, name, color).run(), "Tag");
  return c.json({ id, name, color }, 201);
});
tags.patch("/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const b = await readJson(c);
  const row = await db.prepare("SELECT * FROM tags WHERE id = ?").bind(id).first<{ name: string; color: string | null }>();
  if (!row) throw notFound("Tag not found.");
  const name = b.name !== undefined ? reqString(b, "name", 1, 100).toLowerCase() : row.name;
  const color = b.color === undefined ? row.color : b.color === null ? null : hexColor(b.color);
  await uniq(db.prepare("UPDATE tags SET name = ?, color = ? WHERE id = ?").bind(name, color, id).run(), "Tag");
  return c.json({ id, name, color });
});
tags.delete("/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  if (!(await db.prepare("SELECT id FROM tags WHERE id = ?").bind(id).first())) throw notFound("Tag not found.");
  const t = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE items SET updated_at = ? WHERE id IN (SELECT item_id FROM item_tags WHERE tag_id = ?)").bind(t, id),
    db.prepare("DELETE FROM item_tags WHERE tag_id = ?").bind(id),
    db.prepare("DELETE FROM tags WHERE id = ?").bind(id),
    recordDeleted(db, "tags", id),
  ]);
  return c.body(null, 204);
});

// ---- views ----
export const views = new Hono<{ Bindings: Env }>();
views.get("/", async (c) => c.json({ views: await listViews(c.env.DB) }));

function viewFields(b: Record<string, unknown>) {
  const out: Record<string, string | number> = {};
  if (b.name !== undefined) out.name = reqString(b, "name");
  for (const k of ["workstream_ids", "person_ids", "tag_ids"] as const) {
    const v = optStringArray(b, k);
    if (v) out[k] = JSON.stringify([...new Set(v)]);
  }
  if (b.tag_match !== undefined) {
    if (b.tag_match !== "any" && b.tag_match !== "all") throw badRequest("tag_match must be any or all.");
    out.tag_match = b.tag_match;
  }
  const sc = optBool(b, "show_closed");
  if (sc !== undefined) out.show_closed = sc ? 1 : 0;
  const so = optInt(b, "sort_order");
  if (so !== undefined) out.sort_order = so;
  return out;
}
views.post("/", async (c) => {
  const db = c.env.DB;
  const b = await readJson(c);
  reqString(b, "name");
  const f = viewFields(b);
  const max = await db.prepare("SELECT MAX(sort_order) AS m FROM views").first<{ m: number | null }>();
  const id = ulid();
  const cols = { id, sort_order: (max?.m ?? 0) + 1, ...f };
  await uniq(
    db.prepare(`INSERT INTO views (${Object.keys(cols).join(", ")}) VALUES (${Object.keys(cols).map(() => "?").join(", ")})`).bind(...Object.values(cols)).run(),
    "View",
  );
  return c.json(await getView(db, id), 201);
});
views.patch("/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const view = await getView(db, id);
  if (!view) throw notFound("View not found.");
  if (view.is_system) throw forbidden("System views cannot be edited.");
  const f = viewFields(await readJson(c));
  const keys = Object.keys(f);
  if (keys.length) await uniq(db.prepare(`UPDATE views SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).bind(...Object.values(f), id).run(), "View");
  return c.json(await getView(db, id));
});
views.delete("/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const view = await getView(db, id);
  if (!view) throw notFound("View not found.");
  if (view.is_system) throw forbidden("System views cannot be deleted.");
  await db.batch([db.prepare("DELETE FROM views WHERE id = ?").bind(id), recordDeleted(db, "views", id)]);
  return c.body(null, 204);
});
views.post("/:id/resolve-closed", async (c) => c.json({ count: await resolveClosed(c.env.DB, c.req.param("id")) }));
