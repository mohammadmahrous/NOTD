import { ulid } from "ulidx";
import type { ItemRow, ViewDef } from "../domain/views";

const now = () => new Date().toISOString();

export async function loadItems(db: D1Database): Promise<ItemRow[]> {
  const [items, ip, it] = await db.batch([
    db.prepare("SELECT * FROM items"),
    db.prepare("SELECT item_id, person_id FROM item_people"),
    db.prepare("SELECT item_id, tag_id FROM item_tags"),
  ]);
  const people = new Map<string, string[]>();
  const tags = new Map<string, string[]>();
  for (const r of ip.results as { item_id: string; person_id: string }[]) {
    (people.get(r.item_id) ?? people.set(r.item_id, []).get(r.item_id)!).push(r.person_id);
  }
  for (const r of it.results as { item_id: string; tag_id: string }[]) {
    (tags.get(r.item_id) ?? tags.set(r.item_id, []).get(r.item_id)!).push(r.tag_id);
  }
  return (items.results as Omit<ItemRow, "person_ids" | "tag_ids">[]).map((i) => ({
    ...i,
    person_ids: people.get(i.id) ?? [],
    tag_ids: tags.get(i.id) ?? [],
  }));
}

export async function getItem(db: D1Database, id: string): Promise<ItemRow | null> {
  const row = await db.prepare("SELECT * FROM items WHERE id = ?").bind(id).first<Omit<ItemRow, "person_ids" | "tag_ids">>();
  if (!row) return null;
  const [ip, it] = await db.batch([
    db.prepare("SELECT person_id FROM item_people WHERE item_id = ?").bind(id),
    db.prepare("SELECT tag_id FROM item_tags WHERE item_id = ?").bind(id),
  ]);
  return {
    ...row,
    person_ids: (ip.results as { person_id: string }[]).map((r) => r.person_id),
    tag_ids: (it.results as { tag_id: string }[]).map((r) => r.tag_id),
  };
}

export async function getItemByExternalRef(db: D1Database, ref: string): Promise<ItemRow | null> {
  const r = await db.prepare("SELECT id FROM items WHERE external_ref = ?").bind(ref).first<{ id: string }>();
  return r ? getItem(db, r.id) : null;
}

export async function defaultWorkstreamId(db: D1Database): Promise<string> {
  const r = await db.prepare("SELECT id FROM workstreams WHERE is_default = 1").first<{ id: string }>();
  return r!.id;
}

export async function existingIds(db: D1Database, table: "workstreams" | "people" | "tags", ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const q = `SELECT id FROM ${table} WHERE id IN (${ids.map(() => "?").join(",")})`;
  const r = await db.prepare(q).bind(...ids).all<{ id: string }>();
  return new Set(r.results.map((x) => x.id));
}

/** Resolve tag names to ids, creating unknown tags. Names are stored lowercase. */
export async function ensureTags(db: D1Database, names: string[]): Promise<string[]> {
  const clean = [...new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean))];
  if (clean.length === 0) return [];
  await db.batch(clean.map((n) => db.prepare("INSERT OR IGNORE INTO tags (id, name) VALUES (?, ?)").bind(ulid(), n)));
  const r = await db.prepare(`SELECT id FROM tags WHERE name IN (${clean.map(() => "?").join(",")})`).bind(...clean).all<{ id: string }>();
  return r.results.map((x) => x.id);
}

export type NewItem = {
  title: string;
  note: string | null;
  workstream_id: string;
  person_ids: string[];
  tag_ids: string[];
  source: "manual" | "claude";
  source_link: string | null;
  external_ref: string | null;
};

export async function insertItem(db: D1Database, n: NewItem): Promise<ItemRow> {
  const id = ulid();
  const t = now();
  const max = await db.prepare("SELECT MAX(sort_key) AS m FROM items").first<{ m: number | null }>();
  const sort_key = (max?.m ?? 0) + 1;
  await db.batch([
    db
      .prepare(
        `INSERT INTO items (id, title, note, status, workstream_id, source, source_link, external_ref, sort_key,
           created_at, updated_at, status_changed_at, closed_at)
         VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .bind(id, n.title, n.note, n.workstream_id, n.source, n.source_link, n.external_ref, sort_key, t, t, t),
    ...n.person_ids.map((p) => db.prepare("INSERT INTO item_people (item_id, person_id) VALUES (?, ?)").bind(id, p)),
    ...n.tag_ids.map((g) => db.prepare("INSERT INTO item_tags (item_id, tag_id) VALUES (?, ?)").bind(id, g)),
  ]);
  return (await getItem(db, id))!;
}

export type ItemPatch = {
  title?: string;
  note?: string | null;
  workstream_id?: string;
  source_link?: string | null;
  person_ids?: string[];
  tag_ids?: string[];
};

export async function patchItem(db: D1Database, id: string, p: ItemPatch): Promise<void> {
  const sets: string[] = ["updated_at = ?"];
  const vals: unknown[] = [now()];
  for (const k of ["title", "note", "workstream_id", "source_link"] as const) {
    if (p[k] !== undefined) {
      sets.push(`${k} = ?`);
      vals.push(p[k]);
    }
  }
  const stmts = [db.prepare(`UPDATE items SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id)];
  if (p.person_ids) {
    stmts.push(db.prepare("DELETE FROM item_people WHERE item_id = ?").bind(id));
    for (const x of p.person_ids) stmts.push(db.prepare("INSERT INTO item_people (item_id, person_id) VALUES (?, ?)").bind(id, x));
  }
  if (p.tag_ids) {
    stmts.push(db.prepare("DELETE FROM item_tags WHERE item_id = ?").bind(id));
    for (const x of p.tag_ids) stmts.push(db.prepare("INSERT INTO item_tags (item_id, tag_id) VALUES (?, ?)").bind(id, x));
  }
  await db.batch(stmts);
}

export function statusUpdateStmt(
  db: D1Database,
  id: string,
  status: string,
  f: { status_changed_at: string; closed_at: string | null },
): D1PreparedStatement {
  return db
    .prepare("UPDATE items SET status = ?, status_changed_at = ?, closed_at = ?, updated_at = ? WHERE id = ?")
    .bind(status, f.status_changed_at, f.closed_at, f.status_changed_at, id);
}

export async function setSortKey(db: D1Database, id: string, key: number): Promise<void> {
  await db.prepare("UPDATE items SET sort_key = ?, updated_at = ? WHERE id = ?").bind(key, now(), id).run();
}

// ---- reference data ----

type ViewRow = Omit<ViewDef, "workstream_ids" | "person_ids" | "tag_ids" | "show_closed" | "is_system"> & {
  workstream_ids: string; person_ids: string; tag_ids: string; show_closed: number; is_system: number; sort_order: number;
};
export const parseView = (v: ViewRow) => ({
  ...v,
  workstream_ids: JSON.parse(v.workstream_ids) as string[],
  person_ids: JSON.parse(v.person_ids) as string[],
  tag_ids: JSON.parse(v.tag_ids) as string[],
  show_closed: v.show_closed === 1,
  is_system: v.is_system === 1,
});

export async function listViews(db: D1Database) {
  const r = await db.prepare("SELECT * FROM views ORDER BY is_system DESC, sort_order, name").all<ViewRow>();
  return r.results.map(parseView);
}
export async function getView(db: D1Database, id: string) {
  const r = await db.prepare("SELECT * FROM views WHERE id = ?").bind(id).first<ViewRow>();
  return r ? parseView(r) : null;
}

export const parsePerson = (p: { id: string; name: string; aliases: string; created_at: string }) => ({
  ...p,
  aliases: JSON.parse(p.aliases) as string[],
});

type WorkstreamRow = { id: string; name: string; color: string; sort_order: number; is_default: number; archived: number };

export async function reference(db: D1Database) {
  const [ws, pe, tg] = await db.batch([
    db.prepare("SELECT * FROM workstreams ORDER BY sort_order"),
    db.prepare("SELECT * FROM people ORDER BY name"),
    db.prepare("SELECT * FROM tags ORDER BY name"),
  ]);
  return {
    workstreams: (ws.results as WorkstreamRow[]).map((w) => ({ ...w, is_default: w.is_default === 1, archived: w.archived === 1 })),
    people: (pe.results as { id: string; name: string; aliases: string; created_at: string }[]).map(parsePerson),
    tags: tg.results as { id: string; name: string; color: string | null }[],
    views: await listViews(db),
  };
}

export function recordDeleted(db: D1Database, table: string, id: string): D1PreparedStatement {
  return db.prepare("INSERT INTO deleted_records (table_name, record_id, deleted_at) VALUES (?, ?, ?)").bind(table, id, now());
}
